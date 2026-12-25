#!/usr/bin/env bash
# Backs up the Avalon server's state to an encrypted volume and keeps 14 days. Older copies go first,
# so a full volume makes its own room; the newest copy that can be restored always stays.
# Run as the avalon user (avalon-backup.timer does this nightly). Reads the avalon user's
# ~/.t3, resolved from the password database, never the invoking user's.
#
#   backup.sh --dest /mnt/backup/avalon [--user avalon] [--i-know-dest-is-encrypted]
#   backup.sh --dest sftp:<host>:/<folder>
#
# A second kind of destination is a restic repository on another server: restic encrypts the copy here,
# with the password in ~/.config/avalon/backup-password, before it leaves.
#
# Writes avalon-YYYY-MM-DD/userdata/ (all of ~/.t3/userdata except logs and rebuildable
# files, with statev2.sqlite as a consistent snapshot), avalon-YYYY-MM-DD/service.env and files.txt,
# the list restore.sh checks the copy against.
# Each run records its outcome in ~/.t3/userdata/avalon-backup-status.json, which Avalon reads to tell
# the owner when the last good backup is over 36 hours old.
set -euo pipefail

AVALON_USER=avalon
# A host set up before the rename keeps its `kin` account.
if [ "$(id -un)" = kin ]; then AVALON_USER=kin; fi
DEST=""
ASSUME_ENCRYPTED=0
KEEP_DAYS=14

usage() {
  sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dest) DEST="${2:?--dest needs a directory}"; shift ;;
    --user) AVALON_USER="${2:?--user needs a name}"; shift ;;
    --i-know-dest-is-encrypted) ASSUME_ENCRYPTED=1 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

STATUS=""
ERROR=""
# Why no expired copy was removed. A full volume then fails with nothing better to say.
STAYED=""
STAGE=""
die() { ERROR="$*"; echo "backup.sh: $*" >&2; exit 1; }
# A folder without write permission would keep what is in it.
remove() { chmod -R u+rwX "$1" 2>/dev/null || true; rm -rf "$1"; }

# record <exit code>: the outcome as JSON, keeping the last good time across failures.
record() {
  local code="$1" now last_good error
  [ -n "$STATUS" ] || return 0
  now="$(date +%s%3N)"
  if [ "$code" -eq 0 ]; then
    last_good="$now"
  else
    last_good="$(sed -n 's/.*"lastGoodAt":\([0-9][0-9]*\).*/\1/p' "$STATUS" 2>/dev/null || true)"
    [ -n "$ERROR" ] || ERROR="backup.sh exited with status $code.${STAYED:+ $STAYED}"
  fi
  error="${ERROR//\\/\\\\}"
  error="${error//\"/\\\"}"
  error="${error//$'\n'/\\n}"
  error="${error//$'\t'/ }"
  (umask 077 &&
    printf '{"ranAt":%s,"ok":%s,"lastGoodAt":%s,"bytes":%s,"error":"%s"}\n' "$now" \
      "$([ "$code" -eq 0 ] && echo true || echo false)" "${last_good:-null}" "${BYTES:-null}" "$error" \
      >"$STATUS.tmp" && mv -f "$STATUS.tmp" "$STATUS") || echo "backup.sh: couldn't write $STATUS." >&2
}
# Stopped by a signal, bash comes here with status 0, so only the last line may call a run good.
DONE=0
finish() {
  local code=$?
  # Asked to stop again, it still cleans up and says how it went.
  trap '' TERM INT HUP
  if [ "$code" -eq 0 ] && [ "$DONE" -eq 0 ]; then code=1; ERROR="${ERROR:-the backup was stopped before it finished.}"; fi
  if [ -n "$STAGE" ]; then remove "$STAGE" || true; fi
  record "$code"
}
trap finish EXIT

