# Deploying on DigitalOcean

There are two ways to run QR Laser Tag on a server:

- **Standalone** (steps 1–6 below): a Droplet that runs only this game. It runs as two containers: the game server, and Caddy in front of it for HTTPS. Caddy obtains and renews the certificate itself. This uses the `.orig` files in `deploy/`: `docker-compose.orig.yml`, `Caddyfile.orig` and `.env.example.orig`. Everything takes about 20 minutes, most of it waiting for DNS.
- **Shared server** ([see below](#shared-server)): a server that already hosts other sites behind one Caddy installed on the host. Only the game runs in Docker, and the host's Caddy proxies to it. This uses `deploy/docker-compose.yml`, `deploy/Caddyfile` and `deploy/.env.example`.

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
| A | `tag` | the Droplet's IPv4 address | 300 |
| AAAA | `tag` | its IPv6 address (only if enabled) | 300 |

Check it from your own computer; it should print the Droplet's address:

```bash
dig +short tag.sigchi.app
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
cp .env.example.orig .env     # its COMPOSE_FILE line makes docker compose use the standalone files
openssl rand -hex 24          # copy this into ADMIN_TOKEN
nano .env                     # set ACME_EMAIL, ADMIN_TOKEN and SOURCE_URL; DOMAIN is already tag.sigchi.app
docker compose up -d --build
```

`SOURCE_URL` is where this version's source code is published, such as the project's GitHub page. Every page's licence credit links there; the AGPL asks anyone running a modified version for users to offer them its source.

The first build takes a few minutes. Then check:

```bash
docker compose ps             # both containers "running", the game "healthy"
docker compose logs caddy | grep -i certificate
curl https://tag.sigchi.app/health   # {"ok":true}
```

`https://tag.sigchi.app/` shows the holding page about the game (`packages/server/public/index.html`), and its "Source code" links follow `SOURCE_URL`. Open `https://tag.sigchi.app/admin` and sign in with the `ADMIN_TOKEN`.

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

## Shared server

Use this when the server already hosts other sites behind Caddy installed on the host (not in Docker). Here, Compose runs only the game, published on `127.0.0.1` so that only the host can reach it. The host's Caddy imports `deploy/Caddyfile`, a single site block that proxies to the game and gets the HTTPS certificate.

The host needs:

- Caddy installed as a system service, whose `/etc/caddy/Caddyfile` imports one file per site: `import /etc/caddy/sites/*.caddy`. Caddy's global options (such as `email` for certificate notices) go in that file, above the `import` line.
- Docker with Compose.
- DNS for the game's domain pointing at the server, and ports 80 and 443 open. HTTP/3 also needs 443 over UDP; without it, browsers use HTTP/2.

### 1. Choose the domain and port

Two settings in the repository must suit the server. Change them in the repository and commit, rather than on the server, so that later updates don't conflict:

- **Domain:** the site address at the top of `deploy/Caddyfile` (`tag.sigchi.app`).
- **Port:** the game is published on `127.0.0.1:8080`. That port must be free, because no two sites on the server can use the same one. If 8080 is taken (`ss -ltn | grep 127.0.0.1:` lists the ports in use), choose another and change it in both places: the host side of `ports` in `deploy/docker-compose.yml` (`"127.0.0.1:8080:8080"` → e.g. `"127.0.0.1:3005:8080"`), and `reverse_proxy 127.0.0.1:8080` in `deploy/Caddyfile`.

The Compose project name (`name: qr-laser-tag`) must also be unique on the server. Change it only if another copy of the game already runs there, and then also change the volume name in `deploy/backup.sh` to match.

### 2. Get the code, configure and start

As the user that runs the site, which must be able to use Docker:

```bash
git clone <your repository address> /srv/<domain>
cd /srv/<domain>/deploy
cp .env.example .env
openssl rand -hex 24          # copy this into ADMIN_TOKEN
nano .env                     # set DOMAIN (the same as in the Caddyfile), ADMIN_TOKEN and SOURCE_URL
docker compose up -d --build
docker compose ps             # the game "running" and "healthy"
curl http://127.0.0.1:8080/health   # {"ok":true}; use your port if you changed it
```

### 3. Add the site to Caddy

As root, link the site's Caddyfile into the folder that the host's Caddy imports, then reload Caddy:

```bash
ln -sfn /srv/<domain>/deploy/Caddyfile /etc/caddy/sites/<domain>.caddy
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
curl https://<domain>/health  # {"ok":true}
```

The link's name must end in `.caddy` so that the `import` line picks it up. `deploy/Caddyfile` must contain only site blocks: the host's Caddy imports it next to other sites' blocks, and it doesn't read `deploy/.env`, so there are no `{$…}` placeholders in it either.

### Day to day on a shared server

Updating, backing up, logs, restarting and stopping work as in [Day to day](#day-to-day) above, with these differences:

- **After an update:** if `deploy/Caddyfile` changed, reload Caddy as root: `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`. A reload is graceful, so it does no harm when nothing changed.
- **Certificates and Caddy's logs:** `journalctl -u caddy --no-pager -n 50` (as root). The certificate is kept by the host's Caddy, not in a Docker volume, so the only volume is `qr-laser-tag_game_data`.
- **"502 Bad Gateway":** Caddy can't reach the game. Check that it is running (`docker compose ps`), and that the port in `deploy/Caddyfile` matches the one in `deploy/docker-compose.yml`.

### Moving a standalone server to the shared setup

Both setups use the same project name, so the game's data volume carries over. In `deploy/`:

```bash
docker compose down           # still the standalone files, through COMPOSE_FILE in .env; frees ports 80 and 443
nano .env                     # delete the COMPOSE_FILE and ACME_EMAIL lines
```

Then install Caddy on the host and continue from step 3 above, with `docker compose up -d --build` first. When the site works, the old certificate volumes can go: `docker volume rm qr-laser-tag_caddy_data qr-laser-tag_caddy_config`.

## Checked before release

The image's install and build steps were run in a clean copy of the repository with an empty package cache, and the server started from the result. The Caddyfile passed `caddy validate`, and the Compose file passed `docker compose config`. A test game was played through Caddy over HTTPS and secure WebSockets. The image itself has not been built on a real Docker host yet, so watch the first `docker compose up --build`.

The shared-server Compose file passed `docker compose config`. Its Caddyfile has not yet been through `caddy validate`, and the shared setup has not been run on a server.
