# Restore drill

Restores the Avalon Flow server from a `backup.sh` backup into an empty `~/.t3/userdata`, the same as on a new disk. Run every step in a kin shell on the Avalon Flow host (`sudo -iu kin`, then `export XDG_RUNTIME_DIR=/run/user/$(id -u)`). Pick the backup day first:

```bash
DEST=/mnt/backup/kin   # the backup destination
DAY=2026-11-08         # the backup to restore
T3="$HOME/.t3"
BACKUP="$DEST/kin-$DAY"
```

1. Stop the server (and `kin-litestream` if continuous WAL replication is enabled, so it does not keep the old database file open across the swap):

   ```bash
   systemctl --user stop kin-server
   systemctl --user stop kin-litestream 2>/dev/null || true
   ```

2. Move the whole current state aside, `service.env` included. The database's `-wal` and `-shm` files go with it: a stale WAL next to the restored file would be replayed into it and corrupt it.

   ```bash
   aside="$T3/before-restore-$(date +%F-%H%M%S)"
   mkdir -m 700 "$aside"
   [ -d "$T3/userdata" ] && mv "$T3/userdata" "$aside/"
   [ -f "$T3/service.env" ] && mv "$T3/service.env" "$aside/"
   ```

3. Restore into an empty `userdata`, then check it. The backup holds a single `statev2.sqlite` with no `-wal` or `-shm`.

   ```bash
   mkdir -p -m 700 "$T3/userdata"
   cp -a "$BACKUP/userdata/." "$T3/userdata/"
   [ -f "$BACKUP/service.env" ] && install -m 600 "$BACKUP/service.env" "$T3/service.env"
   ls "$T3/userdata"/statev2.sqlite-* 2>/dev/null           # prints nothing
   sqlite3 "$T3/userdata/statev2.sqlite" 'PRAGMA integrity_check;'   # prints: ok
   cat "$T3/userdata/environment-id"                        # the same id as before
   cat "$aside/userdata/environment-id" 2>/dev/null           # (if there was a before)
   ```

4. Start the server (and `kin-litestream` if enabled) and watch it come up:

   ```bash
   systemctl --user start kin-server
   systemctl --user is-enabled --quiet kin-litestream 2>/dev/null && systemctl --user start kin-litestream
   journalctl --user -u kin-server -n 50 --no-pager
   ```

5. Check it worked:
   - `environment-id` is unchanged, so clients, the relay and linked environments see the same machine. A missing `environment-id` would make the server mint a new one.
   - The phone reaches the host over T3 Connect. The relay link is restored with `secrets/`, so no new sign-in should be needed.
   - `trigger_reconcile` runs at startup. It re-arms deferrals and routines from memory (GitHub is the source of truth), recreates missing webhook tasks, and reports any it can't fix. Triggers the backup missed come back this way, and overdue ones fire with when they were due.
   - Held webhooks the relay kept while the server was down arrive on reconnect (Hold webhooks while offline). `github_recheck` covers anything older than 24 h.

When the restored server looks right, delete the `before-restore-*` directory. To roll back instead: stop `kin-server` (and `kin-litestream` if enabled), `mv "$T3/userdata" "$T3/userdata.failed-restore"`, move `"$aside/userdata"` and `"$aside/service.env"` back into `$T3`, and start them again.

## Undoing `kin chats clear-all`

The copy `kin chats clear-all --apply` checked is a whole state folder, so it goes back the same way, from that copy instead of a nightly backup:

```bash
systemctl --user stop kin-server
systemctl --user stop kin-litestream 2>/dev/null || true
aside="$HOME/.t3/before-restore-$(date +%F-%H%M%S)"
mkdir -m 700 "$aside" && mv "$HOME/.t3/userdata" "$aside/"
cp -a "$HOME/kin-clear-all-backup/userdata" "$HOME/.t3/userdata"
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" 'PRAGMA integrity_check;'   # prints: ok
systemctl --user start kin-server
systemctl --user is-enabled --quiet kin-litestream 2>/dev/null && systemctl --user start kin-litestream
```

The copy's `statev2.sqlite-wal`, if there is one, belongs with it: it moves together with the database. `cp -a` brings back the hard links Files keeps between an attachment and its restore copy where the backup kept them; where it didn't, each comes back as its own file with the same bytes. Undo before starting the server if you can: once it has run, the restore also rolls back everything since the copy was made (new records and payments, and connections' refreshed sign-in tokens, which may then need signing in again). The chats, their files and the agents' last conversations come back as they were before the clear. Check as in step 5, then delete the `before-restore-*` directory.

## Point-in-time restore (Litestream)

When continuous WAL replication (`kin-litestream.service`) is enabled, you can restore `statev2.sqlite` to the latest replicated transaction or a specific RFC 3339 timestamp. On a bare disk, restore the rest of `~/.t3/userdata` (attachments, `secrets/`, recipes, `environment-id`) and `service.env` from `backup.sh` first, then replace `statev2.sqlite` with Litestream:

```bash
systemctl --user stop kin-server kin-litestream

T3="$HOME/.t3"
aside="$T3/before-litestream-restore-$(date +%F-%H%M%S)"
mkdir -m 700 "$aside"
mv "$T3/userdata"/statev2.sqlite* "$aside/"

# Load bucket/endpoint/credentials in a subshell (so keys stay out of your shell)
# and restore the latest state (or add -timestamp 2026-12-11T10:15:00Z):
(
  set -a
  . /etc/kin-litestream/litestream.env
  litestream restore -config /etc/kin-litestream/litestream.yml \
    -o "$T3/userdata/statev2.sqlite" "$T3/userdata/statev2.sqlite"
)

sqlite3 "$T3/userdata/statev2.sqlite" 'PRAGMA integrity_check;'   # prints: ok
systemctl --user start kin-server kin-litestream
journalctl --user -u kin-server -u kin-litestream -n 50 --no-pager
```

Confirm the checks in step 5 above, then delete the `before-litestream-restore-*` directory.
