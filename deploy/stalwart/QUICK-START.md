# Stalwart Mail Server Migration

## Quick Start

1. **Deploy Stalwart:**
   ```bash
   kubectl apply -f deploy/stalwart/stalwart.yaml
   kubectl -n mail wait --for=condition=ready pod -l app.kubernetes.io/name=stalwart --timeout=120s
   ```

2. **Verify deployment:**
   ```bash
   kubectl -n mail get pods,svc,pvc
   ```

3. **Test IMAP connection:**
   ```bash
   kubectl -n bionicorg exec <app-pod> -- node -e "
   const tls = require('tls');
   tls.connect({
     host: 'stalwart.mail.svc.cluster.local',
     port: 993,
     servername: 'agentmail.baisoln.com',
     rejectUnauthorized: false
   }, () => console.log('✓ IMAP connection successful'));
   "
   ```

4. **Create permanent admin** via WebUI (port 8080)

5. **Remove recovery admin** env var from deployment

See `README.md` for full documentation.
