# Bionic Kubernetes Deployment

Helm charts and deployment scripts for deploying Bionic to a Kubernetes cluster.

## Quick Start

### Prerequisites

1. **Cluster access** — `kubectl` configured with admin access
2. **Helm** — v3.x installed
3. **Docker** — for building the image
4. **Git** — for version tag

### Pre-deployment Checklist

Before running `deploy.sh`, ensure these are set up:

| Step | Command | Status |
|------|---------|--------|
| 1. Create namespace | `kubectl create ns bionicorg` | ⬜ |
| 2. Create PG user/db | `./deploy/scripts/setup-postgres.sh` | ⬜ |
| 3. Create Keycloak client | `./deploy/scripts/setup-keycloak.sh` | ⬜ |
| 4. Populate Vault secrets | `./deploy/scripts/setup-vault-secrets.sh` | ⬜ |
| 5. Build & push image | `./deploy/scripts/build-and-push.sh` | ⬜ |
| 6. Create DNS record | `org.baisoln.com` → `192.168.0.210` | ⬜ |

> Step 4 generates `paperclip_secrets_master_key` **exactly once** and then
> preserves it forever. On a rebuild of an *existing* Org (DB survives), the
> Vault secret must already contain the original master key — a new key makes
> every previously encrypted managed secret unreadable.

### Deploy

```bash
# 1. Build and push the image
./deploy/scripts/build-and-push.sh

# 2. Run the full deployment (creates namespace, applies Helm, waits for rollout)
./deploy/scripts/deploy.sh

# That's it. The script handles:
# - Creating the bionicOrg namespace
# - Docker pull secret (if credentials provided via DOCKER_USERNAME/DOCKER_PASSWORD)
# - Helm install/upgrade with the correct image tag
# - Waiting for deployment readiness
```

## Helm Values Reference

See `helm/bionic-org/values.yaml` for all configurable options. Key values:

```yaml
namespace: bionicorg
domain: org.bailsoln.com

image:
  repository: docker4zerocool/bionic
  tag: ""  # defaults to chart appVersion
  pullPolicy: Always

postgresql:
  cluster: pg-ceph
  namespace: pg
  database: bionicOrg
  username: bionicOrg

vault:
  path: t6-apps/bionic-org/config
  secretStore: vault-backend
  masterKeySecretKey: paperclip_secrets_master_key

persistence:            # /paperclip instance state — DO NOT disable
  enabled: true
  size: 20Gi
  storageClassName: nfs-client   # RWX: rolling updates never deadlock
  mountPath: /paperclip
  fsGroup: 1000

keycloak:
  url: https://auth.bailsoln.com
  realm: Bionic

ingress:
  className: kong
  tls:
    enabled: true
    secretName: bionic-org-tls
```

## Vault Secrets

Two Vault paths feed this deployment via ESO (both synced every 5 min — never edit the K8s Secrets directly):

1. **`t6-apps/bionic-org/config`** → K8s Secret `bionic-org-secrets` (app config):

| Key | Description |
|-----|-------------|
| `database_url` | PostgreSQL connection string |
| `better_auth_secret` | Better Auth session secret (random) |
| `session_secret` | Session encryption secret (random) |
| `keycloak_client_id` | Keycloak client ID |
| `keycloak_client_secret` | Keycloak client secret |
| `minio_root_user` | MinIO access key |
| `minio_root_password` | MinIO secret key |
| `paperclip_secrets_master_key` | **AES-256-GCM master key** (`local_encrypted` provider). base64 of a 32-byte key. Generated once by `setup-vault-secrets.sh`; NEVER regenerate while encrypted secret versions exist in the DB — all managed secrets (agent API keys, OAuth tokens, provider keys) become permanently undecryptable. Backed up off-cluster. |
| `storage_s3_bucket` | S3 bucket name (if using S3 storage) |
| `storage_s3_endpoint` | S3 endpoint (if using S3 storage) |

2. **`shared/api-keys`** (org-wide shared provider keys) → K8s Secret `bionic-org-api-keys`, mounted via `envFrom` so adapter child processes inherit provider credentials (keys land lowercase and verbatim). Contains `anthropic_api_key`, `claude_subscription_token`, `github_token`, `openai_api_key`, `gemini_api_key`, `openrouter_api_key`, and more. The deployment exposes uppercase CLI-convention aliases for `CLAUDE_CODE_OAUTH_TOKEN`, `GITHUB_TOKEN`, and `OPENAI_API_KEY` only. **`ANTHROPIC_API_KEY` is deliberately NOT aliased** (`vault.anthropicApiKeyAlias: false`): Claude Code/ACP auth precedence picks `ANTHROPIC_API_KEY` over `CLAUDE_CODE_OAUTH_TOKEN`, so a pod carrying it makes every `claude_local` agent bill the prepaid API account and silently ignore its Claude subscription login. This caused the 2026-10-06 incident where every claude_local run failed with "Credit balance is too low" while the ESO-synced subscription token in the same pod was healthy. Runs that should be on subscription show `usage_json->>'billingType' = 'subscription_included'`; `metered_api`/`api` means something re-introduced an API key.

   `MCP_API_KEY` is also aliased (from `mcp_api_key`, `vault.mcpApiKeyAlias: true`) for the central media skills, which call the self-hosted GPU stack at `https://mcp.baisoln.com`.

3. **`t6-apps/voice-studio/config`** (media bucket) → K8s Secret `bionic-org-media-keys` (`vault.mediaS3`). Only `minio_access_key`, `minio_secret_key` and `minio_bucket` are synced, exposed as `MEDIA_S3_ACCESS_KEY` / `MEDIA_S3_SECRET_KEY` / `MEDIA_S3_BUCKET`, plus the non-secret `MEDIA_S3_ENDPOINT` (`https://s3.baisoln.com`). Used by `skills/marketing-video-studio` to upload and presign avatalk inputs. Never the MinIO root pair.

## Central model access (mandatory for new agents)

The platform, not each agent or each user, provides model access to every
`opencode_local` agent in every company. `values.yaml` → `modelAccess` renders
four server env vars into the ConfigMap:

