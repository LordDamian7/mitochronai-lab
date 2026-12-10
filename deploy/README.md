# Putting the public demo online (Phase 2)

One small Linux server runs the app with its SQLite database; Caddy in front gives it HTTPS. The demo uses fictional data only and wipes itself every day. **Real patient data must never go on this server.**

Nothing here has been done yet. Each step that costs money or changes an account is John's to approve.

## What you need
- A server: Ubuntu 24.04, 2 GB memory, 1 CPU, 50 GB disk (e.g. DigitalOcean London, about $12/month, or $15.60 with weekly backups).
- One DNS record at the company that runs mitochronai.tech: `A  demo  <server IP>` (gives `demo.mitochronai.tech`).

## Steps on the server (as root)
0. Swap space, so building the app doesn't run out of memory on a 2 GB server:
   ```bash
   fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab
   ```
1. Install Node.js 24 and Caddy:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs
   apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
   apt-get update && apt-get install -y caddy
   ```
2. A user for the app, and the code:
   ```bash
   useradd --system --home /opt/mitochronai-lab --shell /usr/sbin/nologin mitochronai
   git clone https://github.com/LordDamian7/mitochronai-lab.git /opt/mitochronai-lab
   cd /opt/mitochronai-lab/web && npm ci && npx next build
   mkdir -p var .next/cache && chown -R mitochronai:mitochronai var .next/cache
   ```
3. Settings: `mkdir -p /etc/mitochronai && cp /opt/mitochronai-lab/deploy/demo.env.example /etc/mitochronai/demo.env`, then fill in `MCL_DEMO_HOST` and, if you want e-mail contact, `MCL_DEMO_CONTACT`. `chmod 640 /etc/mitochronai/demo.env && chgrp mitochronai /etc/mitochronai/demo.env`.
4. Services:
   ```bash
   cp /opt/mitochronai-lab/deploy/mitochronai*.service /opt/mitochronai-lab/deploy/mitochronai-reset.timer /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now mitochronai mitochronai-reset.timer
   ```
5. HTTPS: copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile` (change the address if it isn't `demo.mitochronai.tech`), `mkdir -p /var/log/caddy && chown caddy:caddy /var/log/caddy`, then `systemctl reload caddy`.
6. Firewall: allow only SSH, 80 and 443: `ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable`.

## Check before telling anyone
- `https://demo.mitochronai.tech/login` shows the yellow demo banner and "Demo Laboratory (fictional)".
- A report shows "DEMO · FICTIONAL · NOT A MEDICAL REPORT" and "[demo signature]".
- `/privacy` names the host (no "Not configured").
- `curl -I https://demo.mitochronai.tech` shows `x-robots-tag: noindex, nofollow` and `strict-transport-security`.
- Port 3000 is not reachable from outside: `curl http://<server IP>:3000` must fail.
- `systemctl start mitochronai-reset` wipes and re-seeds (the patient you added disappears).

## Updating the demo
`cd /opt/mitochronai-lab && git pull && cd web && npm ci && npx next build && mkdir -p .next/cache && chown -R mitochronai:mitochronai var .next/cache && systemctl start mitochronai-reset`
