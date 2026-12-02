# Deploying on DigitalOcean

QR Laser Tag runs as two containers: the game server, and Caddy in front of it for HTTPS. Caddy obtains and renews the certificate itself. Everything below takes about 20 minutes, most of it waiting for DNS.

## 1. Create the Droplet

In the DigitalOcean control panel, create a Droplet:

- **Image:** Ubuntu 24.04 LTS. (The Marketplace "Docker" image also works and skips step 4.)
- **Size:** Basic, 2 GB RAM. 1 GB works, but building the image is more comfortable with 2 GB.
- **Region:** close to the players. London for testing in the UK; New York for CHI in Pittsburgh.
- **Authentication:** your SSH key.
- **IPv6:** optional. If you enable it, add an AAAA record in step 2 as well.

Note the Droplet's IPv4 address.

## 2. Point the domain at it

Wherever `sigchi.app`'s DNS is managed, add:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `lasqr` | the Droplet's IPv4 address | 300 |
| AAAA | `lasqr` | its IPv6 address (only if enabled) | 300 |

Check it from your own computer; it should print the Droplet's address:

```bash
dig +short lasqr.sigchi.app
```

Caddy can only obtain a certificate once this resolves, so wait for it before step 6.

## 3. Open the firewall

In **Networking → Firewalls**, create a firewall for the Droplet that allows inbound SSH (22), HTTP (80) and HTTPS (443, both TCP and UDP). Port 80 must stay open: Let's Encrypt uses it to check the domain, and Caddy redirects it to HTTPS.

## 4. Install Docker

SSH in (`ssh root@<ip>`), then:

```bash
curl -fsSL https://get.docker.com | sh
docker compose version   # should print a version
```

## 5. Get the code

```bash
git clone <your repository address> /opt/qr-laser-tag
cd /opt/qr-laser-tag
git checkout proceedings-mode   # the branch with conference events
```

## 6. Configure and start

```bash
cd deploy
cp .env.example .env
openssl rand -hex 24          # copy this into ADMIN_TOKEN
nano .env                     # set ACME_EMAIL, ADMIN_TOKEN and SOURCE_URL; DOMAIN is already lasqr.sigchi.app
docker compose up -d --build
```

`SOURCE_URL` is where this version's source code is published, such as the project's GitHub page. Every page's licence credit links there; the AGPL asks anyone running a modified version for users to offer them its source.

The first build takes a few minutes. Then check:

```bash
docker compose ps             # both containers "running", the game "healthy"
docker compose logs caddy | grep -i certificate
curl https://lasqr.sigchi.app/health   # {"ok":true}
```

`https://lasqr.sigchi.app/` shows the holding page about the game (`packages/server/public/index.html`), and its "Source code" links follow `SOURCE_URL`. Open `https://lasqr.sigchi.app/admin` and sign in with the `ADMIN_TOKEN`.

## Push notifications (optional)

The booth queue buzzes locked phones through Expo's push service once the app is built with an EAS project (see the README's "Notifications for the booth queue"). The server needs nothing extra, unless Expo's enhanced push security is on: then put the access token in `EXPO_ACCESS_TOKEN` in `.env` and restart. The server must be able to reach `exp.host` over HTTPS, which DigitalOcean allows by default.

## Day to day

- **Update to the latest code:** `deploy/update.sh` pulls, rebuilds and restarts. Data is kept.
- **Back up:** `deploy/backup.sh` saves events, approvals, profiles and past proceedings to a dated archive in `deploy/`. Copy it off the server (`scp`). DigitalOcean's weekly Droplet backups are a sensible extra.
- **Logs:** `docker compose logs -f game`.
- **Restart:** `docker compose restart game`. Running games are lost on restart; conference events and profiles are not.
- **Stop:** `docker compose down`. Add `-v` only if you mean to delete all data, including the certificate.

## What is stored where

| Volume | Contents |
| --- | --- |
| `qr-laser-tag_game_data` | Conference events, imported programmes, message approvals, player profiles, past proceedings |
| `qr-laser-tag_caddy_data` | The HTTPS certificate and its key |

Games themselves are held in memory and end when the server restarts.

## If something goes wrong

- **No certificate, or the browser warns:** DNS is not pointing at the Droplet yet, or port 80 or 443 is closed. `docker compose logs caddy` says which. Let's Encrypt limits repeated failures, so fix DNS before retrying many times.
- **"Set DOMAIN in .env" or a similar error:** `.env` is missing or a required value is empty.
- **The game is "unhealthy":** `docker compose logs game` shows why; most often a typo in `.env`.
- **The camera page says it needs a secure connection:** use the `https://` address; browsers only allow cameras over HTTPS.

## Checked before release

The image's install and build steps were run in a clean copy of the repository with an empty package cache, and the server started from the result. The Caddyfile passed `caddy validate`, and the Compose file passed `docker compose config`. A test game was played through Caddy over HTTPS and secure WebSockets. The image itself has not been built on a real Docker host yet, so watch the first `docker compose up --build`.