| Env var | Effect |
|---|---|
| `PAPERCLIP_OPENCODE_PROVIDERS` | GPU-AI gateway provider block. Its key is `{env:MCP_API_KEY}` (Vault `shared/api-keys` → ESO), so no key is stored in any agent or user secret |
| `PAPERCLIP_OPENCODE_SMALL_MODEL` | Gateway-served helper model |
| `PAPERCLIP_ADAPTER_MODELS` | The models the deployment serves. New agents default to the first entry; creating a **new** agent on any other `opencode_local` model is rejected (422 `model_not_provided_by_deployment`) |
| `PAPERCLIP_OPENCODE_AGENT_DATA_ROOT` | Each agent gets `<root>/<agentId>/opencode/{data,state}` automatically, so agents never share one OpenCode SQLite DB |

Consequences:
- Agents need no per-agent provider env and no per-user GPU-AI key. Any board member can chat with any agent.
- Board-created, onboarding-created and agent-hired agents all get the same setup. An agent hired by another agent also inherits its manager's model.
- An agent's own env still overrides the central values (board-only escape hatch). Changing the gateway or the model list is a values change plus `helm upgrade`, with no per-agent edits.

> **Re-seeding Board managed secrets:** after a Case-C rebuild, read the needed values from `bionic-org-api-keys` (`kubectl -n bionicorg get secret bionic-org-api-keys -o go-template=...`) and enter them once in the Board UI — the UI encrypts them into the DB under the master key; the env wiring covers CLI-level fallback.

## Chat channels (Slack and others): how answers reach the person

Built into the platform since 2026-10-30, so every company and every new agent
gets it with no per-agent setup. Learned from Reliora's CMO, whose Slack
answers were lost (REL-3145, REL-3210).

**How delivery works**

- A chat message creates or wakes a task. The bot posts a placeholder
  ("<Agent> is working…").
- Paperclip delivers the run's **final response** to the thread. That
  response is the adapter's summary. A summary that opens with narration
  ("I need to …", "Let me …", see `NARRATION_OPENERS` in
  `server/src/services/heartbeat-run-summary.ts`) is dropped, and the thread
  then shows "no final response to show yet".
- `opencode_local` reports only the final answer message as the summary
  (`packages/adapters/opencode-local/src/server/parse.ts`). Before the fix it
  joined every step's narration, so the answer was dropped.
- When a run creates a question or confirmation card, **the card is that
  run's chat-visible result**, and the run's own comments stay internal.
  Setting the task `done` in the same run expires the card, and the person
  sees nothing.

**What agents are told.** These rules are injected on every chat turn by
`server/src/services/chat-reply-guidance.ts`. They apply to every chat
provider except GitHub (which replies through task tools) and voice:

- Answer once, in the final response, with no working notes.
- Don't repeat the answer as a comment.
- Board cards: summary first, every condition in the card itself, about
  1,200 characters, full detail in a named task document.
- Keep a waiting task `in_review`.

The `paperclip` and `board-plain-language` skills carry the same board rules
for non-chat approvals.

**Cards and provider limits.**
`server/src/services/chat-channels/publications/card-limits.ts`:

- A prompt longer than 160 characters moves into the card body, so no words
  are lost.
- At send time, cards are fitted to each provider's limits. Slack allows a
  150-character header, 3,000-character sections and 75-character buttons;
  Discord allows 256, 4,096 and 80.
- A body that is still too long is shortened with a link to the task, and
  `logger.warn` records it.
- A Slack `invalid_blocks` rejection falls back to plain text with the task
  link.

**Slack mentions.** New Slack endpoints default to `requireAtMention: false`.
The bot then answers replies in threads it has joined without a fresh
@-mention. Top-level channel messages that don't address it are still
ignored. An operator can still require mentions per endpoint.

**Diagnosing a "silent" bot**

```bash
# was the message admitted or filtered? did a publication fail?
GET /api/chat-endpoints/<endpointId>/activity        # delivery filtered / publication failed + Slack error
GET /api/issues/<issueId>/chat-binding               # publicationState: published | failed
GET /api/issues/<issueId>/runs                       # run status; resultJson.presentationDecision.reasonCodes
#   external_chat_final_response_unavailable → the adapter gave no usable final answer
POST /api/chat-endpoints/<endpointId>/publications/<id>/replay   # resend a failed publication
#   409 chat_terminal_interaction_publication_not_replayable → its card was already answered or expired
```

`deploy/scripts/agents-retire-chat-reply-block.mjs` removes the per-agent
stopgap block that predated this fix (`--check` confirms it's gone in every
company). A fresh instance never has that block.

## Kubernetes Resources Created

| Resource | Name | Purpose |
|----------|------|---------|
| Namespace | `bionicorg` | Isolation namespace |
| ServiceAccount | `bionic-org-sa` | Service account for the pod |
| ConfigMap | `bionic-org-config` | Non-secret environment variables |
| Service | `bionic-org` | ClusterIP service on port 80→3100 |
| Deployment | `bionic-org` | Main application deployment |
| Ingress | `bionic-org` | Kong ingress with TLS |
| Certificate | `bionic-org-tls` | cert-manager TLS certificate |
| PVC | `bionic-org-data` | NFS RWX 20Gi at `/paperclip`: instance state (signing keys, local_disk storage, agent workspaces) |
| ExternalSecret | `bionic-org-secrets` | Vault → K8s secret sync (5m), app config |
| ExternalSecret | `bionic-org-api-keys` | Vault `shared/api-keys` → K8s secret sync (5m), provider keys |
| ExternalSecret | `bionic-org-media-keys` | Vault `t6-apps/voice-studio/config` (3 properties) → media-bucket creds for the video skills |
| ExternalSecret | `bionic-org-pg-superuser` | PG credentials (if separate) |

## Disaster Recovery — rebuilding the Org from scratch

Source of truth for re-creation is **this chart + Vault + the CNPG database**.
The K8s Secret `bionic-org-secrets` is only a 5-minute cache of Vault —
never edit it directly (`kubectl patch` edits get reverted by ESO).

### Case A — app/pods deleted, database and Vault intact (common case)

```bash
helm upgrade --install bionic-org ./deploy/helm/bionic-org --namespace bionicorg
# ESO re-syncs the K8s secret; the master key comes from Vault via
# PAPERCLIP_SECRETS_MASTER_KEY; /paperclip re-attaches from the NFS PVC.
```

### Case B — namespace wiped, DB + Vault + NFS share intact

