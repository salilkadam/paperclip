# 13th Man review — paperclip PR #149 brev-heartbeat CronJob — ROUND 2
REVISION: 2c75ab37f5295247ddea8bfc66baa4e258bf2a21 (worktree /workspace/.wt/paperclip-brev-hb, clean; diff vs r1 head bbc0fed31c = 4 files)
TIER: safety, round 2 (round 1 found B1, B2)   MODEL: claude-fable-5-2 (Fable 5.2)
IMAGE: brev-heartbeat-buildcheck:local sha256:a25e7d1e8b06… created 2026-12-05T19:32:23Z (r1 image was c344d547…)
STAGE: paperclip PR #149 brev-heartbeat CronJob, code review after round-1 fixes   STATUS: FINAL (see ADDENDUM at the end for corrections)
DERIVATION: read the diff bbc0fed..2c75ab3 and the four manifests/scripts; re-ran r1's probe and 20+ new cycles of the REAL entrypoint in the rebuilt image
with a stub brev; computed the old/new condition over 500 cycles; read brev-cli v0.6.335 source and upstream ESO v1 types. No planning artifact used.

VERDICT: partly-confirmed — both round-1 blockers are CLOSED by re-run probe / upstream types; NO new blocker; three new/remaining MAJORs.
Probe scripts + raw output (re-runnable): /var/tmp/ac11-run/r2probe/probe/{driver.sh,driver2.sh,brev,sshok/ssh}, out.log, out2.log.
Run as: docker create --user 1000:1000 --cap-drop ALL --security-opt no-new-privileges --memory 256m --cpus 0.5 --entrypoint /bin/bash
brev-heartbeat-buildcheck:local /tmp/probe/driver2.sh ; docker cp probe C:/tmp/probe ; docker start -a C.  The REAL entrypoint runs every cycle.
Paths: S = deploy/scripts/brev-heartbeat.sh, C = deploy/manifests/brev-heartbeat/30-cronjob.yaml, E = …/10-externalsecrets.yaml,
R = …/README.md, EP = deploy/brev-heartbeat/entrypoint.sh, B = /var/tmp/brevsrc/brev-cli (v0.6.335) pkg/…

