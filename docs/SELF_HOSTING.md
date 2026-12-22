# Running a ForkLift server

A server is three containers: **web** (nginx: the app's files, and the gateway), **api** and **db**
(Postgres). A fourth, **mcp**, is optional ([MCP_REMOTE.md](MCP_REMOTE.md)). It is for one person: the
first profile made on it is the owner, and sign-up closes after that.

1. [Set it up](#set-it-up)
2. [HTTPS and your own address](#https-and-your-own-address)
3. [Sign-in](#sign-in)
4. [Backups](#backups)
5. [Updating](#updating)
6. [More settings](#more-settings): ports, subpath, uploads, notifications, activity log
7. [Troubleshooting](#troubleshooting)

## Set it up

You need Docker with the Compose plugin. The server needs two files from this repo, in a folder of their
own: [`deploy/docker-compose.yml`](../deploy/docker-compose.yml) and
[`deploy/.env.example`](../deploy/.env.example), saved as `.env`.

```sh
mkdir forklift && cd forklift
base=https://raw.githubusercontent.com/effcamp/openForkLift/release/deploy
curl -fsSLO $base/docker-compose.yml
curl -fsSL $base/.env.example -o .env
mkdir data && sudo chown 1000:1000 data     # the api runs as uid 1000, never as root
```

In `.env`, set `POSTGRES_PASSWORD` (a long random one; keep it) and `ORIGIN` (the exact address you will
type in the browser). Then:

```sh
docker compose up -d
curl http://localhost:8080/api/health       # {"ok":true,...}
```

Open the address and make your profile. Do that before anyone else can reach it.

`FORKLIFT_VERSION` pins a release; unset, the server follows `stable`, the latest one. To build from
source instead, run `docker compose up -d --build` in `deploy/` of a checkout.

**Your own changes** go in a `docker-compose.override.yml` beside the file (Compose reads it by itself),
so that the file can be replaced at an update. For example, to keep the database in a folder:

```yaml
services:
  db:
    volumes: !override
      - ./postgres:/var/lib/postgresql
```

**A web UI for Compose** may keep the file in a folder of its own. Then give `./data` and `.env` absolute
paths in an override, and check that all three containers run: with only `web` the page loads and nothing
can sign in.

## HTTPS and your own address

On the machine itself `http://localhost:8080` is enough. For a phone, put the server behind something
that terminates TLS for a name you control, and point it at the `web` container's port. Then set
`ORIGIN=https://gym.example.com` in `.env` and run `docker compose up -d` (a `restart` does not read
`.env` again).

- **Caddy**: `gym.example.com { reverse_proxy localhost:8080 }`
- **Cloudflare Tunnel**: route the name to `http://<docker-host>:8080`.
- **nginx, Traefik, Nginx Proxy Manager**: proxy the name to `<docker-host>:8080`, and see the limits
  below.
- **Tailscale Serve**: `tailscale serve --bg http://127.0.0.1:8080` gives an HTTPS name inside your
  tailnet, with nothing on the internet.
- **Only on your LAN, with a valid certificate**: [SELF_HOSTING_HTTPS.md](SELF_HOSTING_HTTPS.md).

Over plain `http://` on a LAN the password and the session cross the network unencrypted, and the browser
offers no notifications, camera or screen lock. Nor does it keep two tabs apart there: use ForkLift in one tab only,
or one can undo what the other saved. `ORIGIN` still has to be the exact address.

**Limits a proxy needs.** At least 5 MiB for a request body on `/api/`, and `MEDIA_VIDEO_MAX_MB` (100) on
`/api/media/` with a read timeout of some minutes: nginx allows 1 MiB unless told otherwise
(`client_max_body_size`), and Traefik v3 cuts a request off after 60 s (`respondingTimeouts.readTimeout`).

**Who is asking.** The sign-in throttle counts wrong passwords per address. `web` passes on the address
it sees, so behind another proxy every visitor looks like that proxy. Behind Cloudflare, set
`CF_CONNECTING_IP` as `.env.example` describes.

### Phone app and CORS

The browser is served from your address, so it never makes a cross-origin request. The phone app does:
its page runs at `https://localhost`, so before a request the browser engine asks your server first (a
preflight, `OPTIONS`). **ForkLift answers that itself**, so a proxy must pass it on unchanged:

- no CORS middleware on the route: one that answers the preflight itself, without
  `https://localhost` on its list, stops every request of the app while ForkLift logs nothing;
- no second `Access-Control-Allow-Origin`: the browser engine refuses an answer with two;
- no sign-in of its own in front of `/api/` (Authelia, Authentik, Cloudflare Access, basic auth): the app
  cannot answer a login page. Exclude `/api/`. Outside it, let `/icon-180.png`, `/icon-512.png` and
  `/manifest.json` through, or a Home Screen icon comes out blank.

To check from any machine:

```sh
curl -si -X OPTIONS https://gym.example.com/api/login/device \
  -H 'Origin: https://localhost' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

Expect `204` with exactly one `access-control-allow-origin` line.

## Sign-in

A name and a password, in the browser and in the app. A browser stays signed in for `SESSION_DAYS` (90).
A phone gets a token of its own that ends after `DEVICE_IDLE_DAYS` (180) without a use and renews itself.
Settings lists the devices, and signs one or all of them out.

Wrong passwords are throttled: the sixth for an account pauses its sign-in for a minute, doubling up to an
hour, and an address has its own limit.

**A forgotten password** is set anew on the server:

```sh
docker compose exec api node recover.js
```

It asks for the new password and signs every device out. The server has to be running.

**Programs** (an AI assistant, a script) get a token that sees only what you tick:
[API_TOKENS.md](API_TOKENS.md).

## Backups

Two things, and you need both:

```sh
docker compose exec -T db pg_dump -U forklift -d forklift -Fc > forklift-$(date +%F).dump
tar czf forklift-data-$(date +%F).tar.gz data/
```

- **Postgres** holds the records: training, food, body weight, sign-ins. The general food data
  (`food_catalogue`) is in it too, because products saved from a barcode scan are nowhere else. With a
  whole country's products loaded the file is about 30 MB. If you send Health Connect to the server
  ([HEALTH_DATA.md](HEALTH_DATA.md)), all of that is in it as well, and it grows with every month.
- **`data/`** holds your photos and videos (`uploads/`), the keys of notifications and sessions, and the
  activity log.

Neither is encrypted: whoever can read them can read everything. To restore into an empty database:

```sh
docker compose stop api
docker compose exec -T db dropdb -U forklift forklift
docker compose exec -T db createdb -U forklift forklift
docker compose exec -T db pg_restore -U forklift -d forklift < forklift-2026-12-15.dump
docker compose start api
```

The next time the app is opened, it notices that the server was put back and sends back the training data that the
server lost: workouts, routines, body weight, settings. Food, health data and photos are only as recent as the backup.

Settings → Data & backup in the app exports your own data too, with or without photos and videos, but not the
health data. The food in such a file can't be imported again yet: for food, keep the server's backups.

## Updating

Back up, read [UPGRADING.md](UPGRADING.md) for one-time steps, then:

```sh
curl -fsSLO https://raw.githubusercontent.com/effcamp/openForkLift/release/deploy/docker-compose.yml
docker compose pull && docker compose up -d
```

The API brings the database up to date when it starts. Migrations only go forward, so going back to an
older release means restoring the backup.

## More settings

Each one is explained in [`.env.example`](../deploy/.env.example).

**Ports and names.** `WEB_PORT` is the port on the host. `BACKEND`, `PORT` and `NGINX_PORT` are for
merging ForkLift into a Compose file that already has an `api`. Off Docker, `RESOLVER` has to name that
network's DNS server, or every `/api` request hangs.

**Under a subpath** (`https://example.com/gym/`). If your proxy strips the prefix, set nothing. If it
passes the prefix on, set `BASE_PATH=/gym`, without a slash at the end. Never both: the page loads, and
every `/api` call answers 404. `ORIGIN` never has a path.

**Photos and videos** are stored in `data/uploads/`, and only the owner can get them back. The `MEDIA_*`
settings limit their size and the space they take, and `MEDIA_UPLOADS=0` turns uploads off. A file
nothing uses any more goes after `MEDIA_GC_GRACE_DAYS` (14).

**Notifications** (the end of a rest, a reminder on a planned day) need HTTPS and no setup. The keys are
made on the first start. Pushes are never sent to a private address; if your DNS resolves push services
to one on purpose, list it in `ALLOWED_PRIVATE_IPS`.

**The activity log** (`data/audit.log`, one JSON object per line) keeps sign-ins, failed attempts and
account changes: 5,000 events or 90 days. It records no IP address unless `AUDIT_IP` asks for it.

**Hardening.** Neither `web` nor `api` runs as root. For a read-only file system, in an override:

```yaml
services:
  api:
    read_only: true
    tmpfs: [/tmp]
  web:
    read_only: true
    tmpfs:
      - /tmp
      - /etc/nginx/conf.d:uid=101,gid=101
      - /var/cache/nginx:uid=101,gid=101
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
```

## Troubleshooting

| What you see | What it is |
|---|---|
| "This server only takes changes made at …", or `refused cross-origin` in the API's log | `ORIGIN` is not the address in your browser. The log names the value to set; then `docker compose up -d`. |
| The API stops with `cannot write to /data` | `data/` does not belong to uid 1000: `sudo chown -R 1000:1000 data`. |
| `api` keeps restarting | `docker compose logs api` names every setting in `.env` it cannot use, and what it should look like. |
| The page loads, but nothing signs in | `api` is not running, or `web` cannot reach it: `docker compose ps`, `docker compose logs api`. |
| The app cannot connect, the browser can | A proxy answers in ForkLift's place: see [Phone app and CORS](#phone-app-and-cors). |
| A photo or video will not upload | A proxy caps the size or the time: see [the limits](#https-and-your-own-address). |
| "Your server no longer accepts this phone" | Signed out: a new password, "Sign out everywhere", or a proxy that rejects `Authorization: Bearer`. Sign in again; nothing on the phone is lost. |
| HTTP 502 or 504 | `api` is down or still starting. What you log waits on the device. |
| No notifications | They need HTTPS. In a browser, switch them off and on again in Settings. |