Run the Pre-deployment Checklist steps 1, 4 (skip 2–3, 6), then `deploy.sh`.
Do **not** let `setup-vault-secrets.sh` regenerate the master key (it won't —
it preserves; only `--rotate-master-key` changes it).

### Case C — everything lost (fresh cluster, fresh DB)

1. Full checklist (steps 1–6). `setup-vault-secrets.sh` generates a brand-new
   master key — fine for a fresh DB; back it up off-cluster immediately.
2. After rollout, sign in via Keycloak and re-enter all managed secrets in the
   Board UI (Anthropic/API-provider keys, Claude OAuth, GitHub token,
   GPU-cluster key). These live encrypted **in the DB** under the master key —
   they are not in Vault or the PVC and cannot be restored from this repo.
3. Recreate the watchdog agent: copy `deploy/` into the app pod and run
   `deploy/scripts/create-sr-engineer-agent.sh`, then bootstrap its Claude
   credential from the Vault-synced `claude_subscription_token` pod env
   (see "Sr. Engineer" section), bind it, and enable the heartbeat. Also
   re-run `register-cluster-mcp-servers.sh` and
   `apply-agent-opencode-data-isolation.sh`.

### Verify any restore

```bash
kubectl -n bionicorg get pods,externalsecret,pvc
# Externalsecret READY=True, PVC Bound, pod env resolves master key:
kubectl -n bionicorg exec deploy/bionic-org -- node -e \
  'console.log("master key set:", !!process.env.PAPERCLIP_SECRETS_MASTER_KEY)'
curl -sk https://org.baisoln.com/api/health
# Then check a heartbeat run reaches a real model call (no
# "Secret decryption failed" in pod logs).
```

## Brev sandbox environment (`paperclip-linux`, ssh-docker)

The environment "Brev paperclip-linux (ssh-docker)" (`4123fb2c-ee70-4cc7-97bb-b0354ee66de3`)
runs each sandbox lease in a Docker container on the Brev/Crusoe box
`paperclip-linux` (`ubuntu@216.86.169.255`). The plugin connects with plain SSH
to the public IP. It does **not** use a Brev CLI token, so a Brev session expiry
does not disconnect it. A Brev token is only needed to start, stop, or recreate
the instance (see `deploy/scripts/brev-heartbeat.sh`).

- **Credential:** a dedicated ed25519 key, comment `paperclip-sandbox@bionic-org`.
  An SSH key has no expiry.
- **Source of truth:** Vault `secret/t6-apps/bionic-org/sandbox`
  (`brev_ssh_private_key`, `brev_ssh_public_key`, `brev_known_hosts`,
  `brev_host`, `brev_ssh_user`, `brev_instance`).
- **Runtime:** since 2026-10-25 the environment's `sshPrivateKey` is the
  read-only HashiCorp Vault external reference `939ce914-e849-4737-b895-6a7f8ffa4f9f`
  (`t6-apps/bionic-org/sandbox#brev_ssh_private_key`, Bionic AI Solutions). The server
  reads the key from Vault at use time (doc/SECRETS-VAULT-PROVIDER.md); nothing is copied.
- **Rotate:** generate a new key, add its public key to `~/.ssh/authorized_keys` on the
  host, `vault kv patch secret/t6-apps/bionic-org/sandbox brev_ssh_private_key=@id ...`,
  then `paperclipai environment probe 4123fb2c-ee70-4cc7-97bb-b0354ee66de3`. Remove the
  old authorized_keys line after the probe passes. `sync-brev-sandbox-key.sh` (the old
  copy-into-Paperclip script) is retired. The former copy `a2c362be-…` stays unbound until
  the Vault soak ends (rollback: point `sshPrivateKey` back at it).
- **Why not an ESO env var:** local agent processes inherit the app pod
  environment, and an agent must never hold the host key.
- **Cross-company use:** the environment is instance-scoped, and the secret is
  owned by Bionic AI Solutions. Since #44 the server resolves an environment
  secret under the company that owns it. Before #44 every Reliora probe and run
  failed with "Secret must belong to same company".
- **If the box is recreated:** the public IP and host keys change. Update `host`
  and `knownHosts` on the environment, update `brev_host` and
  `brev_known_hosts` in Vault, add `brev_ssh_public_key` to
  `~ubuntu/.ssh/authorized_keys`, then run the sync script.

## Google Drive artifact space ("AI Team")

**Since 2026-12-02 agents reach Google only through the Connect Hub connection** (owner's rule).
Each company has its own "AI Team" space: Reliora's is the one below, in the
Reliora Google account's Drive; Bionic's is in the Bionic Google account's Drive (layout
below). `deploy/scripts/agents-drive-via-connect-hub.mjs` writes each agent's Drive section
(folder ids, `hub_execute google-drive.drive_create_file_from_text`, `hub_read
google-drive.drive_list_files`); re-run it after hiring an agent or changing a folder. The
`Loc-Google Workspace` connection is disabled in Reliora and archived in Bionic; the history
below documents it for the AgentMail plugin, which still files attachments through gworkspace.

Agent-created documents were previously dropped into the approved Google Drive space
"AI Team" (folder id `1MmJAx3Rkag90KSSlFISiVvkuWwvO38dK`) via the
`Loc-Google Workspace` MCP connection (`https://mcp.baisoln.com/gworkspace/mcp`,
Kong `apikey` header from the `loc-gworkspace-apikey` Paperclip secret).
The linked Google account is `salil-bionicaisolutions` (tenant `base`).
Every gworkspace call needs explicit `tenant_id: "base"` plus `account: "<alias>"`;
the catalog exposes 23 `gw_*` tools and has **no file-delete verb**, so cleanup of
a stray artifact must be done in the Drive UI.

### Credential chain (three separate links — do not conflate them)

1. **Paperclip → Kong**: the bound secret value must equal a registered Kong
   key-auth credential. Ours is `mcp-shared-apikey` in namespace `mcp`
   (Vault `shared/api-keys` key `mcp_api_key`, ESO `refreshInterval: 1h`).
   The gworkspace app trusts *only* Kong-injected `x-consumer-username`, and it
   rejects Kong's `gworkspace-anon` anonymous fallback, so an unregistered key
   returns `401` rather than degrading.
