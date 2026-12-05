# 13th Man review — paperclip PR #149 brev-heartbeat CronJob
REVISION: bbc0fed31c80743e71a12a3bd1170da9965c634f  TIER: safety, round 1  (in progress; findings appended below)
MODEL: claude-fable-5-2 (Fable 5.2)   VERDICT: partly-confirmed — safe to apply (fails closed), NOT fit to deploy as written
Sources: worktree /workspace/.wt/paperclip-brev-hb @ bbc0fed31c; brev-cli v0.6.335 cloned to /var/tmp/brevsrc/brev-cli (1733b3d5, the tag the Dockerfile pins);
ESO upstream apis/externalsecrets/v1/externalsecret_types.go (main); image brev-heartbeat-buildcheck:local (sha256:c344d547…).
Paths below: P = deploy/…, B = brev-cli pkg/….

## Safety answer (what can it do, with what, to what)
- Credential = a full Brev USER session (refresh token "sessionKey:deviceID", B auth/kas.go:64,187). It is not scoped: whoever reads the
  Secret/pod can create/start/stop/delete instances on the account. The job itself only calls `brev ls` (script:137), `brev refresh`
  (script:148, 1 cycle in 6) and `ssh <target> true` (script:170). `brev start` is the only billing call and is unreachable with
  ENSURE_RUNNING="0" (script:162; cronjob:51-52 sets it explicitly). No stop/delete call exists in the script.
- `brev refresh` (B cmd/refresh/refresh.go:70-95): downloads cloudflared if absent, GETs the user's key from the server
  (B store/user.go:65 `api/me/keys`), writes it to ~/.brev/brev.pem (B ssh/sshconfigurer.go:162) and rewrites ssh config. The key is
  FETCHED, not generated client-side; nothing in that path POSTs/rotates. Per-instance SSH certs use a separate locally generated
  ed25519 key (B sshcert/sshcert.go:73-74) under ~/.brev. So from client source a pod cannot rotate brev.pem or the session for
  another client. NOT-VERIFIED: server behaviour (whether minting a cert or using one deviceID from two hosts invalidates anything).
- Token refresh returns the SAME refresh token (B auth/kas.go:73; auth.go:444-461 keeps the old one if empty): no client-side rotation.
- Blast radius if wrong: apply is fail-closed (suspend:true, no SA token, own namespace). Worst cases: (a) Secret leak = full Brev
  account; (b) job quietly not running = session expires (idle expiry ~2 days per script:9-10) and nobody is told.

## BLOCKER
B1. The SSH probe fails on 5 of every 6 runs, so the Job is red 5/6 and state flaps ok<->degraded. `brev refresh` (which writes
    ~/.ssh/config + ~/.brev/ssh_config) runs only when cycle%6==1 (script:147); the cycle counter persists on the PVC (20-pvc.yaml)
    but HOME is the pod's ephemeral layer (entrypoint.sh:12, Dockerfile:29), and `brev ls` writes no ssh config (`rg -i 'refresh|ssh'
    B cmd/ls/` = empty; root hooks B cmd/cmd.go:153-170 only analytics/version). In the loop this never showed because HOME persisted.
    PROBE (re-runnable, ran it): in the image, stub BREV_BIN whose `ls` returns paperclip-linux RUNNING, /state/cycle=1, run the
    entrypoint -> `state=degraded`, `brev-heartbeat: cycle rc=0 state=degraded`, exit 1, stub calls = "ls" only,
    `ssh: Could not resolve hostname paperclip-linux`. Fix must flip this to state ok (e.g. REFRESH_EVERY=1 — the script's bounds
    already budget 120 s for it every run — or ~/.brev + ~/.ssh on the PVC, which then puts tokens on the PVC).
    Residual: cycle-1 success (real refresh then ssh in a fresh pod) is NOT-VERIFIED — no credential.
B2. `optional: true` on ExternalSecret data entries (10-externalsecrets.yaml:28,33) is not a field of ESO v1 ExternalSecretData
    (fields: secretKey, remoteRef, sourceRef; remoteRef: key, metadataPolicy, property, version, conversionStrategy,
    decodingStrategy, nullBytePolicy — upstream types.go:282-320). Zero precedent in /workspace/Deploy/k8s-infrastructure (the only
    `optional:` hits are pod env refs). Either kubectl strict validation rejects the apply, or the field is pruned and the missing
    `brev_pem` property — README step 2 omits it by default (README:29-31) — fails the WHOLE sync, so the Secret is never created.
    Fails closed, but README step 4 cannot reach SecretSynced. NOT-VERIFIED against the installed CRD (no cluster access by brief).
    Probe: `kubectl apply --dry-run=server -f 10-externalsecrets.yaml` on the target; then ES status with only the two documented keys.
    Simplest fix: drop brev.pem entirely (see m1) and make active_org_json required or a separate ExternalSecret.

## MAJOR
M1. Silent re-suspend. cronjob:14 commits `suspend: true`; README:36 unsuspends with an imperative patch. The next
    `kubectl apply -f` (README step 3's own image-tag PR, or any later change) sets it back, and a suspended CronJob creates no Job,
    so nothing fails and the session expires quietly. Commit suspend:false once the secret exists, or keep it out of the manifest.
M2. No alert sink. BREV_HEARTBEAT_SLACK_WEBHOOK is unset in cronjob:46-52, so `alert` (script:105-113) writes only to
    /state/heartbeat.log on a PVC no one reads; brev's own stderr is discarded (script:137,148,170). The only signal is a failed Job
    in a namespace nothing is shown to watch. With B1 unfixed that signal is permanently red, i.e. useless. (Workspace rule 8.)
M3. Acceptance (README:39-44) is weak in all three parts:
    - "a Job completes state=ok" is satisfied by the one refresh cycle while the next five fail (B1).
    - "brev.pem in the devcontainer is byte-identical before/after a pod's refresh" CANNOT fail: the pod has no access to that file,
      and the only writer of it is the devcontainer's own `brev refresh`. It tests nothing about server-side key regeneration.
    - The hour-long run can fail, but it passes equally with the CronJob never deployed (it tests "loop stopped", not this change),
      and one pass against a fault seen 4 times in 3 days is weak; state the number of consecutive runs and the prior failure rate.
M4. "Nothing can race it" (commit msg; Dockerfile:7; README:12) overstates — see Hypothesis. The devcontainer file is still written
    by every other brev process there whenever the 15-min access token is stale.

## MINOR
m1. brev_pem in Vault is pointless and adds a private key to Vault: refresh overwrites brev.pem from the server unconditionally
    (B ssh/sshconfigurer.go:162). README:30-31 and entrypoint.sh:19-20 ("provisions the key for this pod") mis-describe it.
m2. Credential copies land in the container writable layer on node disk (entrypoint.sh:18-22; readOnlyRootFilesystem:false,
    cronjob:58) and finished pods are kept 24 h (ttlSecondsAfterFinished 86400, cronjob:26). Use an emptyDir{medium: Memory} HOME.
m3. Every refresh cycle downloads cloudflared unpinned from the internet into the pod (B cmd/refresh/refresh.go:71-72), inside the
    120 s bound; a slow download = WARN + failed probe. Not sha-pinned like brev itself. Bake it into the image or accept.
m4. dockerconfigjson template (10-externalsecrets.yaml:52) matches workspace precedent (srenix-eso.yaml:43) minus email/
    engineVersion/mergePolicy — fine; a PAT containing `"` or `\` would break the JSON (same in precedent). Vault keys
    username/pat exist per precedent manifests; Vault itself NOT-VERIFIED.
