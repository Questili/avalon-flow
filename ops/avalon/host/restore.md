# Restoring an Avalon Flow host

Use [`restore.sh`](restore.sh) when a disk or server is replaced, an update corrupted data, or you need to undo `avalon chats clear-all`. A restore rolls back records, payments, and refreshed sign-in tokens as well as chats. Check the company and backup date first, and stop the old host if it is still running so two hosts never share an `environment-id`.

## Before you run it

- **New server:** do only the [install step](../../../docs/operations/avalon-client-hosts.md#install) first. Install the commit the old host ran, or, if you can't tell which that was, the newest one that passed the release check: a newer build brings an older backup forward, but an older build refuses a newer backup. Don't take the day-one first backup yet. This server holds an empty company, and `backup.sh` refuses to put that over the lost one's copies.
- Run the restore inside `tmux` (or `screen`) so a dropped SSH connection cannot interrupt it.
- **Unlock and mount the encrypted backup volume** (if restoring from a LUKS volume). `lsblk` shows its name. The last line is for a volume from another server, where `avalon` can have had another user number:

  ```bash
  sudo cryptsetup open /dev/<backup-disk> avalon-backup
  sudo mkdir -p /mnt/backup
  sudo mount /dev/mapper/avalon-backup /mnt/backup
  sudo chown -R avalon:avalon /mnt/backup/avalon
  ```

- **Copied backup on a new server:** if you copied an `avalon-<date>` folder over SSH as root or another operator, hand ownership to `avalon` and lock down permissions before restoring. Keep it out of `/root`, where `avalon` can't reach it:

  ```bash
  sudo chown -R avalon:avalon /path/to/avalon-2026-12-14
  sudo chmod -R go-rwx /path/to/avalon-2026-12-14
  ```

- **Backup on another server:** fetch the copy first. On a new host, first run `sudo apt-get install -y restic`. Then, in [an avalon shell](README.md#an-avalon-shell), put back what [To another server](README.md#to-another-server) set up: the SSH key and the alias in `~/.ssh` (or make new ones, and accept the host key by hand once) and, in `~/.config/avalon/backup-password`, the password you keep elsewhere. In the same shell:

  ```bash
  R="restic -r sftp:backup-server:/repo --password-file $HOME/.config/avalon/backup-password"
  $R snapshots --tag avalon-nightly
  (umask 077 && $R restore latest --tag avalon-nightly --target ~/fetched-backup)
  ```

  Restore from `~/fetched-backup/avalon-<date>`, then delete `~/fetched-backup`: it holds the company's secrets in plain text.

## The command

Run as `avalon` on a host where Avalon Flow is installed (via [`install.sh`](install.sh)):

```bash
sudo -iu avalon ./t3code/ops/avalon/host/restore.sh /mnt/backup/avalon/avalon-2026-12-14
```

If `~/.t3/userdata` or `~/.t3/service.env` already exists on the host:

- **Same company / same host** (matching `environment-id`): pass `--replace-existing`. The script moves previous files into `~/.t3/before-restore-<timestamp>-XXXXXX/previous/` (never deletes them) and carries over `avalon-backup-status.json` so `health.sh` reflects this host's existing backup state:

  ```bash
  sudo -iu avalon ./t3code/ops/avalon/host/restore.sh /mnt/backup/avalon/avalon-2026-12-14 --replace-existing
  ```

- **Brand-new install or replacing another company's empty install** (different `environment-id`): pass both `--replace-existing` and `--different-company`. Without `--different-company`, `restore.sh` prints both IDs and refuses:

  ```bash
  sudo -iu avalon ./t3code/ops/avalon/host/restore.sh /mnt/backup/avalon/avalon-2026-12-14 --replace-existing --different-company
  ```

What `restore.sh` checks before stopping services or touching live files:

1. Stages a copy under `~/.t3` with `umask 077` (enforcing `0700` on `userdata/`, `secrets/`, and `kin/blobs/` dirs; `0600` on `statev2.sqlite`, `environment-id`, `secrets/*`, `kin/blobs/*`, and `service.env`) and checks free disk space first.
2. Refuses any non-regular, non-directory entry (symlinks, FIFOs, sockets, devices) anywhere in the backup `userdata/`, refuses a copy that lost files on its way (by `files.txt`, the list `backup.sh` puts in each copy; an older copy has none, and the summary says so), and warns (without refusing) if `service.env` sets loader variables (`PATH`, `LD_PRELOAD`, `NODE_OPTIONS`, etc.).
3. Verifies `statev2.sqlite` (`PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `avalon_sql_migrations`), refuses backups whose migrations are newer than the installed build, verifies UUID format on `environment-id` (and match with the live host unless `--different-company` is given), and verifies SHA-256 hashes of every blob referenced by `avalon_blob_refs`, `avalon_memory_slots`, and `avalon_memory_slot_versions`.
4. Takes an exclusive lock (`~/.t3/.avalon-state.lock`, shared with `update.sh`), stops `avalon-server` (and `avalon-litestream` if present), prints `Recovery directory: <path>` before moving old data aside, holds `HUP`/`INT`/`TERM` across the `mv -T` swap, prints a plain count/size summary (no secrets or content), starts services, and runs [`health.sh`](health.sh).

Before the swap it marks the copy as an earlier one ([`went-back.sh`](went-back.sh)). On its next start Avalon Flow tells everyone in the company up to when the copy goes and that anything after it is gone, and phones and browsers drop what they still showed of it. If nothing was written after the copy, nobody is told anything. Anything else that puts an older database back must call the same script first.

Exit codes:

- `0`: restore succeeded and `health.sh` passed (`Restore succeeded. Health: OK.`), or services were left stopped: you gave `--no-start`, or the backup is from before the lists moved into Spaces. Then run the command it prints before you start anything.
- `3`: restore succeeded, but `health.sh` reported remaining checks (`Restore succeeded. Health says: ...`) — expected on a brand-new host until the items below are re-supplied.
- `1`: restore failed; the server is running again on the previous data unless the message says otherwise.
- `2`: invalid arguments.

Interrupted before the swap, nothing has changed: run the same command again. If `restore.sh` is interrupted after the swap (for example exit `143`), or fails after moving the new data into place without `--no-start`, the restored data is in place and services remain stopped; verify the state and run `systemctl --user start avalon-server`, then `health.sh` (and start `avalon-litestream` if enabled).

### Undoing `avalon chats clear-all`

Restore the verified copy taken before `--apply` and leave the host's `service.env` untouched (use `./avalon-clear-all-backup`, not `~`, so the operator's shell does not expand `~` to the operator's home):

```bash
sudo -iu avalon ./t3code/ops/avalon/host/restore.sh ./avalon-clear-all-backup --replace-existing --no-service-env
```

### Point-in-time restore (Litestream)

Litestream replicates only `statev2.sqlite`, not attachments, file or memory blobs, recipes, secrets, `environment-id`, or `service.env`. On a bare disk, restore the matching nightly backup first without starting services:

```bash
sudo -iu avalon ./t3code/ops/avalon/host/restore.sh /mnt/backup/avalon/avalon-2026-12-14 --replace-existing --different-company --no-start
```

Then, in an `avalon` shell (`sudo -iu avalon`), restore the SQLite replica to a staged file, verify its integrity, move the nightly database and any sidecars aside, swap it in with `mv -T`, and start both services:

```bash
(
  set -euo pipefail
  umask 077
  export XDG_RUNTIME_DIR=/run/user/$(id -u)
  db="$HOME/.t3/userdata/statev2.sqlite"
  aside="$(mktemp -d "$HOME/.t3/before-litestream-restore-XXXXXXXX")"
  echo "Litestream recovery directory: $aside"
  stage="$aside/statev2.sqlite.staged"
  replica_time=""  # leave empty for latest, or e.g. 2026-12-11T10:15:00Z

  systemctl --user stop avalon-server
  systemctl --user stop avalon-litestream 2>/dev/null || true

  (
    set -a
    . /etc/avalon-litestream/litestream.env
    litestream restore -config /etc/avalon-litestream/litestream.yml \
      ${replica_time:+-timestamp "$replica_time"} -o "$stage" "$db"
  )
  chmod 600 "$stage"
  [ "$(sqlite3 -readonly "$stage" 'PRAGMA trusted_schema=OFF; SELECT 1 FROM avalon_sql_migrations LIMIT 1;')" = 1 ]
  [ "$(sqlite3 -readonly "$stage" 'PRAGMA trusted_schema=OFF; PRAGMA integrity_check;')" = ok ]

  for ext in '' -wal -shm -journal; do
    if [ -e "$db$ext" ]; then mv -T "$db$ext" "$aside/statev2.sqlite$ext"; fi
  done
  "$HOME/t3code/ops/avalon/host/went-back.sh" "$HOME/.t3/userdata" "$stage" litestream "$aside/statev2.sqlite"
  mv -T "$stage" "$db"

  systemctl --user start avalon-server
  if systemctl --user is-enabled --quiet avalon-litestream 2>/dev/null; then
    systemctl --user start avalon-litestream
  fi
)
```

## What the operator must re-supply

`backup.sh` captures `~/.t3/userdata` (database, attachments, Files and memory blobs, document recipes, `secrets/`, `environment-id`, settings) and `~/.t3/service.env`. It deliberately leaves out host configuration and secrets outside `~/.t3`:

- **Nightly backup config:** `~/.config/avalon/backup.env` (`AVALON_BACKUP_DEST`, and `AVALON_BACKUP_FLAGS` if needed). On a brand-new host, run the first backup (`systemctl --user start avalon-backup`) before `health.sh` reports `OK backup`.
- **Android push key (if used):** `~/.config/avalon/fcm-service-account.json` (`chmod 600`, owned by `avalon`), matching `AVALON_FCM_SERVICE_ACCOUNT_FILE` in `service.env`.
- **AI provider sign-ins:** `~/.claude/` and `~/.codex/` are not backed up; the owner signs in again under **Settings → AI accounts**. (Fenced tokens stored in `service.env`, such as `CLAUDE_CODE_OAUTH_TOKEN`, are restored with `service.env`.)
- **GitHub CLI login (if used):** `~/.config/gh/` is not backed up; the owner reconnects under **Settings → Connections → GitHub**. (Avalon Flow's GitHub App key lives in `userdata/secrets/` and is restored.)
- **Public HTTPS proxy and certificate (if `AVALON_PUBLIC_URL` is set):** point DNS at the restored host and rerun `sudo /root/avalon-ops/ops/avalon/host/public-address.sh <host>`.
- **An old host with another home folder:** a host set up as Kin kept its files in `/home/kin`, and agents' folders are stored by that name. `restore.sh` then prints a line starting `Note: this company lived in`. Until you run the command in it as root, no agent starts.
- **Private host access (Tailscale):** if the host uses Tailscale instead of a public HTTPS address, reinstall/join Tailscale (`sudo tailscale up`), allow `avalon` to operate it, and pair devices against the new tailnet address if it changed.
- **Custom port or sandbox marker:** if the restored `service.env` sets a non-default `T3CODE_PORT`, rerun `sudo /root/avalon-ops/ops/avalon/host/setup.sh`.
- **Litestream credentials (if used):** `/etc/avalon-litestream/litestream.yml` and `/etc/avalon-litestream/litestream.env`.
- **Unpushed agent worktrees:** `~/.t3/worktrees` is not backed up.

## What to check after

On a brand-new host, `restore.sh` exits `3` (`Restore succeeded. Health says: ...`) until `backup.env` + the first backup, AI sign-in, and (for public hosts) `public-address.sh` are in place. Once those are done:

1. Run `sudo -iu avalon ./t3code/ops/avalon/host/health.sh` — exit `0`, every line `OK`.
2. Run `sudo -iu avalon ./t3code/ops/avalon/host/restore-drill.sh` after the first backup.
3. Confirm phones reconnect to the same host (`environment-id`), recent records are present, an uploaded File / attachment opens with intact bytes, and team memory is readable.
4. In an avalon shell, check `journalctl --user -u avalon-server -n 50 --no-pager` for startup reconciliation of missed reminders and webhook tasks.
5. **Delete moved-aside recovery copies once checks pass:** every `~/.t3/before-restore-*` (and any `~/.t3/before-litestream-restore-*`) directory holds a full plain-text copy of company data and secrets. Remove it once you are certain the restore is good:

   ```bash
   sudo -iu avalon rm -rf ./.t3/before-restore-<id>
   ```

To roll back to the moved-aside state before deleting it (pass `--different-company` as well if rolling back across different environment IDs):

```bash
sudo -iu avalon ./t3code/ops/avalon/host/restore.sh ./.t3/before-restore-<id>/previous --replace-existing
```