2. **Kong → gworkspace app**: `mcp-gworkspace-key-auth` on
   `mcp-gworkspace-ingress`, `key_names: [apikey, X-API-Key]`.
3. **gworkspace app → Google**: the tenant OAuth client from Vault
   `t6-apps/mcp/config` key `gworkspace_tenants_json` → ESO
   `mcp-gworkspace-tenants` → `/etc/mcp/tenants.json`. The `GOOGLE_AUTH_TOKEN`
   pod env (Vault `t6-apps/bionic-org/config`) is **not** this client and is read
   by no code path.

ESO caches for an hour; after changing Vault, force a reconcile with
`kubectl annotate externalsecret <name> force-sync=$(date +%s)`.

### Known failure mode: health says `ok`, every call returns 401

Health checks resolve credentials from `tool_connections.credential_refs`, but
agent dispatch resolves them from `connection_grants.credential_secret_refs`
(`resolveCredentialHeadersUnrecorded` in `server/src/services/tool-gateway.ts`
skips a header ref with no matching grant ref). A connection whose grant refs
are empty therefore reports healthy while every real call goes to Kong
unauthenticated.

Signatures: `tool_call_events.metadata.execution.response.httpStatus = 401` with
`credential_refs` populated but `select credential_secret_refs from
connection_grants` returning `[]`.

Repair with the supported reconnect flow (`POST /api/tool-connections/:id/reconnect`),
then confirm the grant ref landed; `deploy/scripts/fix-gws-grant-credential-ref.sh`
and `fix-gws-grant-credential-ref-sql.sh` do both and are idempotent. Verify with
`deploy/scripts/prove-drive-list-e2e.sh` (read path) and
`prove-drive-write-e2e.sh` (write path).

### Deep health probes (keep upstream tokens in use)

A plain health check sends only `tools/list`. That call does not use the
per-account Google refresh tokens, so a connection can show `ok` while every
real Drive call fails with `unauthorized_client`. To find this early, set
`config.healthProbes` on the connection. Each probe is one read-only tool call:

```json
"healthProbes": [
  {
    "label": "Drive: salil-bionicaisolutions",
    "toolName": "gw_list_files",
    "arguments": {
      "tenant_id": "base",
      "account": "salil-bionicaisolutions",
      "query": "'1MmJAx3Rkag90KSSlFISiVvkuWwvO38dK' in parents and trashed=false",
      "max_results": 1
    }
  }
]
```

- The 15-minute connection health sweep and the board **Check health** action
  run each probe through the tool gateway. The probe uses the same grant,
  credentials, and dispatch path as an agent call.
- A probe skips the policy engine. It records no invocation, creates no
  approval, and uses no agent rate limit.
- The check runs all probes. When one or more fail, the connection health
  becomes `degraded` with each failing probe label and the provider message.
  The connection then shows in apps-needing-attention. `unauthorized_client`,
  `invalid_grant`, and `invalid_client` add a re-consent hint.
- `degraded` does not hide the tools from agents. A connection with several
  accounts stays usable for the accounts that still work. (`error`, `failed`,
  and `missing_secret` still hide the tools.)
- The regular call also keeps each refresh token in use. Google expires a
  refresh token after 6 months without use.
- A probe cannot renew a revoked consent. A person must re-consent with
  `deploy/scripts/mint-gws-consent-url.mjs <account>`.
- If the OAuth consent screen for project `bionic-core-503216` has publishing
  status "Testing", Google expires refresh tokens after 7 days. Set it to
  "In production" (or audience "Internal") to stop weekly re-consent.
- Maximum 5 probes for each connection. Use one probe for each account that
  agents use.

### Consent: "Google hasn't verified this app" / blocked

The default scope preset includes `gmail.modify` and `gmail.send`, which are
Google **restricted** scopes. An unverified OAuth client requesting them is hard-
blocked for anyone not on the consent screen's test-user list, so a Drive-only
connect fails as part of the whole preset. Add the operator as a test user (or set
the audience to Internal) before re-consenting. Existing refresh tokens keep
working — only *new* consents are blocked — so a block does not explain an
already-linked account failing.

### Google OAuth client retirement (executed 2026-10-07)

The old gworkspace OAuth client for tenant `base`
(`1046539951552-m2ib…apps.googleusercontent.com`, secret sha8 `dcbe8619`) is
retired. Tenant `base` now uses `382016492812-li56…apps.googleusercontent.com`
(secret sha8 `8b6327ae`, `state_signing_key` preserved), live in Vault
`t6-apps/mcp/config` → `gworkspace_tenants_json`.

Proven before the switch with `deploy/scripts/probe_google_redirect_uris.py`
(uses a guaranteed-bad control URI; Google answers HTTP 200 to both accepted
and rejected `redirect_uri`s, so only the **body/redirect target**
discriminates): the callback `https://mcp.baisoln.com/gworkspace/oauth/callback`
is **registered on the new client**.

The switch is executed by
`deploy/scripts/switch-tenant-client-3b-write.sh` (fetch → transform → full
`kv put @file`; never `kv put` with a partial map — this Vault build lacks
`-stdin` on `kv patch`). Vault keeps the previous version, so rollback is
`vault kv put …` from version N-1 or the Vault UI.