## Q1 — ssh config before the probe; ok/exit 0 when SSH works; degraded/exit 1 when it does not: CONFIRMED (stub brev, see limits)
Order in source: refresh S:149-155 precedes the probe loop S:160-187; C:53-54 sets REFRESH_EVERY=1.
  Q1.1-3  N=1, ~/.ssh + ~/.brev WIPED before each cycle (fresh pod), working-ssh stand-in  -> calls=[ls refresh], state=ok, exit=0  (x3)
  Q1r.1-3 CONTROL, old value N=6, same stand-in     -> cycle1 ok/exit 0, cycles 2,3 calls=[ls] degraded/exit 1  (r1's B1 reproduced: the plant can fail)
  Q4      r1's probe verbatim (/state/cycle=1) at N=1 -> calls=[ls refresh] state=ok exit=0   (r1: "ls" only, degraded, exit 1 — FLIPPED)
  Q2      N=1, REAL /usr/bin/ssh, refresh-written config with a failing ProxyCommand -> degraded, exit 1, proxylog="consulted"
          (so the real ssh does read the config the refresh wrote in that same cycle)
  Q3      refresh fails (no config)                  -> "WARN brev refresh failed", degraded, exit 1
  Q5a STOPPED -> degraded/1;  P5b (out.log, driver.sh) brev ls fails -> rc=1 auth_failed/1;  P5c (out.log) no credentials -> exit 2;  Q5d auth_failed then ok recovers -> exit 0.
Stand-in = sshok/ssh: exits 0 only if the real `ssh -G <target>` resolves a ProxyCommand from ~/.ssh/config. It is not an SSH server.
MY OWN FALSE POSITIVE (out.log P1): first run used HOME=/tmp/…; every cycle read "degraded". Cause: OpenSSH reads ~/.ssh/config from the
passwd home, not $HOME. In the image both are /home/hb (Dockerfile:22 useradd uid 1000, :29 ENV HOME; C:38 runAsUser 1000), so the pod is
fine — but it is a real coupling: change runAsUser (or run under an arbitrary-uid policy) and brev writes $HOME/.ssh/config while ssh looks
elsewhere -> permanent degraded. NOTE, not a defect at this revision.
NOT-VERIFIED: a REAL `brev refresh` + real ssh in a fresh pod (no credential by brief). From source only: refresh writes ~/.brev/ssh_config
(B store/ssh.go:151-162, MkdirAll) and the Include into ~/.ssh/config (B ssh/sshconfigurer.go:656-672; GetOrCreateFile MkdirAll, B store/file.go:83);
entries carry StrictHostKeyChecking no + UserKnownHostsFile /dev/null (B ssh/sshconfigurer.go:362-364,402-404), so a fresh pod's empty
known_hosts does not fail BatchMode; mint-cert is called through os.Executable() = /usr/local/bin/brev (B ssh/sshconfigurer.go:606-612).
Whether the pod network can reach the target's SSH endpoint is NOT-VERIFIED (no cluster). First real Job run settles all of it.

## Q2 — the changed condition (S:149): CORRECT for every N; devcontainer default UNCHANGED
  P7 (pure arithmetic, old `c%N -eq 1` vs new `c%N -eq 1%N`, cycles 1..500): N=0 0/0; N=1 old 0, new 500; N=2..12 differing cycles = 0 each
     (N=2 250/250, N=6 84/84).
  P6 (real script, 13 cycles, persistent HOME): UNSET -> 1 7 13; N=6 -> 1 7 13; N=2 -> 1 3 5 7 9 11 13; N=3 -> 1 4 7 10 13; N=1 -> all 13;
     N=0 -> none (the `-gt 0` guard short-circuits, so `1 % 0` is never evaluated); N=abc, N=-1 -> none (pre-existing: silently no refresh).
  Default is still 6 (S:59) -> the loop's behaviour is unchanged. The fix's claim "with N=1 the old condition was never true" is TRUE (old=0 of 500).
  Doc drift: S:45 does not say 0 disables / 1 = every cycle.

## Q3 — ExternalSecrets are valid ESO v1 by upstream types: CONFIRMED against upstream main; NOT-VERIFIED against the installed CRD
Fetched apis/externalsecrets/v1/externalsecret_types.go (upstream main, raw.githubusercontent.com) this round:
  ExternalSecretData {secretKey, remoteRef, sourceRef}; RemoteRef {key, metadataPolicy, property, version, conversionStrategy, decodingStrategy,
  nullBytePolicy}; Target {name, creationPolicy, deletionPolicy, template, manifest, immutable}; Template {type corev1.SecretType,
  engineVersion (default v2), metadata, mergePolicy, data map[string]string, templateFrom}; creationPolicy enum includes Owner.
Every field used in E:13-28 and E:37-56 is in that set; `optional` and brev.pem are gone (rg: no `optional:` key under the manifest dir; one hit, the comment E:5).
The template string E:47 equals the workspace precedent (k8s-infrastructure …/srenix/srenix-eso.yaml:43) minus `email`; engineVersion omitted = v2.
NOT-VERIFIED: the CRD version actually installed (upstream main is not the installed chart), ClusterSecretStore `vault-backend` path,
Vault keys. One `kubectl apply --dry-run=server -f 10-externalsecrets.yaml` settles the schema; `SecretSynced` on both settles store + keys.
Consequence of "both required": if `brev login` did not write ~/.brev/active_org.json, README step 2 fails at the vault CLI (loud). NOT-VERIFIED
that login always writes it.

## Q4 — did a fix introduce a new problem?
MAJOR N1 (r1's m3, ESCALATED by the B1 fix from 1 cycle in 6 to every cycle). Every cycle now downloads cloudflared (37,168,871 bytes) from github.com before doing anything else.
  P8, REAL brev in the image, fresh HOME, bogus credentials: rc=1 in 4 s, ~/.brev/cloudflared present, NO ~/.ssh — i.e. the download happens
  BEFORE auth and before any config is written (B cmd/refresh/refresh.go:70-74 returns on download error; B store/cloudflared.go:36-63, 106-112,
  version 2024.10.0, no checksum). At */10 that is 144 fetches/day, ~5.35 GB/day, unauthenticated, from the cluster's egress IP.
  Consequences: (a) a GitHub outage / throttle / egress change turns the Job red ("degraded") while Brev and the target are fine — a false
  alarm class that did not exist in the loop (it downloaded once); (b) an unverified executable is fetched every 10 min into a pod holding a
  full Brev account session. Peak memory 88 MB of 256 Mi — fine. Fix (one Dockerfile line): bake a sha256-pinned cloudflared 2024.10.0 at
  /home/hb/.brev/cloudflared (EP:12 `mkdir -p` keeps it; DownloadCloudflaredBinaryIfItDNE then skips). Probe to flip: P8 with network to
  github blocked must still write ~/.ssh/config, or `ls -la ~/.brev/cloudflared` mtime = image build time after a run.
NOTE deadline. Bounds unchanged: 90 + 120 + 90 = 300 s < 480 (C:22-24); they were always the worst case, now also the common path.
  Q6: refresh stub sleeping 200 s -> cut at wall=120 s, degraded, exit 1. Margin for scheduling + PVC attach + image pull = 180 s. OK.
  Brev API rate: refresh adds a few GETs per 10 min. NOT-VERIFIED server-side limits.
NOTE suspend removed — correct direction (client-side apply neither sets nor clears a field it never owned, so a manual
  `kubectl patch … suspend:true` survives a re-apply). But the comment C:12-13 is WRONG about the failure mode: with the Secret absent the
  pod never starts (secret volume C:70-75 is not optional -> FailedMount/ContainerCreating until activeDeadlineSeconds), so "entrypoint rc 2"
  is not what an operator sees; EP:14-17 is reachable only with an existing-but-empty key. Still fails closed and red. README gives no way
  to pause the job (e.g. for a deliberate re-login). NOT-VERIFIED on cluster.
NOTE seccomp. Probes ran with Seccomp: 2 (docker default filter), NoNewPrivs 1, CapEff 0, uid 1000: bash, jq, ssh 9.2p1, brev (Go, incl. a
  real 37 MB HTTPS download + file writes) all work. containerd's RuntimeDefault on k3s is NOT-VERIFIED but is the same profile family.
MINOR N2. Stale-state false green (reasoned, NOT run — my plant Q5e did not hold: S:76 chmod 700 re-opens the dir): write_status swallows
  errors (S:209 `2>/dev/null`), run_once returns 0 on degraded (S:199), EP:27 reads status.json. If /state turns read-only after an "ok"
  run, a later degraded cycle exits 0 with the stale "ok". auth_failed is not affected (rc=1). Fix: EP compares status.json checked_at / mtime.

## Q5 — can each new acceptance line fail? (R:38-44)
 a. R:38 "two consecutive Jobs … state=ok": CAN fail (Q1r shows the 2nd run failing under the old value). But the same commit set
    successfulJobsHistoryLimit: 1 (C:17) — only ONE successful Job is retained, so "two consecutive" cannot be read from retained successful Jobs (failed Jobs are kept, limit 5;
    /state/heartbeat.log has each cycle but no pod mounts it for reading); watch live. MINOR N3: say how (`kubectl get jobs -w`, or history limit 2-3).
 b. R:39-40 "24 h later a plain `brev ls` still succeeds": MAJOR N4 — passes without the CronJob. The only expiry datum in the repo is
    "idle from 10-15, expired by 10-17" (S:9-10): ≤ ~48 h, not known to be < 24 h. A 24 h pass cannot tell "the job kept it alive" from
    "it had not expired yet"; and ANY brev call in the devcontainer during the window (start-run polls for an hour) renews it itself.
    It can fail only if the idle lifetime is < 24 h, which nobody has measured. Needs: window > the observed expiry (≥ 72 h), zero brev
    calls in the devcontainer during it, stated as such — or the honest wording "not yet proven".
 c. R:41-44 "full-length run ends with credentials.json non-empty": CAN fail, but as r1 M3 said it passes identically with the CronJob
    never deployed (it tests step 5), and one pass against a fault seen 4 times in an unstated number of runs is weak. The added NOTE is
    accurate and is the right disclosure. r1's "state the run count / prior rate" is NOT addressed.

## r1 items still open (disposition needed)
 M2 no alert sink: now DOCUMENTED (R:46-50), not fixed; no owner/trigger. With the devcontainer loop retired the only signal of session
    expiry is a failed Job in a namespace nothing is shown to watch.
 m1 EP:19-23 still installs brev.pem and says refresh "provisions the key" (dead branch; contradicts E:5-6).
 m2 credential copy in the writable layer: mitigated (ttl 86400 -> 1800, C:26), not removed (no memory emptyDir HOME).
 m6 PVC storageClassName, m5 NetworkPolicy/PSA labels: unchanged.
 Stale text: R:22 "brev refresh comes round every 6 cycles" contradicts R:23; 20-pvc.yaml:2-3 same.

## DISSENT
 - "B1 fixed" is shown with a stub brev and a stand-in ssh. Nothing has yet executed a real refresh-then-ssh in a fresh HOME. The first
   real Job is the test; the PR should not say the probe "works", only that the ordering is right.
 - The fix trades a 5-in-6 false red for a dependency on github.com every 10 minutes (N1). It is cheaper to remove than to accept.
 - Acceptance b reads as proof that the job keeps the session alive and is not (N4); it is the line most likely to be quoted as "verified".
 - Commit message "Shown on the built image … N=6 -> 1 (unchanged)" is true but under-tested as stated; P7/P6 above are the fuller evidence.

## BLOCKERS: none.  (N1 and N4 are the two I would fix before deploy; neither makes the apply unsafe — every failure mode found is red, not silent, except N2.)

## WHAT I COULD NOT CHECK
 Cluster (installed ESO CRD, vault-backend, default StorageClass, PSA, containerd seccomp, pod egress to Brev/GitHub/target); Vault contents;
 any real Brev auth (real refresh output, cert minting, server rate limits, whether login writes active_org.json, session lifetime);
 the image that will be pushed (only the local build a25e7d1e…); PR #149 on GitHub (worktree HEAD only); read-only /state behaviour (N2).

## ADDENDUM (final call) — corrections and one more probe
 N2 is now DEMONSTRATED, not reasoned (driver3.sh, out3.log): after one ok cycle, `mkdir /state/status.json.tmp` (makes the write at S:209 fail),
   then a cycle whose refresh fails ->  `brev-heartbeat: cycle rc=0 state=ok`, EXIT 0, status.checked_at 3 s stale, while heartbeat.log says
   "ALERT state ok -> degraded … ssh=failed". This is the ONE exception to Q1's "a failing probe yields exit 1": it needs a status-file write
   fault on /state (read-only remount, full volume, stray .tmp). auth_failed under the same fault still exits 1 (R3: rc=1). Pre-dates this fix.
   Not a blocker (needs a storage fault), but it is the only SILENT mode found. Fix: S:209 must not swallow the failure, or EP:27 must reject a
   status.json whose checked_at pre-dates the cycle. Probe to flip: driver3.sh R2 must print exit=1.
 Q3 source: the first read was through WebFetch (a summarising model). Re-read RAW (curl -> r2probe/eso_types.go, 792 lines, upstream main):
   ExternalSecretData :277 {secretKey :282, remoteRef :286, sourceRef :290}; RemoteRef :294 {key :296, property :304};
   Target :239 {name :246, creationPolicy :252 (enum :40 Owner;Orphan;Merge;None;CreateOrMerge), template :262};
   Template :113 {type :115, engineVersion :121 (enum v2 :148), mergePolicy :127, data map[string]string :130}. No `optional` json tag anywhere.
 Installed ESO: k8s-infrastructure/deploy/tier3-operators/02-install-vault-eso.sh:53-56 installs the chart with NO --version, so the installed
   CRD is whatever was latest at install time — unknown from source. 106 workspace files already use external-secrets.io/v1 (computed, rg -c),
   which is circumstantial only. The server-side dry-run remains the one check that settles it.

## Dispositions (2026-12-05, main session)
- N1 FIXED: cloudflared 2024.10.0 is baked into ~/.brev, sha256 equal to Cloudflare's release notes. Re-probe: a real brev refresh leaves its sha256 and mtime unchanged.
- N2 FIXED: the entrypoint marks status.json older than the cycle start as stale:<state> and exits 1. Re-probe: unwritable status.json holding ok gives state=stale:ok, rc=1.
- N3 FIXED: successfulJobsHistoryLimit 3; README says to watch live.
- N4 FIXED in wording: the README says the session-keepalive claim is NOT YET PROVEN, and names the ≥72 h zero-call test.
- m1, stale text and the FailedMount comment FIXED; a Pausing section is added.
- M2 (no alert sink) ACCEPTED RISK. Owner: this README's Alerting section. Trigger: the first failed Job nobody noticed; then wire BREV_HEARTBEAT_SLACK_WEBHOOK from Vault.
- Dissent (B1 rests on a stub) ACCEPTED: the first real Job is the test; the PR says so.
- ssh reads the passwd home: noted; runAsUser is pinned to 1000 in the manifest.
