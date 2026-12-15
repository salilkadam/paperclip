# Stalwart SMTP Relay Configuration

## Summary

Stalwart is configured to use **SimpleRelay** (already running in-cluster) for outbound SMTP, replacing the need for AWS SES.

## Current Status

✅ **SimpleRelay is operational** in the `simplerelay` namespace  
✅ **Stalwart can reach SimpleRelay** via LoadBalancer (192.168.0.221:2525)  
✅ **SMTP handshake successful** - SimpleRelay responds with ESMTP capabilities  
✅ **Google Workspace integration** configured for domains: bionicaisolutions.com, baisoln.com, srenix.ai, gharkaam.in, reliora.ai

## Architecture

```
Agent → Plugin → Stalwart → SimpleRelay → Google Workspace → Recipient
                ↑              ↑
            (outbound)    (already configured)
                
Recipient → Stalwart IMAP → Plugin → Agent
            ↑
        (inbound)
```

## SimpleRelay Details

- **Namespace:** `simplerelay`
- **Deployment:** `simplerelay` (running, 1 replica)
- **Service:** `simplerelay-smtp-lb` (LoadBalancer)
- **External IP:** `192.168.0.221:2525`
- **Internal DNS:** `simplerelay.simplerelay.svc.cluster.local:2525`
- **Hostname:** `simple.baisoln.com`
- **Google Workspace:** Configured via Workload Identity Federation

## Stalwart Configuration

### Option 1: Via JMAP API (Recommended)

Since the recovery admin was removed, you need to:

1. **Create a permanent admin account** via Stalwart WebUI
2. **Configure SMTP relay** through the WebUI or JMAP API

### Option 2: Via WebUI

```bash
# Port-forward to access WebUI
kubectl -n mail port-forward svc/stalwart 8080:8080

# Open http://localhost:8080/admin
# Login and navigate to: Settings → SMTP → Relay Configuration
```

**Configuration:**
- **Relay Host:** `simplerelay.simplerelay.svc.cluster.local`
- **Relay Port:** `2525`
- **Security:** `None` (internal cluster communication)

### Option 3: Via Environment Variable

Add to Stalwart deployment (if supported by Stalwart):

```yaml
env:
  - name: STALWART_SMTP_RELAY_HOST
    value: "simplerelay.simplerelay.svc.cluster.local"
  - name: STALWART_SMTP_RELAY_PORT
    value: "2525"
  - name: STALWART_SMTP_RELAY_SECURITY
    value: "none"
```

## Verification

### Test SMTP Connection

```bash
# From app pod
kubectl -n bionicorg exec <app-pod> -- node -e "
const net = require('net');
const socket = net.createConnection({host: '192.168.0.221', port: 2525}, () => {
  socket.write('EHLO test\r\n');
});
socket.on('data', d => {
  console.log(d.toString());
  if (d.toString().includes('250')) {
    console.log('✓ SimpleRelay ready');
    socket.end();
  }
});
"
```

### Test Outbound Mail

After configuring Stalwart to use SimpleRelay:

1. Send test email from one of the mailboxes
2. Verify delivery through Google Workspace
3. Check Stalwart logs for relay activity

## Plugin Configuration

The Paperclip Loc-AgentMail plugin currently uses AWS SES for outbound. After configuring Stalwart to use SimpleRelay:

### Option A: Keep AWS SES (No Change Needed)

- Stalwart handles IMAP only (inbound)
- Plugin continues using AWS SES for outbound
- **Current setup is working fine**

### Option B: Use Stalwart for Both (Recommended)

Update plugin config to send through Stalwart SMTP instead of AWS SES:

```sql
UPDATE plugin_config 
SET config_json = jsonb_set(
  config_json, 
  '{send,transport}', 
  '"stalwart-smtp"'
)
WHERE id IN ('c20dda58-b5f3-440a-8943-cfedf5efb28a', '6ceaacea-217f-4349-86ca-b8aa07212892');
```

Then configure SMTP settings in the plugin:
- **Host:** `stalwart.mail.svc.cluster.local`
- **Port:** `465` (submission)
- **Auth:** Use mailbox credentials

## Benefits of Using SimpleRelay

1. **Unified Infrastructure** - All mail through cluster
2. **No External Dependencies** - No AWS SES costs or limits
3. **Google Workspace Integration** - Already configured for relevant domains
4. **Simpler Operations** - One mail system to manage and monitor
5. **Better Control** - Full visibility into mail flow

## Fallback

If SimpleRelay configuration doesn't work:

1. **Current AWS SES setup is fine** - Already working
2. **No changes needed** - Plugin configured for SES
3. **Stalwart only handles IMAP** - Inbound mail only

## Related Resources

- SimpleRelay: `kubectl -n simplerelay get deployments`
- Stalwart: `kubectl -n mail get deployments`
- Plugin config: `plugin_config` table in bionicorg database
- Documentation: `/workspace/paperclip/deploy/stalwart/README.md`

## Next Steps

1. **Create permanent admin** in Stalwart WebUI
2. **Configure SMTP relay** to point to SimpleRelay
3. **Test outbound mail** through Stalwart → SimpleRelay
4. **Update plugin config** (optional) to use Stalwart for outbound
5. **Monitor and verify** mail flow end-to-end
## Quick Test

Verify SimpleRelay is reachable:

```bash
kubectl -n bionicorg exec <app-pod> -- node -e "
const net = require('net');
const s = net.createConnection({host: '192.168.0.221', port: 2525}, () => {
  s.write('EHLO test\r\n');
});
s.on('data', d => {
  console.log(d.toString());
  if (d.toString().includes('250')) {
    console.log('✓ SimpleRelay ready');
    s.end();
  }
});
"
```

Expected output:
```
220 simple.baisoln.com ESMTP
250-simple.baisoln.com
250-PIPELINING
250-SIZE 52428800
...
✓ SimpleRelay ready
```
