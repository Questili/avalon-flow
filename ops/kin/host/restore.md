# Restoring an Avalon Flow host

Use [`restore.sh`](restore.sh) when a disk or server is replaced, an update corrupted data, or you need to undo `kin chats clear-all`. A restore rolls back records, payments, and refreshed sign-in tokens as well as chats. Check the company and backup date first, and stop the old host if it is still running so two hosts never share an `environment-id`.

## The command

Run as `kin` on a host where Avalon Flow is installed (via [`install.sh`](install.sh)):

```bash
sudo -iu kin ./t3code/ops/kin/host/restore.sh /mnt/backup/kin/kin-2026-12-14
```

If `~/.t3/userdata` or `~/.t3/service.env` already exists on the host (for example, a fresh `install.sh` created an empty company, or you are restoring onto an existing host), pass `--replace-existing`. The script moves the previous files into `~/.t3/before-restore-<timestamp>-XXXXXX/previous/` and never deletes them:

```bash
sudo -iu kin ./t3code/ops/kin/host/restore.sh /mnt/backup/kin/kin-2026-12-14 --replace-existing
```

What `restore.sh` does:

1. Stages the backup under `~/.t3` with `umask 077` (strict owner-only permissions: `userdata/` `0700`, `statev2.sqlite` and `environment-id` `0600`, `secrets/` `0700` with `0600` files, `kin/blobs/` `0700`/`0600`, `service.env` `0600`) and rejects symlinks in sensitive paths.
2. Verifies `statev2.sqlite` (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`, and `kin_sql_migrations`), `environment-id`, and SHA-256 hashes of every blob referenced by `kin_blob_refs`, `kin_memory_slots`, and `kin_memory_slot_versions` **before** stopping any service or touching live files.
3. Stops `kin-server` (and `kin-litestream` if present), moves any existing data aside (when `--replace-existing` is passed), puts the verified files in place, prints a plain count/size summary (no secrets or content), starts the services, and runs [`health.sh`](health.sh). It exits non-zero if `health.sh` fails.

### Undoing `kin chats clear-all`

Restore the verified copy taken before `--apply` and leave the host's `service.env` untouched:

```bash
sudo -iu kin ./t3code/ops/kin/host/restore.sh ~/kin-clear-all-backup --replace-existing --no-service-env
```

### Point-in-time restore (Litestream)

Litestream replicates only `statev2.sqlite`, not attachments, file or memory blobs, recipes, secrets, `environment-id`, or `service.env`. On a bare disk, restore the matching nightly backup first without starting services:

```bash
sudo -iu kin ./t3code/ops/kin/host/restore.sh /mnt/backup/kin/kin-2026-12-14 --replace-existing --no-start
```

Then restore the SQLite replica onto `~/.t3/userdata/statev2.sqlite` (checking `PRAGMA integrity_check` on a staged copy first and removing any old `-wal`/`-shm`/`-journal` sidecars) before starting `kin-server` and `kin-litestream`.

## What the operator must re-supply

`backup.sh` captures `~/.t3/userdata` (database, attachments, Files and memory blobs, document recipes, `secrets/`, `environment-id`, settings) and `~/.t3/service.env`. It deliberately leaves out host configuration and secrets outside `~/.t3`:

- **Nightly backup config:** `~/.config/kin/backup.env` (`KIN_BACKUP_DEST`, and `KIN_BACKUP_FLAGS` if needed). `backup.sh` also excludes `kin-backup-status.json` so a freshly restored host must take its first backup (`systemctl --user start kin-backup`) before `health.sh` reports `OK backup`.
- **Android push key (if used):** `~/.config/kin/fcm-service-account.json` (`chmod 600`, owned by `kin`), matching `KIN_FCM_SERVICE_ACCOUNT_FILE` in `service.env`.
- **AI provider sign-ins:** `~/.claude/` and `~/.codex/` are not backed up; the owner signs in again under **Settings → Providers**. (Fenced tokens stored in `service.env`, such as `CLAUDE_CODE_OAUTH_TOKEN`, are restored with `service.env`.)
- **GitHub CLI login (if used):** `~/.config/gh/` is not backed up; the owner reconnects under **Settings → Connections → GitHub**. (Avalon Flow's GitHub App key lives in `userdata/secrets/` and is restored.)
- **Public HTTPS proxy and certificate (if `KIN_PUBLIC_URL` is set):** point DNS at the restored host and rerun `sudo /root/kin-ops/ops/kin/host/public-address.sh <host>`.
- **Custom port or sandbox marker:** if the restored `service.env` sets a non-default `T3CODE_PORT`, rerun `sudo /root/kin-ops/ops/kin/host/setup.sh`.
- **Litestream credentials (if used):** `/etc/kin-litestream/litestream.yml` and `/etc/kin-litestream/litestream.env`.
- **Unpushed agent worktrees:** `~/.t3/worktrees` is not backed up.

## What to check after

On a brand-new host, `restore.sh`'s final `health.sh` check is expected to exit non-zero until `backup.env` + the first backup, AI sign-in, and (for public hosts) `public-address.sh` are in place. Once those are done:

1. Run `sudo -iu kin ./t3code/ops/kin/host/health.sh` — exit 0, every line `OK`.
2. Run `sudo -iu kin ./t3code/ops/kin/host/restore-drill.sh` after the first backup.
3. Confirm phones reconnect to the same host (`environment-id`), recent records are present, an uploaded File / attachment opens with intact bytes, and team memory is readable.
4. Check `journalctl --user -u kin-server -n 50 --no-pager` for startup reconciliation of missed reminders and webhook tasks. Keep the `before-restore-*` directory (if created) until everything checks out.

To roll back to the moved-aside state, run `restore.sh ~/.t3/before-restore-<id>/previous --replace-existing`.
