# Backup and restore

Every day at `BACKUP_HOUR` (3 at night) RackPlanner makes a backup of the database and the photos, while it
keeps running. Was the server off at that time, then it happens when it starts. A backup is also made before an
update changes the database, before a restore, and when an administrator presses **Make a backup now** under
**Settings**. That page also shows the list, and how many days backups are kept (30 at first). The newest backup is
never removed.

The commands below are for `docker-compose.local.yml`. With Cloudflare, leave out `-f docker-compose.local.yml`.

| What             | Command                                                           |
| ---------------- | ----------------------------------------------------------------- |
| List the backups | `docker compose -f docker-compose.local.yml run --rm app backups` |
| Make one now     | `docker compose -f docker-compose.local.yml run --rm app backup`  |
| Check them       | `docker compose -f docker-compose.local.yml run --rm app check`   |

`check` compares every file with its checksum and lets SQLite check the database. If you make the backups with your own
scripts: a command that fails ends with exit code 1.

## Restore

```bash
docker compose -f docker-compose.local.yml stop app
```

```bash
docker compose -f docker-compose.local.yml run --rm app restore 2026-01-10_030000_daily
```

```bash
docker compose -f docker-compose.local.yml up -d
```

The backup is checked first. When something is wrong with it, nothing changes. What was there before the restore is
kept as a backup with a name that ends in `_restore`, or in `/data/damaged` when it cannot be read any more.

After a restore everybody has to sign in again, and everything from after the backup is gone. So look whether an
account that was blocked since then is active again, and whether a customer that was deleted is back.

CI goes through all of this with every change: make a customer and a backup, delete the customer, restore, and check
that the customer is back (`apps/server/test/container.ts`).

## A copy outside the server

The backups are on the same disk as the data. When the disk breaks, the server is stolen or somebody encrypts it, both
are gone. So keep a copy somewhere else.

**That copy has to be encrypted.** A backup contains the networks of all customers, their photos, the audit log, and
the password hashes and secrets of the codes of local accounts.

This is an example with [restic](https://restic.net), which encrypts before anything leaves the server and only sends
what is new. Any tool that does that is fine.

1. Make a folder that only you can read, with a long password. Keep that password in your password manager too: without
   it the copy is worthless.

   ```bash
   sudo install -d -m 700 /etc/rackplanner-copy && openssl rand -base64 32 | sudo tee /etc/rackplanner-copy/password > /dev/null
   ```

2. Put where the copy goes in `/etc/rackplanner-copy/env`, and make that file readable for root only. This is for
   storage that speaks S3; [restic supports more](https://restic.readthedocs.io/en/stable/030_preparing_a_new_repo.html).
   Choose storage in a country that your agreements with customers allow.

   ```
   RESTIC_REPOSITORY=s3:https://s3.example.com/rackplanner-copy
   RESTIC_PASSWORD_FILE=/config/password
   AWS_ACCESS_KEY_ID=
   AWS_SECRET_ACCESS_KEY=
   ```

3. Save this as `/etc/rackplanner-copy/restic.sh`. The volume is only readable for it, and restic keeps its cache in a
   volume of its own.

   ```sh
   #!/bin/sh
   exec docker run --rm --hostname rackplanner \
     --env-file /etc/rackplanner-copy/env \
     --volume /etc/rackplanner-copy:/config:ro \
     --volume rackplanner-copy-cache:/root/.cache/restic \
     --volume "rackplanner_data:/data:${DATA_MODE:-ro}" \
     restic/restic:0.20.0 "$@"
   ```

4. Make the repository once:

   ```bash
   sudo sh /etc/rackplanner-copy/restic.sh init
   ```

5. Run these every day, a few hours after `BACKUP_HOUR`, for example with cron as root. The second one removes old
   copies. **Keep them as long as the backups on the server**, because the application tells an administrator who deletes
   a customer until when the backups still contain them, and that only counts the ones it knows about.

   ```bash
   sudo sh /etc/rackplanner-copy/restic.sh backup /data/backups --exclude .unfinished
   ```

   ```bash
   sudo sh /etc/rackplanner-copy/restic.sh forget --keep-within 30d --prune
   ```

Make sure you hear about it when this fails: let cron send mail, or use a service that warns when a job did not run.
Storage that cannot be changed for a while (object lock) also protects against somebody who takes over the server.

### Back from the copy, on a new server

Install RackPlanner on the new server, but do not start it yet. Put the folder `/etc/rackplanner-copy` back, and then:

```bash
docker compose -f docker-compose.local.yml create
```

```bash
sudo DATA_MODE=rw sh /etc/rackplanner-copy/restic.sh restore latest --target /
```

```bash
docker compose -f docker-compose.local.yml run --rm app backups
```

Restore the newest one of that list as described above. **Try this once a year**: a backup that was never restored is only
a hope.

## Delete a customer for good

Deleting a customer removes everything from the database and the photos at once. The backups on the server still have it
until they are removed, and the application says until which date. In a copy outside the server it stays as long as
you keep that copy. A ZIP file or PDF that somebody downloaded is not known to RackPlanner.