[ -n "$DEST" ] || die "--dest is required."
[ "$(id -un)" = "$AVALON_USER" ] || die "run this as $AVALON_USER, not $(id -un)."
AVALON_HOME="$(getent passwd "$AVALON_USER" | cut -d: -f6)"
[ -n "$AVALON_HOME" ] || die "no home directory for $AVALON_USER."
BASE="$AVALON_HOME/.t3"
USERDATA="$BASE/userdata"
if [ -d "$USERDATA" ]; then STATUS="$USERDATA/avalon-backup-status.json"; fi
DB="$USERDATA/statev2.sqlite"
[ -f "$DB" ] || die "no database at $DB."
REMOTE=""
# How old a stopped run's leftovers must be before they go: younger ones may belong to a run still going.
LEFT_FOR=+1440
if [[ "$DEST" = sftp:* ]]; then
  REMOTE="$DEST"
  PASSWORD_FILE="$AVALON_HOME/.config/avalon/backup-password"
  [ -s "$PASSWORD_FILE" ] || die "no password at $PASSWORD_FILE."
  command -v restic >/dev/null || die "restic isn't installed."
  # The copy is made whole here first, so what leaves is what was checked.
  DEST="$AVALON_HOME/.cache/avalon-backup"
  (umask 077 && mkdir -p "$DEST")
  exec 9>"$DEST/lock"
  flock -n 9 || die "a backup is already running."
  LEFT_FOR=-9999999
fi
away() { restic --repo "$REMOTE" --password-file "$PASSWORD_FILE" --quiet "$@" 9>&-; }
[ -d "$DEST" ] || die "destination $DEST does not exist."
case "$DEST" in *"'"*) die "destination $DEST contains a single quote." ;; esac

mount_target() { findmnt --noheadings --output TARGET --target "$1" 2>/dev/null; }
# The backing device, without a btrfs [subvolume] suffix, so bind mounts and subvolumes match.
mount_device() {
  local source
  source="$(findmnt --noheadings --output SOURCE --target "$1" 2>/dev/null)" || return 1
  echo "${source%%\[*}"
}

if [ -z "$REMOTE" ]; then
  # A destination on avalon's own disk, or an unmounted mountpoint on /, is not a backup.
  DEST_MOUNT="$(mount_target "$DEST")" || die "can't find the filesystem holding $DEST."
  DEST_DEVICE="$(mount_device "$DEST")" || die "can't find the device holding $DEST."
  DATA_DEVICE="$(mount_device "$BASE")" || die "can't find the device holding $BASE."
  if [ "$DEST_DEVICE" = "$DATA_DEVICE" ] || [ "$DEST_MOUNT" = / ]; then
    die "$DEST is on $DEST_DEVICE ($DEST_MOUNT), the same disk as avalon's data or the root filesystem.
Mount the backup volume there first."
  fi
fi

# True when the filesystem holding $1 sits on a LUKS or dm-crypt device.
on_encrypted_volume() {
  local source
  source="$(findmnt --noheadings --output SOURCE --target "$1" 2>/dev/null)" || return 1
  source="${source%%\[*}"
  [ -b "$source" ] || return 1
  lsblk --noheadings --inverse --output TYPE "$source" 2>/dev/null | grep -qx crypt
}

if [ -z "$REMOTE" ] && [ "$ASSUME_ENCRYPTED" -eq 0 ] && ! on_encrypted_volume "$DEST"; then
  die "$DEST is not on a LUKS/dm-crypt volume. The backup holds secrets in plain text.
Use an encrypted destination, or pass --i-know-dest-is-encrypted if it is encrypted another way."
fi

# Until a host from before the rename starts its first renamed build, the table is still kin_*.
is_avalon() {
  [ "$(sqlite3 -readonly "$1" 'SELECT 1 FROM avalon_sql_migrations LIMIT 1;' 2>/dev/null ||
    sqlite3 -readonly "$1" 'SELECT 1 FROM kin_sql_migrations LIMIT 1;' 2>/dev/null)" = 1 ]
}

# files_whole <userdata> <database>: true when every file and memory the database names is there and intact.
files_whole() (
  cd "$1" 2>/dev/null || exit 1
  [ ! -L kin ] && [ ! -L kin/blobs ] || exit 1
  tables="$(sqlite3 -readonly "$2" "SELECT name FROM sqlite_master WHERE type='table' AND name IN (
    'avalon_blob_refs', 'avalon_memory_slots', 'avalon_memory_slot_versions',
    'kin_blob_refs', 'kin_memory_slots', 'kin_memory_slot_versions');")" || exit 1
  refs=""
  for table in $tables; do
    refs+="$(sqlite3 -readonly "$2" "SELECT DISTINCT sha256 FROM $table WHERE sha256 <> '';")"$'\n' || exit 1
  done
  refs="$(printf '%s' "$refs" | sed '/^$/d' | LC_ALL=C sort -u)" || exit 1
  [ -n "$refs" ] || exit 0
  set -o pipefail
  while IFS= read -r hash; do
    [[ "$hash" =~ ^[0-9a-f]{64}$ ]] || exit 1
    dir="kin/blobs/${hash:0:2}"
    [ ! -L "$dir" ] && [ ! -L "$dir/$hash" ] && [ -f "$dir/$hash" ] || exit 1
    printf '%s  %s/%s\n' "$hash" "$dir" "$hash" || exit 1
  done <<<"$refs" | sha256sum -c - >/dev/null 2>&1
)

