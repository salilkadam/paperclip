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
| `deploy/brev-heartbeat/Dockerfile` | debian slim + brev CLI v0.6.335 (sha256-pinned, agrees with the release's checksums file) + the unchanged `deploy/scripts/brev-heartbeat.sh` |
| `deploy/brev-heartbeat/entrypoint.sh` | seeds a private `~/.brev` from the Secret, runs one cycle, **exits non-zero unless the state is `ok`** (the script itself exits 0 when only the SSH probe fails) |
| `00-namespace.yaml` | namespace `brev-heartbeat`, separate from paperclip's `bionicorg` |
| `10-externalsecrets.yaml` | the session from Vault `secret/t6-apps/brev-heartbeat/session`; the Docker Hub pull secret from `secret/shared/dockerhub` |
| `20-pvc.yaml` | state across runs (`status.json`, `last_state`, `cycle`) so alerts fire on state CHANGES and `brev refresh` comes round every 6 cycles |
| `30-cronjob.yaml` | `*/10`, `concurrencyPolicy: Forbid`, `backoffLimit: 0`, deadline 480 s (the script's own bounds sum to 300 s), applied `suspend: true` |

## Procedure

1. **Log in once** in a shell: `brev login` (produces `~/.brev/credentials.json`).
2. **Write the session to Vault from the files**, never through a shell variable or the transcript:
   `vault kv put secret/t6-apps/brev-heartbeat/session credentials_json=@$HOME/.brev/credentials.json active_org_json=@$HOME/.brev/active_org.json`
   (add `brev_pem=@$HOME/.brev/brev.pem` only if step 6 shows `brev refresh` *generates* the key, so that
   the pod does not mint a second one).
3. **Build from a clean `main`**, tag with its 7-char SHA (workspace rule 2):
   `docker build -f deploy/brev-heartbeat/Dockerfile -t docker4zerocool/brev-heartbeat:<sha> . && docker push …`,
   and set that tag in `30-cronjob.yaml` through a PR.
4. **Apply** `kubectl apply -f deploy/manifests/brev-heartbeat/`. Check that `kubectl -n brev-heartbeat get externalsecret` shows
   `SecretSynced` for both, then `kubectl -n brev-heartbeat patch cronjob brev-heartbeat -p '{"spec":{"suspend":false}}'`.
5. **Retire the devcontainer loop**: `brev-heartbeat.sh stop` and `brev-heartbeat.sh uninstall-hook` (the hook respawns it in every
   new shell, so stopping the process alone is not durable).
6. **Verify, by evidence rather than by the job's own health:**
   - a Job completes `state=ok` (logs: `brev-heartbeat: cycle rc=0 state=ok`);
   - `~/.brev/brev.pem` in the devcontainer is byte-identical before and after a pod's `brev refresh` (if it is not, the pod
     regenerated the key: add `brev_pem` to Vault as in step 2);
   - **the problem is gone only when** a full-length srenix run (`start-run`, about an hour) ends with the devcontainer's
     `credentials.json` still non-empty, while no heartbeat loop runs in the container.

## Open facts (to verify, not assume)

- The script header says the refresh token does not rotate (verified 2026-10-17). If so, the pod's use keeps the server-side
  session alive for the devcontainer's copy too. If a later Brev release rotates it, both copies break; the job's
  `auth_failed` state change is the signal.
- A Brev API key (`brev login --api-key`) would avoid session expiry entirely and would be the better credential for an
  unattended job; switch `credentials_json` to it if one is issued.
