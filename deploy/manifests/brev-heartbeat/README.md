# brev-heartbeat — the Brev session keep-alive as its own CronJob

Keeps a Brev CLI session alive and proves `paperclip-linux` is reachable over SSH, every 10 minutes,
from its own namespace and with its **own copy** of the Brev session.

## Why it is not a loop in the devcontainer any more

Until 2026-12-05, `deploy/scripts/brev-heartbeat.sh run` ran as a background loop in the shared
devcontainer (started by a `~/.bashrc` hook). It refreshed the same `~/.brev/credentials.json` that other
long-running `brev` callers in that container used, notably srenix's test runner (`start-run`), which polls
brev for an hour per run. Four times, two refreshes overlapped and the file was left at **0 bytes**,
logging the whole container out mid-run. A pod with its own `~/.brev` cannot race a file it does not share.

## Files

| File | What |
| --- | --- |
| `deploy/brev-heartbeat/Dockerfile` | debian slim + brev CLI v0.6.335 and cloudflared 2024.10.0 (both sha256-pinned against their publishers' checksums; cloudflared baked so `brev refresh` never downloads it) + `deploy/scripts/brev-heartbeat.sh` |
| `deploy/brev-heartbeat/entrypoint.sh` | seeds a private `~/.brev` from the Secret, runs one cycle, **exits non-zero unless the state is `ok`** (the script itself exits 0 when only the SSH probe fails) |
| `00-namespace.yaml` | namespace `brev-heartbeat`, separate from paperclip's `bionicorg` |
| `10-externalsecrets.yaml` | the session from Vault `secret/t6-apps/brev-heartbeat/session`; the Docker Hub pull secret from `secret/shared/dockerhub` |
| `20-pvc.yaml` | state across runs (`status.json`, `last_state`, `cycle`) so alerts fire on state CHANGES |
| `30-cronjob.yaml` | `*/10`, `concurrencyPolicy: Forbid`, `backoffLimit: 0`, deadline 480 s (the script's own bounds sum to 300 s), `brev refresh` every cycle (HOME is per-pod) |

## Procedure

1. **Log in once** in the devcontainer: `brev login` (produces `~/.brev/credentials.json`).
2. **Write the session to Vault from the files**, never through a shell variable or the transcript:
   `vault kv put secret/t6-apps/brev-heartbeat/session credentials_json=@$HOME/.brev/credentials.json active_org_json=@$HOME/.brev/active_org.json`
3. **Build from a clean `main`**, tag with its 7-char SHA (workspace rule 2):
   `docker build -f deploy/brev-heartbeat/Dockerfile -t docker4zerocool/brev-heartbeat:<sha> . && docker push …`,
   and set that tag in `30-cronjob.yaml` through a PR.
4. **Apply in two steps**: `00-namespace.yaml`, `10-externalsecrets.yaml`, `20-pvc.yaml`; wait until
   `kubectl -n brev-heartbeat get externalsecret` shows `SecretSynced` for both; THEN `30-cronjob.yaml`.
5. **Retire the devcontainer loop**: `brev-heartbeat.sh stop` and `brev-heartbeat.sh uninstall-hook` (the hook respawns it in every
   new shell, so stopping the process alone is not durable).
6. **Verify, by evidence rather than by the job's own health:**
   - **two consecutive** Jobs complete with `brev-heartbeat: cycle rc=0 state=ok` (one green run can be luck), watched live with
     `kubectl -n brev-heartbeat get jobs -w` (the history keeps the last 3);
   - **whether the job keeps the devcontainer's session alive is NOT YET PROVEN.** The only expiry datum is an idle session that had
     expired within ~48 h (2026-10-15→17), and any brev call in the devcontainer renews the session itself. A real test needs a
     window longer than the expiry (≥ 72 h) with ZERO brev calls in the devcontainer, then one `brev ls` there. Until that is run,
     the devcontainer's own brev use is what keeps it alive;
   - **the race is gone for this cause**: a full-length srenix run (`start-run`, about an hour) ends with the devcontainer's
     `credentials.json` non-empty while no heartbeat loop runs there. NOTE (safety review dissent): brev writes the file by an
     unlocked truncate-then-write, so ANY brev call killed mid-write (start-run's own `timeout`s, ENOSPC) can still empty it;
     this change removes the heartbeat as a concurrent writer, not that class. That is tracked on the srenix side.

## Pausing

`kubectl -n brev-heartbeat patch cronjob brev-heartbeat -p '{"spec":{"suspend":true}}'` (and `false` to resume). A re-apply of
`30-cronjob.yaml` does not undo it, because the manifest does not set the field.

## Alerting

No Slack webhook is wired (the loop it replaces had none set either). The signal is a **failed Job** in `brev-heartbeat`
(the entrypoint fails on any state but `ok`); the state history is in `/state/heartbeat.log` on the PVC. Adding
`BREV_HEARTBEAT_SLACK_WEBHOOK` from Vault is a one-env change if alerts are wanted.

## Open facts (to verify, not assume)

- The script header says the refresh token does not rotate (verified 2026-10-17). If so, the pod's use keeps the server-side
  session alive for the devcontainer's copy too. If a later Brev release rotates it, both copies break; the job's
  `auth_failed` state change is the signal.
- A Brev API key (`brev login --api-key`) would avoid session expiry entirely and would be the better credential for an
  unattended job; switch `credentials_json` to it if one is issued.