# Every file of a copy with its size, as restore.sh lists them again to see that none is missing or cut
# short. service.env by name alone: it may be edited in the copy. Keep the two in step.
list_files() {
  (cd "$1" && find userdata -type f -printf '%s %p\n' && { [ ! -f service.env ] || echo service.env; }) | LC_ALL=C sort
}

# refused_for <userdata> <database>: why restore.sh would refuse this copy, its files aside. Nothing when
# it wouldn't. Keep the two in step.
refused_for() (
  cd "$1" 2>/dev/null || { echo "it has no userdata"; exit 0; }
  if [ ! -s statev2.sqlite ] || ! is_avalon "$2"; then echo "it holds no Avalon Flow database"; exit 0; fi
  [ ! -f ../files.txt ] || [ -z "$(LC_ALL=C comm -23 ../files.txt <(list_files ..))" ] ||
    { echo "some of its files are missing or not the size they were"; exit 0; }
  odd="$(find . ! -type f ! -type d -print -quit)" || { echo "its files can't all be read"; exit 0; }
  [ -z "$odd" ] || { echo "it holds a link: $odd"; exit 0; }
  uuid='^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
  id="$(tr -d '\r' <environment-id 2>/dev/null)" && [[ "$id" =~ $uuid ]] && [ "$(wc -l <environment-id)" -le 1 ] ||
    { echo "its environment-id is missing or damaged"; exit 0; }
  sound="$(sqlite3 -readonly "$2" 'PRAGMA integrity_check;' 2>/dev/null)" && [ "$sound" = ok ] ||
    { echo "its database is damaged"; exit 0; }
  loose="$(sqlite3 -readonly "$2" 'PRAGMA foreign_key_check;' 2>/dev/null)" && [ -z "$loose" ] ||
    { echo "its database has rows that point at rows that aren't there"; exit 0; }
)

# good_copy <copy>: true when restore.sh would accept it.
good_copy() {
  [ ! -L "$1" ] && [ ! -L "$1/userdata" ] || return 1
  # Immutable: a finished copy has no write-ahead log, and reading it must not add one.
  local db='file:statev2.sqlite?immutable=1' why
  why="$(refused_for "$1/userdata" "$db")" && [ -z "$why" ] && files_whole "$1/userdata" "$db"
}

# Removes copies past KEEP_DAYS by the date in the name (copied files keep their source mtimes),
# but only ones older than the newest that can be restored. With no such copy, it removes none.
# A newer copy that failed its check stays too: the check itself may have been what failed.
prune_expired() {
  local cutoff item name old newest="" copies=() expired=0
  STAYED=""
  # GNU date on the host; BSD date on macOS.
  cutoff="$(date -d "-$((KEEP_DAYS - 1)) days" +%F 2>/dev/null || date -v "-$((KEEP_DAYS - 1))d" +%F)"
  while IFS= read -r item; do
    [ -d "$item" ] || continue
    copies+=("$item")
    name="$(basename "$item")"
    name="${name#avalon-}"
    if [[ "${name:0:10}" < "$cutoff" ]]; then expired=1; fi
  done < <(printf '%s\n' "$DEST"/avalon-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]* | LC_ALL=C sort -r)
  # Checking a copy reads all of it, so look only when something could go.
  [ "$expired" -eq 1 ] || return 0
  for item in "${copies[@]}"; do
    if [ -z "$newest" ]; then
      if good_copy "$item"; then newest="$item"; continue; fi
    fi
    name="$(basename "$item")"
    name="${name#avalon-}"
    [[ "${name:0:10}" < "$cutoff" ]] || continue
    if [ -z "$newest" ]; then
      STAYED="Expired copies that can't be restored stay until a newer one can be. If the volume is full, move one off it by hand."
      continue
    fi
    # Under a hidden name first, so a stop halfway never leaves part of a copy that looks whole.
    old="$DEST/.$(basename "$item").old"
    { remove "$old" && mv "$item" "$old" && remove "$old"; } ||
      echo "backup.sh: couldn't remove the expired copy $item." >&2
  done
  [ -z "$STAYED" ] || echo "backup.sh: $STAYED" >&2
}

