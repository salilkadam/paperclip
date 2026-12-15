# Configure Stalwart to Use SimpleRelay for Outbound SMTP

## Overview

The cluster already has **SimpleRelay** running in the `simplerelay` namespace, which provides:
- SMTP relay on port 2525
- LoadBalancer service at `192.168.0.221:2525` (external) or `simplerelay.simplerelay.svc.cluster.local:2525` (internal)
- Google Workspace integration for domains: bionicaisolutions.com, baisoln.com, srenix.ai, gharkaam.in, reliora.ai

## Current Architecture

**Outbound mail** currently goes through AWS SES (configured in plugin).  
**Inbound mail** now goes through in-cluster Stalwart IMAP.

**Recommended:** Configure Stalwart to use SimpleRelay for outbound SMTP instead of AWS SES.

## Why Use SimpleRelay?

1. **Already in cluster** - No external dependencies
2. **Unified mail flow** - All mail (in/out) through cluster infrastructure
3. **Google Workspace integration** - Already configured for relevant domains
4. **Simpler operations** - One mail system to manage

## Configuration Steps

### Option 1: Via JMAP API (Recommended)

1. **Access Stalwart JMAP API:**
   ```bash
   kubectl -n bionicorg exec <app-pod> -- node -e '
   const http = require("http");
   const auth = "Basic " + Buffer.from("admin:<password>").toString("base64");
   // ... JMAP call to configure SMTP relay
   '
   ```

2. **Configure SMTP relay:**
   ```json
   {
     "using": ["urn:ietf:params:jmap:core", "urn:stalwart:jmap"],
     "methodCalls": [
       ["x:SystemSettings/set", {
         "accountId": "d333333",
         "update": {
           "smtp": {
             "@type": "Smtp",
             "relayHost": "simplerelay.simplerelay.svc.cluster.local",
             "relayPort": 2525,
             "relaySecurity": "none"
           }
         }
       }, "c1"]
     ]
   }
   ```

### Option 2: Via WebUI

1. **Access Stalwart WebUI:**
   ```bash
   kubectl -n mail port-forward svc/stalwart 8080:8080
   # Open http://localhost:8080/admin
   ```

2. **Navigate to:** Settings → SMTP → Relay Configuration

3. **Configure:**
   - **Relay Host:** `simplerelay.simplerelay.svc.cluster.local`
   - **Relay Port:** `2525`
   - **Security:** `None` (internal cluster communication)

### Option 3: Via Environment Variable (if supported)

Add to Stalwart deployment:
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

After configuring the relay, test outbound mail:

```bash
# Test SMTP connection from Stalwart pod
kubectl -n mail exec deployment/stalwart -- \
  telnet simplerelay.simplerelay.svc.cluster.local 2525

# Send test email through Stalwart
# (use one of the provisioned mailboxes)
```

## Fallback: Keep AWS SES

If SimpleRelay configuration doesn't work or you prefer AWS SES:

1. **Current setup is fine** - AWS SES is working
2. **No changes needed** - Plugin already configured for SES
3. **Stalwart only handles IMAP** - Inbound mail only

## Architecture Comparison

### Current (AWS SES for outbound)
```
Agent → Plugin → AWS SES → Recipient
                ↑
            (outbound)
                
Recipient → Stalwart IMAP → Plugin → Agent
            ↑
        (inbound)
```

### Recommended (SimpleRelay for both)
```
Agent → Plugin → Stalwart → SimpleRelay → Recipient
                ↑              ↑
            (outbound)    (Google Workspace)
                
Recipient → Stalwart IMAP → Plugin → Agent
            ↑
        (inbound)
```

## Next Steps

1. **Test SimpleRelay configuration** in staging environment
2. **Monitor mail flow** after switching to SimpleRelay
3. **Update documentation** once configuration is complete
4. **Remove AWS SES dependency** if SimpleRelay works reliably

## Related

- SimpleRelay: `kubectl -n simplerelay get deployments`
- Stalwart: `kubectl -n mail get deployments`
- Plugin config: `plugin_config` table in bionicorg database
