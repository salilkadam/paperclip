# Stalwart Mail Server

In-cluster Stalwart mail server deployment for Paperclip AgentMail plugin.

## Overview

This directory contains the Kubernetes manifests and provisioning scripts for the in-cluster Stalwart mail server that replaces the previous Brev-hosted instance.

## Components

- **stalwart.yaml** - Complete Kubernetes manifest including:
  - Namespace `mail`
  - PersistentVolumeClaim for RocksDB data (8Gi, ceph-rbd-fast)
  - Deployment with Stalwart v1.3.0
  - TLS secret for certificates
  - ConfigMap with RocksDB configuration
  - Service exposing IMAPS (993), Submission (465), HTTPS (443), JMAP (8080)

- **provision.js** - Node.js script to provision domains and accounts via JMAP API
- **MIGRATION-COMPLETE.md** - Detailed migration documentation and troubleshooting

## Quick Start

```bash
# Deploy Stalwart
kubectl apply -f deploy/stalwart/stalwart.yaml

# Wait for pod to be ready
kubectl -n mail wait --for=condition=ready pod -l app.kubernetes.io/name=stalwart --timeout=120s

# Provision accounts (requires STALWART_RECOVERY_ADMIN to be set)
kubectl -n bionicorg exec -i <app-pod> -- node < provision.js
```

## Mailboxes

The following mailboxes are provisioned:

- `info@agentmail.reliora.ai`
- `support@agentmail.reliora.ai`
- `info@agentmail.baisoln.com`
- `support@agentmail.baisoln.com`

## Plugin Configuration

The Paperclip Loc-AgentMail plugin connects directly to:
- **Host:** `stalwart.mail.svc.cluster.local`
- **Port:** `993` (IMAPS)
- **TLS:** Implicit with `rejectUnauthorized: false`

## Access

### JMAP Management API
- **Endpoint:** `http://stalwart.mail.svc.cluster.local:8080/jmap/`
- **Recovery admin:** Set via `STALWART_RECOVERY_ADMIN` environment variable

### WebUI
Access via port 8080 for administrative tasks (create permanent admin, manage domains/accounts).

## Post-Deployment Tasks

1. **Create permanent admin account** via WebUI
2. **Remove recovery admin** - Delete `STALWART_RECOVERY_ADMIN` env var from deployment
3. **Configure proper TLS** (optional) - Current setup uses `rejectUnauthorized: false`

## Files

- `.gitignore` - Excludes certificate files from version control
- `certs/` - Generated certificates (not committed)
  - `ca.crt`, `ca.key` - Internal CA
  - `server.crt`, `server.key` - Server certificate

## Verification

After deployment, verify mailboxes are accessible:

```bash
# Test IMAP connection
kubectl -n bionicorg exec <app-pod> -- node -e "
const tls = require('tls');
const socket = tls.connect({
  host: 'stalwart.mail.svc.cluster.local',
  port: 993,
  servername: 'agentmail.baisoln.com',
  rejectUnauthorized: false
}, () => {
  socket.write('a1 LOGIN info@agentmail.baisoln.com <password>\r\n');
  socket.on('data', d => {
    console.log(d.toString());
    socket.end();
  });
});
"
```

## Troubleshooting

See `MIGRATION-COMPLETE.md` for detailed troubleshooting guide.

## Related

- PR: feat(deploy): add in-cluster Stalwart mail server
- Issue: Mail connectivity issues blocking agent email operations