umask 077
DAY="$(date +%F)"
NAME="avalon-$DAY"
# A new server that hasn't been restored yet would put its empty company over the lost one's newest copy.
if [ -n "$REMOTE" ]; then
  # Named by its own day, which is rarely today.
  NEWEST="$(away snapshots --tag avalon-nightly --json 2>/dev/null | grep -oE '/avalon-[0-9]{4}(-[0-9]{2}){2}"' | tail -n1 | tr -d '"' || true)"
  THEIRS="$([ -z "$NEWEST" ] || away dump --tag avalon-nightly latest "$NEWEST/userdata/environment-id" 2>/dev/null || true)"
else
  NEWEST="$(printf '%s\n' "$DEST"/avalon-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] | LC_ALL=C sort | tail -n1)"
  THEIRS="$(cat "$NEWEST/userdata/environment-id" 2>/dev/null || true)"
fi
OURS="$(cat "$USERDATA/environment-id" 2>/dev/null || true)"
if [ -n "$THEIRS" ] && [ -n "$OURS" ] && [ "$THEIRS" != "$OURS" ]; then
  die "the newest copy at ${REMOTE:-$DEST} is another company's (environment-id $THEIRS, this host's is $OURS). To bring that company back here, run restore.sh first. Otherwise give this host a folder of its own."
fi
while IFS= read -r left; do
  remove "$left" || echo "backup.sh: couldn't remove $left, left by a stopped run." >&2
done < <(find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '.avalon-*' -mmin "$LEFT_FOR")
prune_expired
STAGE="$(mktemp -d "$DEST/.$NAME.XXXXXX")"

# The database comes from .backup. Exclude logs and files the server recreates;
# worktrees and caches live outside userdata (apps/server/src/config.ts).
# The server writes while this reads: tar exits 1 for a file that changed or vanished, which
# is accepted on the create side only. The extract side stays strict.
mkdir "$STAGE/$NAME" "$STAGE/$NAME/userdata"
# Take the database first so every upload it names has already landed on disk.
snapshot="$STAGE/$NAME/userdata/statev2.sqlite"
# Inside one read: on its own, .backup starts over whenever the server writes, so on a busy host it never
# finishes. Not VACUUM INTO: Ubuntu 24.04's sqlite3 can't copy a Space's tables with it.
sqlite3 -readonly "$DB" 'BEGIN; SELECT 1 FROM sqlite_schema LIMIT 1;' ".backup '$snapshot'" >/dev/null &&
  sqlite3 "$snapshot" 'PRAGMA journal_mode = DELETE;' >/dev/null ||
  die "couldn't copy the database to $DEST. Is the volume full? The journal has sqlite3's own words."
is_avalon "$snapshot" ||
  die "backup does not contain an Avalon Flow database."
[ "$(sqlite3 -readonly "$snapshot" 'PRAGMA quick_check;')" = ok ] ||
  die "backup failed its integrity check."

{
  tar -C "$USERDATA" --anchored --warning=no-file-changed --warning=no-file-removed \
    --exclude=./statev2.sqlite --exclude=./statev2.sqlite-wal --exclude=./statev2.sqlite-shm \
    --exclude=./statev2.sqlite-journal --exclude=./logs --exclude=./worktrees \
    --exclude=./browser-artifacts --exclude=./server-runtime.json \
    --exclude=./speech --exclude=./server-browser --exclude=./triage --exclude=./antigravity-tmp \
    --exclude='./server-owner.sqlite*' --exclude='./usage-scan-cache*' \
    --exclude='./avalon-backup-status.json*' --exclude=./outside-media-cache \
    --exclude='./statev2.sqlite.failed-*' \
    --exclude='./statev2.sqlite.after-move-*' \
    -cf - . || [ $? -eq 1 ]
} | tar -C "$STAGE/$NAME/userdata" -xpf -
# So the links below can be taken out, and the copy itself later.
chmod -R u+rwX "$STAGE"

