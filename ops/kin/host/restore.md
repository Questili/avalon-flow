# Restore drill

Run this in Bash as `kin` on the Avalon Flow host (`sudo -iu kin`). You need room for both the restored files and the current state. Stop other maintenance and keep people off the host until you have checked the restore.

Choose **one** source below, then run the common restore block in the same shell. A restore rolls back records, payments and refreshed sign-in tokens as well as chats. Check the company and date before proceeding.

## Nightly backup

```bash
mode=nightly
source_dir=/mnt/backup/kin/kin-2026-11-08  # replace with the chosen backup
```

## Undoing `kin chats clear-all`

Use the whole copy that `kin chats clear-all --apply` checked. Its WAL, if present, belongs with that database. Leave the host's `service.env` alone.

```bash
mode=chats
source_dir="$HOME/kin-clear-all-backup"
```

## Point-in-time restore (Litestream)

Litestream restores only `statev2.sqlite`. It cannot recover attachment or memory blobs, recipes, secrets, `environment-id` or `service.env`. On a bare disk, use the nightly mode first with `start_after_restore=no`. Do not start the server or replication between those steps. Confirm that the files needed by the target snapshot are available. A valid SQLite file alone cannot prove this.

```bash
mode=replica
replica_time=  # latest, or: replica_time=2026-12-11T10:15:00Z
```

## Restore and check

Run the **whole** block. It stops on an error. A failed download or validation leaves the original in place and does not restart either service. If the swap itself fails, keep the printed recovery directory and inspect it before moving anything else. Never start the host on a missing database.

```bash
(
  set -euo pipefail
  umask 077
  export XDG_RUNTIME_DIR=/run/user/$(id -u)
  T3="$HOME/.t3"
  mkdir -p "$T3"
  work=$(mktemp -d "$T3/before-restore-XXXXXXXX")
  echo "Recovery directory: $work"
  mkdir "$work/previous" "$work/stage"
  db="$T3/userdata/statev2.sqlite"
  case "$mode" in
    nightly|chats) test -s "$source_dir/userdata/environment-id" ;;
    replica) test -s "$T3/userdata/environment-id" ;;
    *) exit 1 ;;
  esac

  systemctl --user stop kin-server
  test "$(systemctl --user show -P ActiveState kin-server)" = inactive
  load=$(systemctl --user show -P LoadState kin-litestream)
  if [ "$load" != not-found ]; then
    systemctl --user stop kin-litestream
  fi
  test "$(systemctl --user show -P ActiveState kin-litestream)" = inactive
  if [ "$mode" = replica ]; then
    test "$load" = loaded
    candidate="$work/stage/statev2.sqlite"
    (
      set -a
      . /etc/kin-litestream/litestream.env
      litestream restore -config /etc/kin-litestream/litestream.yml \
        ${replica_time:+-timestamp "$replica_time"} -o "$candidate" "$db"
    )
  else
    cp -a "$source_dir/userdata" "$work/stage/"
    candidate="$work/stage/userdata/statev2.sqlite"
    if [ -s "$T3/userdata/environment-id" ]; then
      cmp "$T3/userdata/environment-id" "$work/stage/userdata/environment-id"
    fi
    if [ "$mode" = nightly ] && [ -f "$source_dir/service.env" ]; then
      install -m 600 "$source_dir/service.env" "$work/stage/service.env"
    fi
  fi
  test -s "$candidate"
  test "$(sqlite3 -readonly "$candidate" 'SELECT 1 FROM kin_sql_migrations LIMIT 1;')" = 1
  test "$(sqlite3 -readonly "$candidate" 'PRAGMA integrity_check;')" = ok

  if [ "$mode" = replica ]; then
    for ext in '' -wal -shm -journal; do
      if [ -e "$db$ext" ]; then mv "$db$ext" "$work/previous/"; fi
    done
    mv "$candidate" "$db"
  else
    if [ -d "$T3/userdata" ]; then mv "$T3/userdata" "$work/previous/"; fi
    mv "$work/stage/userdata" "$T3/userdata"
    if [ "$mode" = nightly ]; then
      if [ -f "$T3/service.env" ]; then mv "$T3/service.env" "$work/previous/"; fi
      if [ -f "$work/stage/service.env" ]; then mv "$work/stage/service.env" "$T3/"; fi
    fi
  fi
  if [ "${start_after_restore:-yes}" = no ] && [ "$mode" = nightly ]; then
    echo 'Nightly copy installed. Services remain stopped for the replica restore.'
    exit 0
  fi
  systemctl --user start kin-server
  if [ "$load" = loaded ] && systemctl --user is-enabled --quiet kin-litestream; then
    systemctl --user start kin-litestream
  fi
  journalctl --user -u kin-server -u kin-litestream -n 50 --no-pager
)
```

Check that the phone reconnects to the same host, recent records match the chosen point, an attachment opens, and the team can read its memory. Check startup reconciliation for missed reminders and webhook tasks. Verify replication separately if enabled. Keep the original until these checks pass.

To roll back, stop and verify both services as above. Move the failed state aside, including any database sidecars. Put back the matching files from `previous/`: the database and its sidecars for a replica restore, the whole `userdata` for a folder restore, and the original `service.env` for a nightly restore if it existed. If the original disk was empty, retry from a known good backup instead. Validate again before starting either service.