Consequence measured after the switch: Google refresh tokens are bound to the
issuing `client_id`; all three pre-existing accounts
(`salil-bionicaisolutions`, `salil-personal-gmail`, `salil-bionicaisol`) now
fail refresh with `unauthorized_client` and need one fresh consent each. New
consents should be **drive-scoped** (`scopes: ["drive"]`) to avoid the
restricted-scope block above. Get a consent URL with
`deploy/scripts/mint-gws-consent-url.mjs <account>` (mints the canonical URL
directly from the upstream MCP endpoint). Until the redaction fix is deployed
the board's gateway test-call path still returns `auth_url:
"***REDACTED***"` (the shared redactor matched the `auth_url` field name; see
`doc/plans/2026-10-07-gws-consent-url-rewrite-bug.md`), so do **not** use
`gws-auth-url-bionicorg.sh` against an unfixed build. After the fix deploys,
`deploy/scripts/repro-testcall-authurl-rewrite.sh` proves the gateway path is
clean (`canonical: true`) and `deploy/scripts/decode-authurl-state.mjs`
decodes any `state` blob.

Post-switch blocker (resolved same day): the new GCP project had **no APIs
enabled**, so Drive calls returned Google 403 "Google Drive API has not been
used in project 382016492812". The owning project is **`bionic-core-503216`**
(project number `382016492812` = the `client_id` prefix; API enablement is
always enforced on the project that *issued* the OAuth client). Operator
enabled Drive/Gmail/Calendar/People there; E2E proof then passed green:
`ACCOUNTS="bionicorg" bash deploy/scripts/prove-drive-list-e2e.sh` →
`decision: allowed`, real children of the AI Team root, ground-truth
`tool_call_events … httpStatus = 200`. Use
`deploy/scripts/run-gws-drive-list-probe.sh` to probe upstream directly
(`gw_list_files` args are only `tenant_id`/`account`/`query`/`max_results`).

### Operations notes (2026-10-25, after the upstream sync)

- **GitHub Actions is disabled on this fork** (repository setting). The
  upstream sync brought upstream's workflows, which need upstream's runners
  and secrets and failed on every push. Re-enable only after the workflows are
  adapted for this repo: `gh api -X PUT repos/salilkadam/paperclip/actions/permissions -F enabled=true`.
- **Budget policies block unpriced usage by default.** Migration 0312 added
  `budget_policies.unpriced_usage_policy` with default `block`. The
  self-hosted gateway models are unpriced, so any budget policy created for a
  company whose agents use them **must** set `unpriced_usage_policy=allow`, or
  those agents stop.
- **Build images on the gpu node, not in the devcontainer:** a sandbox
  checkout of clean `main` on `ssh gpu`, then `deploy/scripts/build-and-push.sh`
  there. About 10 minutes, against 30+ minutes unfinished in the devcontainer.
- **New hires stay on the legacy runner:** `/paperclip/adapter-settings.json`
  (on the PVC) disables `paperclip_runner`, so the fork's central model access
  (`PAPERCLIP_OPENCODE_PROVIDERS`) applies to new opencode agents.

### Ops access to Vault (since 2026-10-24: no static token)

History: `t6-apps/bionic-org/config` used to hold a `vault_token`. ESO mirrored it
into `bionic-org-secrets`, and the app pod mounted it as `VAULT_TOKEN`. No app code
read it, but every local agent inherited it. Agents run as the server's uid and
can read `/proc/<server-pid>/environ`, so the token was effectively agent-readable.

**Correction (2026-10-24):** earlier versions of this README said the stored token
was scoped down to the `bionic-org-app` policy on 2026-10-07 and that no root token
was stored anywhere. That was false. The scoped `token-bionic-org-app` was minted
but never stored, and the config still held a **root** token. See the incident
record below.

Now **no deploy script or pod uses a stored Vault token**. The operator admin token
in `/workspace/.env` (the five project `.env` symlinks point to it) is an **orphan**
token named `token-workspace-admin-2026-10-24`, with the `admin` policy (everything
except seal/rekey/rotate/raw) and a 768h period. **Renew it every 28 days or sooner**
(`vault token renew`). 768h is exactly 32 days, the expiry line itself; a missed
renewal is how `t6-apps/vault/admin_token` died.

#### Incident 2026-10-24: revoking the stored token cascaded

- **What happened.** Cut-over step 5 revoked the token from `bionic-org/config`,
  trusting this README's claim that it was scoped. A lookup printed
  `policies=["root"]`, but the step continued. The `/workspace/.env` admin token was
  that root token's **child**, so it was revoked in the cascade.
- **Recovery.** Root was regenerated with `vault-regenerate-root.sh`.
  - The script's first run lost the generated token. The container is non-root,
    so the write to `/root` failed; the inner script kept going and deleted the
    encoded token. The deeper cause was that the OTP and the encoded token were
    never both kept until the token was safely out. The script now persists both
    (mode 600) until decoding succeeds, removes key shares on every exit path,
    copies the token out and deletes the pod copy in the same run, and points a
    stale attempt at `generate-root -cancel` instead of deleting the Vault pod.
    It was tested against Vault 1.21.2 with 3 shares and a threshold of 2.
  - A new orphan admin token was minted and written to `/workspace/.env`.
  - The break-glass root token was revoked.
- **Not affected:** ESO (JWT and Kubernetes auth), auto-unseal, bionic-platform
  (Kubernetes auth), production Paperclip.
- **Unchecked:** `seed-vault.sh` also seeds a `vault_token` into the socialx
  (trypost) config. That runtime pod was not checked.
- **At risk:** OpenMontage loads keys from Vault with a static `VAULT_TOKEN` at
  startup, and a failure there is only a warning. No live token matches it, so its
  next restart will log a Vault 403. Move it to Kubernetes auth.
- **Pending (run with the new admin token, applying the rule below):**
  1. Find each token by metadata. Vault has no lookup by name.
     ```bash
     for a in $(vault list -format=json auth/token/accessors | jq -r '.[]'); do
       vault token lookup -format=json -accessor "$a" 2>/dev/null |
         jq -r --arg a "$a" '.data | "\($a) \(.display_name) orphan=\(.orphan) policies=\(.policies|join(","))"'
     done
     ```
  2. Revoke only an exact match. Revoking by accessor **always cascades** to the
     token's children: Vault has no orphan-revoke by accessor (that needs the token
     value, which nobody holds). First confirm your own token is an orphan
     (`vault token lookup -format=json | jq .data.orphan` must print `true`), so
     the cascade cannot reach it. Expect `token-bionic-org-app` with
     `policies=bionic-org-app,default`, and `root` with `policies=root`. Then
     `vault token revoke -accessor <accessor>`.
  3. `vault policy delete bionic-org-app`. A source grep found nothing bound to it;
     the ops scripts use `bionic-org-ops`.
- **Rule:** before revoking any Vault token, look up its policies and check whether
  anything you need is its child; revoke-by-accessor always cascades. Abort on any
  mismatch with what the docs claim. Mint admin tokens with `-orphan`.

- `deploy/scripts/lib/vault-ops.sh` mints a 10-minute JWT (audience `vault`)
  for the identity-only ServiceAccount `vault/bionic-org-ops` with
  `kubectl create token`. It exchanges the JWT at Vault Kubernetes auth role
  `bionic-org-ops` (TTL 15m, max 1h) and revokes the token when the script
  exits. The bootstrap credential is the operator's kubeconfig.
  - The SA lives in the `vault` namespace on purpose. In `bionicorg`,
    `sre-harness-sa` may create ServiceAccount tokens and pods, so it could mint
    the identity. In `vault` it cannot. Do not move the SA back.
  - Snippets run under `set -e`, so a denied write fails the script instead of
    being followed by "success".
- Policy `bionic-org-ops` (source of truth: `setup-vault-ops-role.sh`, print it
  with `--print-policy`):
  - read `bionic-org/sandbox` and `ghost/config`
  - read, update and patch `mcp/config`
  - **not** `bionic-org/config`, which holds the secrets master key
- Local gate: `deploy/scripts/test-vault-ops-local.sh` runs the helper, the
  policy and the probe against a throwaway Vault 1.21.2. It includes planted
  defects (an over-broad policy, a denied write) that must be caught.
- Users: `probe-bionic-vault-token.sh` (proves allowed **and** denied
  capabilities; exit 1 on any mismatch), `switch-tenant-client-*`,
  `setup-ghost-connections.sh` (copy mode only),
  `setup-ghost-plugin.sh`, `test-ghost-connections-local.sh`.
- Admin-level scripts (`setup-vault-ops-role.sh`, `setup-vault-jwt.sh`,
  `setup-vault-secrets.sh`) take an operator admin token from `VAULT_TOKEN_FILE`
  (0600), a prompt, or the operator's own `vault login`. They never read
  `/workspace/.env`.
- **One-time cut-over from the static token** (2026-10-24), in this order:
  1. Upgrade the chart, keeping the same image and values. The pod spec
     changes (`VAULT_TOKEN` and two ConfigMap keys are removed), so this
     restarts the app pod once.

     ```bash
     helm -n bionicorg get values bionic-org -o yaml > /tmp/bionic-org-values.before.yaml   # capture BEFORE
     TAG=$(kubectl -n bionicorg get deploy bionic-org -o jsonpath='{.spec.template.spec.containers[0].image}' | sed 's/.*://')
     [[ -n "$TAG" ]] || { echo "could not read the running image tag" >&2; exit 1; }
     helm upgrade bionic-org deploy/helm/bionic-org -n bionicorg --reset-then-reuse-values --set image.tag="$TAG"
     helm -n bionicorg get values bionic-org -o yaml | diff /tmp/bionic-org-values.before.yaml -   # expect no diff
     ```

     Do not use plain `--reuse-values` or a bare upgrade. The first breaks
     rendering on new chart keys; the second silently reverts `image.tag`,
     `domain` and the env override to the chart defaults.
  2. `VAULT_TOKEN_FILE=<0600 admin token file> deploy/scripts/setup-vault-ops-role.sh`
  3. `deploy/scripts/probe-bionic-vault-token.sh` must exit 0. This is the
     first real run of the Kubernetes login. The local gate stubs it out.
  4. **With the admin token** (the ops identity is denied `bionic-org/config` by
     design): `vault kv patch -remove-data=vault_token secret/t6-apps/bionic-org/config`.
     Never use a `kv put` without the key: it drops every other key it does not
     list. Then
     `kubectl -n bionicorg annotate externalsecret bionic-org-secrets force-sync=$(date +%s) --overwrite`.
     Confirm `bionic-org-secrets` has no `vault_token`. **Only after step 1:**
     the old Deployment spec requires that key.
  5. **Done 2026-10-24, and the cause of the incident above.** Rule for any rerun:
     look up the token first (`vault token lookup -format=json -accessor <a>`),
     abort unless `policies` is exactly what you expect, and remember that
     revoking by accessor cascades to every child token.
  6. `kubectl -n vault exec vault-0 -- rm -f /tmp/va.txt /tmp/.va /tmp/vt.txt`
     (leftovers of the old scripts).

  Rollback caveat: after step 4, `kubectl rollout undo` to a pre-cut-over
  ReplicaSet fails with `CreateContainerConfigError`, because those specs still
  reference `vault_token`. Roll forward instead.
- `secret/t6-apps/vault/admin_token` is **not** used. As of 2026-10-24 that token
  had expired. The path is also readable by the instance-wide `eso-reader` role,
  so a live admin token stored there could be pulled by any namespace that can
  create an ExternalSecret.
- Break-glass when no admin token works: `bash deploy/scripts/vault-regenerate-root.sh`
  (regenerates root from the shares in `vault/vault-unseal-keys`; pitfalls are in
  the script header). Durable mitigation for share leakage is `vault operator rotate`.

### Layout (one folder per org role = the owner)

| Folder | ID | Owner role |
|---|---|---|
| CEO | `1XGRgQDdZZOeDwVU9omlg6bNE5eEaZFeC` | Chief Executive Officer |
| COO | `1-UGS4ohfHND3mi1LBIX4eJUln6mxw2ey` | Chief Operating Officer |
| CMO | `10Ncj5HLJW0NdX0asahftmL1yPmO0W0P3` | Chief Marketing Officer |
| CIO | `1AZI8sLSO5hjx9B9D2HEfEfYysRg4kdCo` | Head of Development |
| CLO | `1APCrCwB98knSn7GYjUXpURlhuVRISmZb` | Chief Legal Officer |
| Project Manager | `1RPveSfN6e8zCmnJwNBk5o3G9JVooAimM` | Project Manager |
| Sr. Engineer | `16QRpoyGqlaVFTosGBRfoiBg0dkMzY0Y5` | Senior Engineer (error warden, IT) |
| _shared | `1X3mLZ0IP1pJDJtMm5WZwoAzBb_qoh5dz` | cross-role documents |

Each folder contains an `OWNER.md` naming the accountable role and its
Paperclip agent ids; `README.md` at the root restates the convention.

### Bionic layout (Bionic Google account's Drive, created 2026-12-02)

| Folder | ID |
|---|---|
| AI Team (root) | `1vBnrjeB9EMhKY3UJUz2jP8ImqxeB5fbG` |
| CEO | `1Jx02RsH9AtFdyUNwcXKoOuoeW3t47hyx` |
| CMO | `1bEufMzu17Y0UlD7mNrhbj7qwea0lhOwA` |
| CIO | `1VXRL4j2FXLiVOZSit9fu_rUn8M4jipKw` |
| COO | `1Fj3XUiISm1FgXgVXV3yuNd4evdyEGCmX` |
| CLO | `1s_2r0xbsVDsuWzklZ_OVYXl5pzMkUAlM` |
| WebEngineer | `12LuxWo8BEqszJWUsIn78-tMZAePtIl4Z` |
| Content Marketer | `1Rd5vPOFlrb9rTyZyc2FXT45bIDdeMEMT` |
| Legal Counsel | `1mC1dybOLrnkGipAPZhnIrFxcu0q_XzHy` |
| _shared | `1X9zUrghDbJ419I2JG9vLmhWuyqdMaCwM` |

Agents without a role folder save to their company's `_shared` with the role as a file-name prefix.

### Rules for agents

- Save with Connect Hub `hub_execute` `google-drive.drive_create_file_from_text`, always with your
  role folder as `parent_folder_id` — never at the AI Team root or outside it.
- Drive-side `owner` is always the single linked OAuth account; role
  ownership is expressed by folder placement + `OWNER.md`, not Drive ACLs.
  (Strict per-role Drive ownership would need per-role Google accounts or
  a Shared Drive — not set up.)
- List a folder with `hub_read` `google-drive.drive_list_files` `{folder_id}`.

### Reseed after disaster

```sh
# Idempotent: skips anything that already exists.
kubectl -n bionicorg exec -i deploy/bionic-org -c bionic -- \
  node - < deploy/scripts/gdrive-seed-ai-team.mjs