# restore.sh takes no links. The server makes its own under providers/ again, and deep down they come
# from what agents install in their folders. One near the top stands for files this copy doesn't have,
# such as an attachments folder moved to another disk, so it stays and refused_for names it.
find "$STAGE/$NAME/userdata" ! -type f ! -type d \
  \( ! -type l -o -path "$STAGE/$NAME/userdata/providers/*" -o -path "$STAGE/$NAME/userdata/*/*/*" \) \
  -printf 'Left out userdata/%P\n' -delete

# Trash expiry or erasure can race the archive. Check the snapshot's content-addressed files
# and memory against the staged bytes, not the live store, before replacing the last good run.
files_whole "$STAGE/$NAME/userdata" statev2.sqlite ||
  die "A file or memory blob in the backup is missing or damaged. Check the live store and retry."
if [ -f "$BASE/service.env" ]; then
  cp -p "$BASE/service.env" "$STAGE/$NAME/service.env"
fi
list_files "$STAGE/$NAME" >"$STAGE/files.txt"
mv "$STAGE/files.txt" "$STAGE/$NAME/files.txt"

if [ -n "$REMOTE" ]; then
  REFUSED="$(refused_for "$STAGE/$NAME/userdata" statev2.sqlite)"
  TAG=avalon-nightly
  [ -z "$REFUSED" ] || TAG=avalon-refused
  BYTES="$(du -sb "$STAGE/$NAME" | cut -f1)"
  away unlock || true
  # One restore.sh won't take is kept under another tag, so it never pushes out a good one.
  (cd "$STAGE" && away backup --tag "$TAG" "$NAME") ||
    die "couldn't send the copy to $REMOTE."
  [ -z "$REFUSED" ] || die "today's copy is at $REMOTE, but restore.sh won't take it: $REFUSED."
  # Counted in days that have a copy, so while backups fail nothing goes.
  away forget --tag avalon-nightly --tag avalon-refused --group-by tags --keep-daily "$KEEP_DAYS" --prune ||
    die "couldn't remove expired copies at $REMOTE."
  # Each run reads another part back, so all of it is read within the days a copy is kept.
  away check --read-data-subset "$((10#$(date +%j) % KEEP_DAYS + 1))/$KEEP_DAYS" ||
    die "the copies at $REMOTE didn't pass their check."
  DONE=1
  echo "Backed up $USERDATA to $REMOTE"
  exit 0
fi

PREVIOUS="$DEST/$NAME.previous"
# A run stopped during the moves below left today's earlier copy under its other name.
if [ -e "$PREVIOUS" ] && { [ ! -e "$DEST/$NAME" ] || { good_copy "$PREVIOUS" && ! good_copy "$DEST/$NAME"; }; }; then
  [ ! -e "$DEST/$NAME" ] || mv -T "$DEST/$NAME" "$STAGE/damaged"
  mv -T "$PREVIOUS" "$DEST/$NAME"
fi
REFUSED="$(refused_for "$STAGE/$NAME/userdata" statev2.sqlite)"
[ -z "$REFUSED" ] || [ ! -e "$DEST/$NAME" ] ||
  die "restore.sh won't take the new copy: $REFUSED. Today's earlier one stays."
chmod -R go-rwx "$STAGE"
# The copy may still be in memory only; the one it replaces goes after this.
sync -f "$STAGE"
# Today's earlier copy steps aside under a name prune_expired and people can see, so stopping at any
# point here leaves a whole copy.
if [ -e "$DEST/$NAME" ]; then
  [ ! -e "$PREVIOUS" ] || mv -T "$PREVIOUS" "$STAGE/older"
  mv -T "$DEST/$NAME" "$PREVIOUS"
fi
if ! mv -T "$STAGE/$NAME" "$DEST/$NAME"; then
  [ ! -e "$PREVIOUS" ] || mv -T "$PREVIOUS" "$DEST/$NAME" || die "couldn't put the new copy in place. The earlier one is $PREVIOUS."
  die "couldn't put the new copy in place."
fi
[ ! -e "$PREVIOUS" ] || mv -T "$PREVIOUS" "$STAGE/previous"
BYTES="$(du -sb "$DEST/$NAME" | cut -f1)"

prune_expired

sync -f "$DEST"
# Better than no copy today, so it stays; but nobody should count on it.
[ -z "$REFUSED" ] || die "today's copy is in $DEST/$NAME, but restore.sh won't take it: $REFUSED."
DONE=1
echo "Backed up $USERDATA to $DEST/$NAME"
