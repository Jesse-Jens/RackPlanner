# RackPlanner on your own computer or server

With `docker-compose.local.yml` RackPlanner has its own accounts: a passkey, or a password with a code from an
app. You only need [Docker](https://docs.docker.com/get-started/get-docker/) with Compose.

## Install

```bash
git clone https://github.com/jesse-jens/rackplanner.git && cd rackplanner
```

```bash
docker compose -f docker-compose.local.yml up -d --build
```

The first time it builds the image, which takes a few minutes. After that, look for the address with which you
make the first administrator:

```bash
docker compose -f docker-compose.local.yml logs app | grep setup
```

Open that address, choose a passkey or a password, and you are in. It works once and for 72 hours. Restart the
application for a new one: `docker compose -f docker-compose.local.yml restart`.

- Staff: <http://localhost:3000>
- Customers: <http://localhost:3001>, only useful if you add accounts with the role "customer"

The application starts empty. For the demo customers, see "Try it with demo data" in the README.

## Reach it from other computers

The ports are only open on the computer itself. Do not change `127.0.0.1` in the compose file to open them:
passwords would then go over the network without encryption, and passkeys do not work without HTTPS. Put a
reverse proxy in front of it that takes care of HTTPS.

1. Make two names that point to the server, for example `rack.example.com` and `klant.example.com`.
2. Make a file `.env` next to the compose file. The addresses have to be exactly what people type, because
   passkeys belong to an address.

   ```
   PUBLIC_URL=https://rack.example.com
   CUSTOMER_PUBLIC_URL=https://klant.example.com
   TRUST_PROXY=true
   ```

3. Configure the proxy. With [Caddy](https://caddyserver.com), which also gets the certificates, this is the
   whole `Caddyfile`:

   ```
   rack.example.com {
     reverse_proxy 127.0.0.1:3000
   }

   klant.example.com {
     reverse_proxy 127.0.0.1:3001
   }
   ```

   With another proxy: send `X-Forwarded-For` along, allow uploads of 500 MB if you want to import customer files
   with photos, and allow connections of an hour, because customers get changes over an open connection.

4. Start it again, so it reads `.env`:

   ```bash
   docker compose -f docker-compose.local.yml up -d
   ```

`TRUST_PROXY=true` makes RackPlanner use the address of the visitor from `X-Forwarded-For` in the limits on
attempts to sign in. Only set it when there is a proxy; it is only believed from private addresses.

## Somebody lost a phone or passkey

An administrator makes a new link under **Users**. When the only administrator is locked out, make one on the
server. It replaces the password and passkeys of that account:

```bash
docker compose -f docker-compose.local.yml run --rm app invite you@example.com
```

## Update

```bash
git pull && docker compose -f docker-compose.local.yml up -d --build
```

RackPlanner makes a backup before it changes the database. When an update fails it does not start and the
data stays as it was; `docker compose -f docker-compose.local.yml logs app` says why. See
[BACKUP.md](BACKUP.md) for restoring, and for a copy outside the server.

## Settings

| In `.env`             | Default                 | Meaning                                                                                                            |
| --------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `PUBLIC_URL`          | `http://localhost:3000` | Address of staff                                                                                                   |
| `CUSTOMER_PUBLIC_URL` | `http://localhost:3001` | Address of customers                                                                                               |
| `TRUST_PROXY`         | `false`                 | There is a reverse proxy in front of it                                                                            |
| `BACKUP_HOUR`         | `3`                     | Hour of the daily backup, 0 to 23                                                                                  |
| `TZ`                  | `Europe/Amsterdam`      | Time zone                                                                                                          |
| `APP_NAME`            | `RackPlanner`           | Name, until somebody changes it under Settings                                                                     |
| `SOURCE_URL`          | this repository         | Link to the source code. Change it when you changed the code: the AGPL asks you to offer your version to its users |

The name, colours, logo and how long backups are kept can be changed in the application, under **Settings**.