```

Requires server image `mcp-servers-gworkspace:oauth-prm-3` or newer
(`gw_create_folder`; merged upstream in
`Bionic-AI-Solutions/multitenant-mcp-servers` main, PR #17) and the
`mcp_api_key` env on the app pod (from `bionic-org-api-keys`). To rebuild
that image quickly see `deploy/mcp/gworkspace-image/oauth-prm-3.Dockerfile`.

## Troubleshooting

### Pod stuck in ContainerCreating

```bash
kubectl -n bionicorg describe pod -l app=bionic-org
# Check for image pull issues (need dockerhub-pull-secret)
```

### ExternalSecret not syncing

```bash
kubectl -n bionicorg describe externalsecret bionic-org-secrets
kubectl -n bionicorg get externalsecret -o wide   # READY column + STATUS
# Check Vault path exists: vault kv get t6-apps/bionic-org/config
```

> **ESO fails SILENTLY.** A failed sync leaves `Ready=False` with
> `reason=SecretSyncedError` but the target K8s Secret keeps serving **stale
> data** (deletionPolicy Retain), and app pods never see Vault changes — no pod
> log shows anything. After any Vault write, always confirm the ES flips to
> `Synced`/`Ready=True`; force an immediate re-sync with:
> `kubectl -n bionicorg annotate externalsecret <name> force-sync="$(date +%s)" --overwrite`
> (restarting the ESO controller does NOT force re-sync).

Known causes:

- **`vault.kvMount` must be the KV v2 *mount name*** (`secret` on this
  cluster), not a folder. ESO builds `<kvMount>/data/<key>`; a folder path
  here 403s every sync. (`--reuse-values` also hides NEW chart value keys —
  pass new keys via `--set` on the upgrade that first introduces them.)
- **Missing Vault policy.** The JWT role `eso-reader` must have
  `token_policies=["eso-bionic-org-policy"]` AND that policy must exist
  (re-create both with `deploy/scripts/setup-vault-jwt.sh`; login 403s while
  the policy is missing, 401s while the role/JWT config is broken — a useful
  distinction). The shared store's policy must list every tenant's KV path.
- **Shared-store path prefix (cross-tenant blast radius, 2026-10-06).** The
  instance ClusterSecretStore `vault-backend` is shared by every tenant
  namespace, and its tenant ExternalSecrets write **bare** keys
  (`t6-apps/<x>/config`, `shared/*`, `t5-gateway/...`). Two ways to break all
  of them at once:
  1. Setting the store's `vault.path` (chart `vault.kvMount`) to a *folder*
     like `t6-apps/bionic-org/config` instead of the KV mount name `secret` —
     ESO then prefixes every tenant's key and every foreign sync 403s.
  2. Writing the shared JWT role `eso-reader` with `token_policies` that
     **replace** (rather than merge) the existing list, dropping the broad
     read policy other tenants rely on. `setup-vault-jwt.sh` now merges
     additively and always attaches the broad `eso-reader` policy
     (`secret/data/*` read + `secret/metadata/*` read/list) alongside the org
     policy.
  After **any** Vault role/policy/store change: `kubectl rollout restart
  deploy/external-secrets -n external-secrets` (the controller caches store
  login tokens for up to 1h) and then confirm `kubectl get externalsecret -A`
  shows every row READY=True — foreign tenants' ES failures are invisible from
  the bionicorg namespace.

### Claude agents fail with "Credit balance is too low"

```bash
# The pod must NOT have uppercase ANTHROPIC_API_KEY:
kubectl -n bionicorg exec deploy/bionic-org -c bionic -- \
  sh -c '[ -n "$ANTHROPIC_API_KEY" ] && echo POISONED || echo clean'
```

If POISONED, something set `vault.anthropicApiKeyAlias=true` (see the provider
keys section above) — unset it and `kubectl -n bionicorg rollout restart
deploy/bionic-org`. If clean but runs still fail, the subscription token itself
(`shared/api-keys` key `claude_subscription_token`) is expired/revoked: refresh
it in Vault, force-sync, rollout-restart the pod (pod env freezes at container
start), and for Board-managed agents rotate the matching owner user-secret via
the Board UI or the claude-oauth-token API.

### TLS not provisioning

```bash
kubectl -n bionicorg describe certificate bionic-org-tls
# Verify letsencrypt-prod ClusterIssuer is ready
kubectl get clusterissuer letsencrypt-prod
```

### Ingress not routing

```bash
kubectl -n bionicorg describe ingress bionic-org
# Check Kong pods are running
kubectl get pods -n kong
```

### Database connection failure

```bash
# Test connectivity from the pod
kubectl -n bionicorg exec -it deployment/bionic-org -- bash
psql "postgresql://bionicOrg:<password>@pg-ceph-rw.pg.svc.cluster.local:5432/bionicOrg"
```

## Customization

### Override values from CLI

```bash
helm upgrade --install bionic-org ./deploy/helm/bionic-org \
  --namespace bionicorg \
  --set image.tag=abc1234 \
  --set domain=custom.bailsoln.com \
  --set "env.PAPERCLIP_STORAGE_PROVIDER=s3"
```

### Using MinIO/S3 instead of local disk

Set in Helm values or via env override:

```yaml
env:
  PAPERCLIP_STORAGE_PROVIDER: s3
```

Then ensure Vault has:
- `storage_s3_bucket`
- `storage_s3_endpoint`
- `storage_s3_region` (optional)

## Architecture

```
                    ┌─────────────┐
                    │   DNS       │
                    │ org.bailsoln│
                    │    .com     │
                    └──────┬──────┘
                           │
                    ┌──────▼──────┐
                    │     Kong    │
                    │  Ingress    │
                    │  (K3s LB)   │
                    └──────┬──────┘
                           │
              ┌────────────▼────────────┐
              │     bionicOrg Namespace  │
              │                         │
              │  ┌─────────────────┐    │
              │  │  Deployment     │    │
              │  │  (Port 3100)    │    │
              │  └────────┬────────┘    │
              │           │              │
              │  ┌────────▼────────┐    │
              │  │   Service       │    │
              │  │   (Port 80)     │    │
              │  └─────────────────┘    │
              └────────────┬────────────┘
                           │
              ┌────────────▼────────────┐
              │    CNPG (pg-ceph)       │
              │    PostgreSQL 5432       │
              └─────────────────────────┘
                           │
              ┌────────────▼────────────┐
              │    Vault (ESO)          │
              │    t6-apps/bionic-org/  │
              └─────────────────────────┘
```

## Cluster MCP servers (Loc-*)

`deploy/mcp/bionic-org-mcp-servers.json` is the discovered catalog of every
MCP-shaped workload in the cluster (internal DNS, Streamable HTTP where
supported). `deploy/scripts/register-cluster-mcp-servers.sh` registers the
`status: ready` entries into a Paperclip company as `Loc-*` tool connections
(auth kind `none` — internal cluster traffic bypasses the mcp-ingress API-key
wall; `PAPERCLIP_DEPLOYMENT_EXPOSURE=private` lets the endpoint guard accept
private URLs) and runs health-check + catalog refresh for each. Re-run it
any time after recreating the org from scratch.

Cluster prerequisites applied for these connections (see
`cluster_prerequisites` in the catalog JSON): the comfy host allowlist, the
mail-bridge service client-IP session affinity, and the private exposure flag.

Entries that are `oauth_gated` (Letta, Google Workspace: Keycloak realm
`mcp` bearer required), `sse_only` (search MCP: Paperclip speaks Streamable
HTTP), `unavailable` (qdrant, scaled to zero), `not_mcp` (docs swagger-ui),
or `unreachable` (archon) are documented but intentionally not registered.

## Per-agent OpenCode data isolation

All agents execute `opencode run` as the same OS user in the app pod, so they
would otherwise share one SQLite database
(`/paperclip/.local/share/opencode/opencode.db`). opencode 1.18.x kills the
whole run on `SQLITE_BUSY` (upstream anomalyco/opencode#33320, #47566, #48416),
which surfaced as `Error: Unexpected error / database is locked` and
`Failed to execute statement` whenever two agents started together.

`scripts/apply-agent-opencode-data-isolation.sh` gives every agent its own
`XDG_DATA_HOME`/`XDG_STATE_HOME` under the `/paperclip` PVC
(`/paperclip/agents/<agentId>/opencode/…`), seeded with a copy of the shared DB
so session resume keeps working. The bindings live in
`agents.adapter_config.env` (plain values), so they survive pod restarts; run
the script again after adding agents.

## Sr. Engineer (IT department watchdog agent)

A 6th agent, **Sr. Engineer** (`6c3d9ec8-604d-4621-98b3-761931c72225`), reports
to the CIO, carries `metadata.department = "IT"`, and patrols Paperclip failures
on a 5-minute heartbeat: failed/timed-out runs, the recovery backlog, and its
own assigned issues. It retries transient failures, applies the known-failure
catalogue fixes, and goes back to sleep when there is nothing actionable. Its
brain is the Claude subscription (`claude_local` adapter).

- Runbook (instructions bundle entry file): `deploy/agents/sr-engineer-AGENTS.md`
- Idempotent creation: `deploy/scripts/create-sr-engineer-agent.sh`
  (requires `PAPERCLIP_BOARD_TOKEN`; runs inside the app pod)

Claude auth note: `claude_local` has **no device login** and the setup-token
session flow needs a managed sandbox environment. This deployment uses the
Vault path instead — the subscription token lives in Vault at
`shared/api-keys` key `claude_subscription_token`, synced by ESO into the
`bionic-org-api-keys` secret and injected into the pod as both
`claude_subscription_token` and `CLAUDE_CODE_OAUTH_TOKEN`. One-time bootstrap
(rotate the Vault value to rotate the credential, then re-run step 1):

1. `POST /api/companies/<cid>/claude-oauth-token {"token":"sk-ant-oat01-..."}`
   (read the token from the pod env — never paste it into tickets/logs).
2. `PATCH /api/agents/<id> {"applyStoredClaudeLogin":true}`
3. `PATCH /api/agents/<id> {"runtimeConfig":{"heartbeat":{"enabled":true,"intervalSec":300,"maxConcurrentRuns":1}}}`

Done 2026-10-06: bound (`secretId 37564ea7`), first on-demand run succeeded
(claude-opus-5, exit 0), heartbeat enabled — 5-minute timer patrols active.

The heartbeat ships **disabled** at creation so the agent never loops
`setup_failed` before its Claude login exists. Memory: with 6 agents at
`maxConcurrentRuns:1` the pod stays under the 6Gi limit; re-check
`kubectl top pod` after the first week of patrol activity.

See `doc/plans/2026-10-07-gws-consent-url-rewrite-bug.md` for the
test-calls `auth_url` bug found during this work (root cause: field-name
redaction of the consent URL, not a state rewrite) and the
`mint-gws-consent-url.mjs` workaround.