m5. No seccompProfile: RuntimeDefault, no PSA labels on the namespace, no NetworkPolicy (egress-only job).
m6. PVC has no storageClassName (20-pvc.yaml) — relies on a default class; RWO pins the job to one node. NOT-VERIFIED on cluster.
m7. README step 1 "brev login in a shell" does not say WHERE. In the devcontainer it replaces that container's session with a new
    sessionKey (B auth/kas.go:187) mid-whatever is running; whether a new login invalidates the old session is NOT-VERIFIED.

## NOTE / false positives hunted (things that are fine)
- Secret mount 0440 + fsGroup 1000 + runAsUser 1000 is readable; 0400 would not be (cronjob:36-40,70-71). Correct.
- Nothing prints token material: status.json = checked_at/host/state/reason/minutes/targets (script:200-207); the log has states only;
  entrypoint has no `set -x`. Image has no python3, so access_token_minutes_left is always null (script:90) — cosmetic.
- Deadline: 90+120+90 = 300 s for ONE target (script:137,148,170) < 480 (cronjob:25). Adding targets adds 90 s each — the sum is
  hand-computed in a comment. Forbid + backoffLimit 0 + startingDeadlineSeconds 300 are consistent.
- automountServiceAccountToken:false, drop ALL, no privilege escalation: present. Image placeholder tag fails closed.
- README step 2 uses `key=@file`: no secret in argv, history or transcript. It does error if active_org.json is absent.
- "degraded exits 0 from the script" (entrypoint.sh:29) is true (script:197, 291) and the entrypoint's override is right.

## Hypothesis (local file race, not server rotation)
PARTLY SUPPORTED. For: the credential write is unlocked and non-atomic — touchFile = fs.Create (truncates, B files/files.go:240),
then Truncate(0) (:180), then ioutil.WriteFile (:191); any stale-token brev process does it (auth.go:259-264 -> :461). Against
rotation: the client keeps the same refresh token (kas.go:73); a server rejection returns nil with NO write (kas.go:66-67), and
logout DELETES the file (store/authtoken.go:72-77) — neither yields 0 bytes. Probe: fake creds -> rc 1, file unchanged (43 bytes);
0-byte creds -> rc 1, stays 0 (no self-repair).
But two COMPLETE overlapping writers each end by writing the full file, and a reader in the window errors without writing. A
PERSISTENT 0-byte file needs a writer that is killed or fails between truncate and write: `timeout 90/120` killing brev
(script:137,148), start-run's own timeouts, or ENOSPC on the shared $HOME disk. So the heartbeat is a plausible killer but not the
only one; start-run's own overlapping/killed brev calls can still empty the file after this ships. NOT-VERIFIED which process did it.

## Could not check
Cluster (CRD schema, default StorageClass, PSA, vault-backend path), Vault contents, any real Brev auth (cycle-1 behaviour, server-side
effects of a second client on one session, cert issuance), the image that will actually be pushed (only the local build), PR #149 on GitHub.
