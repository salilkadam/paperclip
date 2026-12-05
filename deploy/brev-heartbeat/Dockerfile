# brev-heartbeat — the Brev session keep-alive and paperclip-linux reachability probe, run as a
# Kubernetes CronJob with its OWN copy of the Brev session (see deploy/manifests/brev-heartbeat).
#
# Why a separate job: until 2026-12-05 this loop ran inside the shared devcontainer and refreshed
# the same ~/.brev/credentials.json that long-running `brev` callers there (srenix's start-run)
# were using. Four times a concurrent refresh left that file at 0 bytes mid-run and logged the
# whole container out. A pod with its own ~/.brev cannot race a file it does not share.
FROM debian:12.8-slim

# The brev CLI the heartbeat's behaviour was verified on (deploy/scripts/brev-heartbeat.sh header:
# v0.6.335). sha256 agrees with the release's own brev-cli_0.6.335_checksums.txt (checked 2026-12-05).
ARG BREV_VERSION=0.6.335
ARG BREV_SHA256=89d778e6f1e5e52495f3e0f10393f1666a1b16d180001b13faec6f906955e6f8
# `brev refresh` downloads cloudflared 2024.10.0 into ~/.brev when it is missing, unverified. HOME is fresh
# in every pod, so without this it would fetch 37 MB from GitHub every 10 minutes into a pod holding a Brev
# session (safety review r2 N1). Baked once, sha256 equal to the one in Cloudflare's 2024.10.0 release notes.
ARG CLOUDFLARED_VERSION=2024.10.0
ARG CLOUDFLARED_SHA256=d71cb2f1765ec158a9342e742033813d7c5f872ed572b30e2a0d27fb5e457d4c

RUN apt-get update \
 && apt-get install -y --no-install-recommends bash ca-certificates curl jq openssh-client \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL -o /tmp/brev.tgz "https://github.com/brevdev/brev-cli/releases/download/v${BREV_VERSION}/brev-cli_${BREV_VERSION}_linux_amd64.tar.gz" \
 && echo "${BREV_SHA256}  /tmp/brev.tgz" | sha256sum -c - \
 && tar -xzf /tmp/brev.tgz -C /usr/local/bin brev \
 && rm /tmp/brev.tgz \
 && useradd --uid 1000 --create-home --shell /bin/bash hb \
 && mkdir -p /home/hb/.brev \
 && curl -fsSL -o /home/hb/.brev/cloudflared "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-amd64" \
 && echo "${CLOUDFLARED_SHA256}  /home/hb/.brev/cloudflared" | sha256sum -c - \
 && chmod 0755 /home/hb/.brev/cloudflared \
 && chown -R 1000:1000 /home/hb/.brev && chmod 0700 /home/hb/.brev

COPY deploy/scripts/brev-heartbeat.sh /usr/local/bin/brev-heartbeat.sh
COPY deploy/brev-heartbeat/entrypoint.sh /usr/local/bin/brev-heartbeat-entrypoint.sh
RUN chmod 0755 /usr/local/bin/brev-heartbeat.sh /usr/local/bin/brev-heartbeat-entrypoint.sh

USER 1000:1000
ENV HOME=/home/hb BREV_BIN=/usr/local/bin/brev
ENTRYPOINT ["/usr/local/bin/brev-heartbeat-entrypoint.sh"]
