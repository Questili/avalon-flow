// oxlint-disable effecttsgo/node-builtin-import -- Sources the real host script in bash against a throwaway home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const SCRIPT = NodePath.resolve(import.meta.dirname, "../ops/avalon/host/update.sh");

// A fake host: systemctl, curl, sudo and sleep are stubs, the "server" migrates the real SQLite
// database when it starts on the new build, and everything lives in a temporary $HOME.
const HARNESS = String.raw`
set -u
mkdir -p "$HOME/.t3/userdata" "$HOME/avalon-builds"
build() { # build <name> <avalon migration head> [its units, else all of them]
  local dir="$HOME/avalon-builds/$1" head="$2" unit
  shift 2
  [ $# -gt 0 ] || set -- avalon-server.service avalon-backup.service avalon-backup.timer avalon-temp-clean.service avalon-temp-clean.timer
  mkdir -p "$dir/apps/server/dist" "$dir/apps/server/src/persistence/Migrations" \
    "$dir/apps/server/src/avalon/persistence/migrations" "$dir/ops/avalon/host"
  touch "$dir/apps/server/dist/bin.mjs" "$dir/apps/server/src/persistence/Migrations/080_Last.ts" \
    "$dir/apps/server/src/avalon/persistence/migrations/K$head"_Last.ts
  for unit in "$@"; do echo "$unit" >"$dir/ops/avalon/host/$unit"; done
  echo "$dir"
}
sqlite3 "$HOME/.t3/userdata/statev2.sqlite" "CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT);
  CREATE TABLE avalon_sql_migrations (migration_id INTEGER, name TEXT);
  INSERT INTO effect_sql_migrations VALUES (80, 'Last'); INSERT INTO avalon_sql_migrations VALUES (148, 'Last');
  CREATE TABLE notes (body TEXT); INSERT INTO notes VALUES ('before the update');"
# Built before the hourly temp clean existed: a rollback to it must still install its units.
OLD="$(build old 148 avalon-server.service avalon-backup.service avalon-backup.timer)"
ln -s "$OLD" "$HOME/avalon-current"
source "$SCRIPT"
if ! command -v flock >/dev/null; then
  # macOS has flock(2), but no util-linux command.
  flock() { python3 -c 'import fcntl, sys; fcntl.flock(int(sys.argv[1]), fcntl.LOCK_EX | fcntl.LOCK_NB)' "$2" 2>/dev/null; }
  export -f flock
fi
REPO="$HOME/t3code"
SERVER_STATE=active
SERVER_STOPPED=0
STOP_ATTEMPT=0
FAIL_STOP=0
STUCK_STOP=0
STOP_STATE=inactive
STOP_PID=0
SERVER_MIGRATES=1
SERVER_ANSWERS=1
LITESTREAM_STATE=inactive
LITESTREAM_ENABLED=0
LITESTREAM_STOP_FAIL=0
LITESTREAM_STAYS_STATE=""
SERVER_ENABLED=1
BACKUP_TIMER_ENABLED=1
systemctl() {
  echo "systemctl $*" >>"$HOME/calls"
  case "$*" in
    *"-P ActiveState avalon-litestream"*) echo "$LITESTREAM_STATE" ;;
    *"-P ActiveState avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo "$STOP_STATE"; else echo "$SERVER_STATE"; fi ;;
    *"-P MainPID avalon-server"*) if [ "$SERVER_STOPPED" = 1 ]; then echo "$STOP_PID"; else echo 123; fi ;;
    *"-P LoadState avalon-server"*) if [ -z "$OLD" ]; then echo not-found; else echo loaded; fi ;;
    *"stop avalon-server"*)
      STOP_ATTEMPT=$((STOP_ATTEMPT+1))
      if [ "$FAIL_STOP" = "$STOP_ATTEMPT" ]; then return 1; fi
      if [ "$STUCK_STOP" != "$STOP_ATTEMPT" ]; then SERVER_STOPPED=1; fi ;;
    *"-P NRestarts"*) echo 0 ;;
    "--system cat"*) return 1 ;;
    *"--user cat avalon-litestream"*) [ "$LITESTREAM_STATE" != "inactive" ] || [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"is-active --quiet avalon-litestream"*) [ "$LITESTREAM_STATE" = "active" ] ;;
    *"is-enabled --quiet avalon-litestream"*) [ "$LITESTREAM_ENABLED" = 1 ] ;;
    *"is-enabled --quiet avalon-server"*) [ "$SERVER_ENABLED" = 1 ] ;;
    *"is-enabled --quiet avalon-backup.timer"*) [ "$BACKUP_TIMER_ENABLED" = 1 ] ;;
    *"stop avalon-litestream"*)
      if [ "$LITESTREAM_STOP_FAIL" = 1 ]; then return 1; fi
      if [ -n "$LITESTREAM_STAYS_STATE" ]; then
        LITESTREAM_STATE="$LITESTREAM_STAYS_STATE"
      else
        LITESTREAM_STATE="inactive"
      fi ;;
    *"restart avalon-server"* | *"start avalon-server"*)
      SERVER_STOPPED=0
      if [ "$(readlink "$CURRENT")" = "$NEW" ] && [ "$SERVER_MIGRATES" = 1 ]; then
        sqlite3 "$DB" "INSERT INTO avalon_sql_migrations VALUES (149, 'New'); INSERT INTO notes VALUES ('by the new build');"
      fi ;;
  esac
}
curl() { [ "$SERVER_ANSWERS" = 1 ]; }
sleep() { :; }
sudo() { :; }
# No real worktrees here, so removing one fails and the script falls back to rm -rf.
git() { case "$*" in *"worktree remove"*) return 1 ;; esac; }
# GNU mv -T on the host; macOS mv has no -T.
mv() { if [ "$1" = -T ]; then python3 -c 'import os, sys; os.replace(sys.argv[1], sys.argv[2])' "$2" "$3"; else command mv "$@"; fi; }
heads() { sqlite3 "$DB" "SELECT max(migration_id) FROM avalon_sql_migrations;"; }
# The temporary disk's real free space decides nothing here; the space test sets its own.
SPACE_HEADROOM=0
`;

function onFakeHost(program: string) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-update-"));
  try {
    const { stdout, stderr } = NodeChildProcess.spawnSync(
      "bash",
      ["-c", `${HARNESS}\n${program}`, "bash"],
      { encoding: "utf8", env: { ...process.env, HOME: home, SCRIPT, LC_ALL: "C" } },
    );
    return { out: stdout.trim().split("\n"), said: stderr };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}

const deploy = `(set -euo pipefail; deploy "$(printf 'b%.0s' {1..40})" "$NEW" "$OLD" 24.13.1); echo "status $?"`;

const publicHost = String.raw`
source "$(dirname "$SCRIPT")/public-address.sh" || exit 1
SITE="$HOME/sites/avalon"
LIVE="$HOME/live"
WEBROOT="$HOME/webroot"
systemctl() {
  case "$*" in
    "is-active --quiet nginx") [ ! -f "$HOME/nginx-stopped" ] ;;
    "is-enabled --quiet certbot.timer"|"is-active --quiet certbot.timer") return 0 ;;
    *) echo "systemctl $*" >>"$HOME/calls" ;;
  esac
}
mkdir -p "$HOME/sites"
id() { echo 0; }
PROC_DIR="$HOME/proc"
mkdir -p "$PROC_DIR/123"
as_avalon() {
  case "$*" in
    "systemctl --user show -P MainPID avalon-server") echo 123 ;;
    "systemctl --user is-active --quiet avalon-server") [ ! -f "$HOME/avalon-stopped" ] ;;
    "systemctl --user restart avalon-server")
      "$@"
      if [ -f "$HOME/fail" ]; then return 1; fi
      rm -f "$HOME/avalon-stopped"
      if [ ! -f "$HOME/stale" ]; then printf 'OTHER=private\0AVALON_PUBLIC_URL=https://h01.example.org\0' >"$PROC_DIR/123/environ"; fi ;;
    *) "$@" ;;
  esac
}
getent() { echo "192.0.2.1 STREAM h01.example.org"; }
ip() { echo "2: eth0 inet 10.0.0.5/24 scope global"; }
ss() { echo "LISTEN 0 511 127.0.0.1:3773 0.0.0.0:*"; }
dpkg-query() { echo 'install ok installed'; }
apt-get() { exit 90; }
nginx() { echo nginx >>"$HOME/calls"; }
certbot() {
  echo "certbot $*" >>"$HOME/calls"
  cat "$SITE" >"$HOME/challenge"
  mkdir -p "$LIVE/h01.example.org-staging"
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=h01.example.org \
    -keyout "$LIVE/key.pem" -out "$LIVE/h01.example.org-staging/fullchain.pem" 2>/dev/null
  openssl pkey -in "$LIVE/key.pem" -pubout -outform DER | openssl dgst -sha256 -binary | openssl base64 -A >"$HOME/pin"
}
curl() {
  local url
  for url do :; done
  if [[ "$url" = https:* ]]; then
    [[ "$*" = *"--insecure --pinnedpubkey sha256//$(cat "$HOME/pin") "* ]] || return 1
  fi
  case "$*" in
    *acme-challenge/*)
      case "$*" in
        *"h01.example.org:80:192.0.2.1"*) cat "$WEBROOT/.well-known/acme-challenge/$(basename "$url")" ;;
        *) echo "wrong server" ;;
      esac ;;
    *oauth-authorization-server*)
      [[ "$*" = *"X-Forwarded-For: 127.0.0.1"* && "$*" = *"X-Forwarded-Proto: http"* ]] || return 1
      echo '{"issuer":"https://h01.example.org"}' ;;
    *t3/environment*) [ ! -f "$HOME/avalon-stopped" ] || return 1; echo '{"environmentId":"fake"}' ;;
    *) echo "308 https://h01.example.org/" ;;
  esac
}
publish() { (public_main h01.example.org --staging --email ops@example.org); echo "status $?"; }
`;

describe("a host set up under the name Kin", () => {
  // It needs the host's own GNU mv and sed.
  const onLinux = it.skipIf(HostProcess.Platform.defaultValue() !== "linux");
  it("moves only the default Android push key path and keeps explicit settings on retry", () => {
    const { out, said } = onFakeHost(String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"
cd "$HOME"
for entry in \
  'export KIN_FCM_SERVICE_ACCOUNT_FILE="/home/kin/.config/kin/fcm-service-account.json"' \
  'KIN_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/other.json' \
  'AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/fcm-service-account.json' \
  'AVALON_FCM_SERVICE_ACCOUNT_FILE=/srv/push.json'; do
  echo "$entry" >service.env
  if [[ "$entry" == *"/srv/"* ]]; then echo KIN_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/fcm-service-account.json >>service.env; fi
  add_names service.env
  add_names service.env
  sed -n 's/^AVALON_FCM_SERVICE_ACCOUNT_FILE=//p' service.env
done`);
    expect(out, said).toEqual([
      '"/home/kin/.config/avalon/fcm-service-account.json"',
      "/home/kin/.config/kin/other.json",
      "/home/kin/.config/avalon/fcm-service-account.json",
      "/srv/push.json",
    ]);
  });

  onLinux("adopt-kin-host.sh moves its files once and keeps the running build", () => {
    const { out, said } = onFakeHost(String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"
unset -f git mv
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
rm -rf "$HOME/avalon-builds" "$HOME/avalon-current"
git init -q -b main "$HOME/origin" && git -C "$HOME/origin" commit -q --allow-empty -m old
git clone -q "$HOME/origin" "$HOME/t3code" && git -C "$HOME/t3code" branch -m kin
mkdir -p "$HOME/origin/ops/avalon/host" && cp "$SCRIPT" "$HOME/origin/ops/avalon/host/"
git -C "$HOME/origin" add . && git -C "$HOME/origin" commit -q -m renamed
release="$(git -C "$HOME/origin" rev-parse HEAD)"
cd "$HOME"
mkdir -p .config/kin .config/systemd/user .local/bin .t3/kin-tools/bin .t3/userdata/kin/blobs kin-builds/old kin-update-backups
ln -s "$HOME/kin-builds/old" kin-current
printf 'KIN_NODE_VERSION=24.13.1\nKIN_REPO=%s\n' "$HOME/t3code" >.config/kin/kin-server.env
mkdir -p drive/kin-2026-12-01 && printf 'export KIN_BACKUP_DEST="%s"' "$HOME/drive" >.config/kin/backup.env
echo '{}' >.config/kin/fcm-service-account.json
printf 'KIN_PUBLIC_URL=https://h01.example.org\nKIN_SET=old\nAVALON_SET=new\nOTHER=1\n' >.t3/service.env
echo KIN_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/fcm-service-account.json >>.t3/service.env
echo '{}' >.t3/userdata/kin-backup-status.json
touch .config/systemd/user/kin-server.service .config/systemd/user/kin-backup.timer .local/bin/kin
systemctl() { case "$*" in *"show -P MainPID"*) echo 0 ;; *) echo "$*" >>"$HOME/calls" ;; esac; }
adopt_home() { stop_home; rename_home; }
(set -euo pipefail; adopt_clone "$release"; check_home "$release" 0a1b2c3d) || echo "not rehearsed"
mkdir .config/avalon && touch .config/avalon/avalon-server.env avalon-update-backups
mkdir -p "avalon-builds/$release/apps/server/dist" && touch "avalon-builds/$release/apps/server/dist/.built"
echo 0a1b2c3d >"avalon-builds/$release/.rehearsed"
(set -euo pipefail; check_home "$release" 0a1b2c3d) || echo "two of the same"
rm -r .config/avalon avalon-update-backups avalon-builds
touch calls; grep -c ' stop ' calls || true
(set -euo pipefail; old_again_home) && echo "runs as before"
(set -euo pipefail; adopt_home) || echo "failed"
(set -euo pipefail; adopt_clone "$release"; adopt_home) || echo "failed again"
(set -euo pipefail; old_again_home) || echo "no way to the old names any more"
echo "$(git -C t3code branch --show-current) $([ "$(git -C t3code rev-parse HEAD)" = "$release" ] && echo at the release)"
echo "current $(basename "$(readlink avalon-current)"), tools $(readlink .t3/kin-tools)"
ls -d avalon-update-backups .t3/avalon-tools/bin .t3/userdata/avalon-backup-status.json .t3/userdata/kin/blobs
ls -A .config/avalon .local/bin .config/systemd/user | tr '\n' ' '; echo
tr '\n' ' ' <.config/avalon/avalon-server.env | sed "s#$HOME#~#"; echo
tr '\n' ' ' <.config/avalon/backup.env | sed "s#$HOME#~#g"; echo; ls drive
fcm="$(sed -n 's|^AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/kin/||p' .t3/service.env)"
[ -f "$fcm" ] && echo "push key at $fcm"
tr '\n' ' ' <.t3/service.env; echo
grep -c '^Environment=.*KIN_' .config/systemd/user/avalon-server.service.d/kin.conf
grep -c 'disable kin-server.service' calls
(set -euo pipefail; new_runs_home) || echo "not updated yet"
mkdir -p "avalon-builds/$release" && ln -sfn "$HOME/avalon-builds/$release" avalon-current
(set -euo pipefail; finish_home) || echo "failed to finish"
tr '\n' ' ' <.t3/service.env; tr '\n' ' ' <.config/avalon/backup.env | sed "s#$HOME#~#g"; echo
ls -d kin-builds .t3/kin-tools .config/systemd/user/avalon-server.service.d/kin.conf 2>/dev/null || echo "old build gone"
tail -n1 calls`);
    expect(out, said).toEqual([
      "not rehearsed",
      "two of the same",
      "0",
      "runs as before",
      "no way to the old names any more",
      "main at the release",
      "current old, tools avalon-tools",
      ".t3/avalon-tools/bin",
      ".t3/userdata/avalon-backup-status.json",
      ".t3/userdata/kin/blobs",
      "avalon-update-backups",
      ".config/avalon: avalon-server.env backup.env fcm-service-account.json  .config/systemd/user: avalon-server.service.d  .local/bin: ",
      "AVALON_NODE_VERSION=24.13.1 AVALON_REPO=~/t3code ",
      'export KIN_BACKUP_DEST="~/drive" AVALON_BACKUP_DEST="~/drive" ',
      "avalon-2026-12-01",
      "push key at .config/avalon/fcm-service-account.json",
      "KIN_PUBLIC_URL=https://h01.example.org KIN_SET=old AVALON_SET=new OTHER=1 KIN_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/kin/fcm-service-account.json AVALON_PUBLIC_URL=https://h01.example.org AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/avalon/fcm-service-account.json ",
      "4",
      "2",
      "not updated yet",
      'AVALON_SET=new OTHER=1 AVALON_PUBLIC_URL=https://h01.example.org AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/kin/.config/avalon/fcm-service-account.json AVALON_BACKUP_DEST="~/drive" ',
      "old build gone",
      "--user daemon-reload",
    ]);
  });

  // The whole script, with stand-ins for root's own steps and for what update.sh does in them.
  const ROAD = String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"; set +e
unset -f git mv sleep
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
export HOST="$HOME/a host" && mkdir "$HOST" && cd "$HOST"
OLD_AGENT="$HOST/kin-agent" NEW_AGENT="$HOST/avalon-agent" LOCK="$HOST/lock" LOG="$HOST/log" SCRIPT_DIR="$HOST/ops"
OLD="$OLD_AGENT/work" NEW="$NEW_AGENT/work" ACCOUNT=kin SPACE_HEADROOM=0
mkdir -p home/kin-builds/old home/.config/{kin,systemd/user} home/.t3 "$OLD" "$NEW" ops home/avalon-builds
git init -q ops && printf '#!/bin/sh\nexit 0\n' >ops/setup.sh && chmod +x ops/setup.sh
git -C ops add . && git -C ops commit -qm release && RELEASE="$(git -C ops rev-parse HEAD)"
ln -s "$HOST/home/kin-builds/old" home/kin-current; touch home/.config/kin/kin-server.env home/.t3/.kin-state.lock
touch home/.config/systemd/user/{kin-server.service,kin-backup.timer,avalon-server.service}
echo server >on; echo kin-backup.timer >>on; : >calls
id() { case "$*" in -u) echo 0 ;; "-u kin") echo 1000 ;; *) return 1 ;; esac; }
getent() { echo "kin:x:1000:1000::$HOST/home:/bin/bash"; }
in_home() { shift; (export HOME="$HOST/home"; set -euo pipefail; "$@"); }
runuser() { shift 3; "$@"; }
rm() { local a mine=(); for a; do case "$a" in "$HOST"/* | [!/]*) mine+=("$a"); [ ! -d "$a" ] || chmod -R u+w "$a" ;; esac; done; command rm "${"$"}{mine[@]}"; }
systemctl() {
  local unit="${"$"}{*: -1}"; unit="${"$"}{unit%.service}"; unit="${"$"}{unit/#*-server/server}"
  case "$*" in
    *"show -P MainPID"*) if grep -qx "$unit" "$HOST/on"; then echo 7; else echo 0; fi ;;
    *is-active*) grep -qx "$unit" "$HOST/on" ;;
    *is-enabled*) [[ "$unit" = server || "$unit" = kin-backup.timer ]] ;;
    *" cat "*) [ -e "$HOME/.config/systemd/user/${"$"}{*: -1}" ] ;;
    *" start "* | *" stop "*)
      echo "${"$"}{*: -2}" >>"$HOST/calls"
      { grep -vx "$unit" "$HOST/on" || true; } >"$HOST/on.new"; case "$*" in *" start "*) echo "$unit" >>"$HOST/on.new" ;; esac
      command mv "$HOST/on.new" "$HOST/on" ;;
  esac
}
adopt_clone() { git init -q "$HOME/t3code"; mkdir -p "$HOME/t3code/ops/avalon/host" && cp "$SCRIPT" "$HOME/t3code/ops/avalon/host/"; }
CODE=0a1b2c3d
run_update() {
  local build="$HOME/avalon-builds/$RELEASE"
  find "$HOME" -maxdepth 0 >/dev/null || return 1
  case "${"$"}{2:-}" in
    --rehearse) mkdir -p "$build/apps/server/dist"; touch "$build/apps/server/dist/.built"; echo "$CODE" >"$build/.rehearsed"; echo "the list, $CODE" ;;
    --agreed) [ ! -e "$HOST/broken" ] || return 1; ln -sfn "$build" "$HOME/avalon-current"; systemctl --user start avalon-server ;;
  esac
}
# From a folder the account can't enter, like root's own. GNU find fails there.
run() { mkdir shut; (cd shut; chmod 0 .; set -euo pipefail; main "$@") >said 2>&1; echo "$* status $?"; rmdir shut; cat said >&2; }
undo() { ln -sfn "$HOST/home/kin-builds/old" home/avalon-current; }
wrote() { mkdir -p "$1/$2"; echo "$3" >"$1/$2/plan.md"; }
plans() { (cd "$NEW" && find . -type f -printf '%P\n' | LC_ALL=C sort | while read -r f; do printf '%s:' "$f"; cat "$f"; done | tr '\n' ' '); echo; }
`;

  onLinux(
    "adopt-kin-host.sh stops nothing until all is ready, and switches on what it stopped",
    () => {
      const { out, said } = onFakeHost(`${ROAD}
state() { echo "$(LC_ALL=C sort on | tr '\\n' ' ')old names $([ -L home/kin-current ] && echo yes || echo no)"; }
run; run --agreed; run --agreed "$CODE"
run --rehearse
(exec 9>"$LOCK"; flock 9; run --rehearse)
CODE=ffffffff; run --agreed 0a1b2c3d; tail -n2 said | head -n1; grep -c stop calls; CODE=0a1b2c3d; run --rehearse
echo kin-backup >>on; run --agreed "$CODE"; state; tail -n1 said
sed -i /^kin-backup$/d on
wrote "$OLD" agent 1
(SPACE_HEADROOM=$((1 << 60)); run --agreed "$CODE"); state
# The first copy is there; what is written after it no longer fits.
systemctl_real="$(declare -f systemctl)"; eval "systemctl_was\${systemctl_real#systemctl}"
systemctl() { systemctl_was "$@" || return; case "$*" in *"stop kin-server"*) wrote "$OLD" agent 2; touch "$HOST/full" ;; esac; }
df() { command df "$@" | if [ -e "$HOST/full" ]; then awk '{ print $1, $2, $3, 0 }'; else cat; fi; }
run --agreed "$CODE"; state; tail -n1 said
command rm "$HOST/full"; unset -f df
touch broken; run --agreed "$CODE"; state; tail -n1 said
command rm broken; run --agreed "$CODE"; state; plans; run --agreed "$CODE"`);
      expect(out, said).toEqual([
        "status 1",
        "--agreed status 1",
        "--agreed 0a1b2c3d status 1",
        "--rehearse status 0",
        "--rehearse status 1",
        "--agreed 0a1b2c3d status 1",
        "the list, ffffffff",
        "0",
        "--rehearse status 0",
        "--agreed 0a1b2c3d status 1",
        "kin-backup kin-backup.timer server old names yes",
        "adopt-kin-host.sh: the move didn't start. No file moved, and what this stopped is on again. Put right what is said above, then run the same command again.",
        "--agreed 0a1b2c3d status 1",
        "kin-backup.timer server old names yes",
        "--agreed 0a1b2c3d status 1",
        "kin-backup.timer server old names yes",
        "adopt-kin-host.sh: the agents' files couldn't all be copied. No file moved, and what this stopped is on again. Put right what is said above, then run the same command again.",
        "--agreed 0a1b2c3d status 1",
        "server old names no",
        "adopt-kin-host.sh: the update didn't finish. The server runs again. Put right what is said above, then run the same command again.",
        "--agreed 0a1b2c3d status 0",
        "server old names no",
        "agent/plan.md:2 ",
        "--agreed 0a1b2c3d status 0",
      ]);
      expect(said).toContain("this script is running already");
      expect(said).toContain("not enough disk space for the agents' files");
    },
  );

  onLinux(
    "adopt-kin-host.sh keeps every file sandboxed agents wrote, there, back and there again",
    () => {
      const { out, said } = onFakeHost(`${ROAD}
for name in quiet busy both; do wrote "$OLD" "$name" 1; done
mkdir -p "$OLD/both/cache" && touch "$OLD/both/cache/x" && chmod 555 "$OLD/both/cache"
mkdir "$HOST/secret" && echo secret >"$HOST/secret/key" && ln -s "$HOST/secret" "$OLD/link" && ln -s "$HOST/secret" "$OLD/both/link"
run --rehearse; run --agreed "$CODE"; plans
[ -L "$NEW/both/link" ] && [ ! -e "$NEW/link" ] && echo "links stay links"
# Each side goes on after the move is undone. A folder only the new agents wrote in stays as it is.
wrote "$NEW" both 2new; wrote "$NEW" quiet 2new; wrote "$NEW" fresh 1new; undo
wrote "$OLD" both 2old; wrote "$OLD" busy 2old; wrote "$OLD" late 1old
# A link where a folder belongs is never written through.
ln -s "$HOST/secret" "$NEW/late"; ln -s "$HOST/secret" "$NEW/.old-busy"; ln -s "$HOST/secret" "$NEW/.ready-both"
run --agreed "$CODE"; plans; ls "$HOST/secret"; command rm "$NEW"/not-a-folder-*
undo; wrote "$OLD" both 3old; run --agreed "$CODE"; plans
undo; wrote "$NEW" both 4new; wrote "$OLD" both 4old
# Cut off with the folder away and its copy not in place yet.
eval "put_whole$(declare -f put_work | sed 1s/put_work//)"; put_work() { exit 1; }
run --agreed "$CODE"; ls "$NEW" | tr '\\n' ' '; echo; put_work() { put_whole "$@"; }
run --agreed "$CODE"; plans
# Nothing should write here now. If something did, it is kept, and the new agents' files stay on top.
wrote "$OLD" busy 5old; wrote "$OLD" later 1old
command mv "$NEW" "$NEW.away"; run --finish; ls "$OLD" | wc -l; ls home/kin-builds; command mv "$NEW.away" "$NEW"
run --finish; plans; ls -d "$OLD_AGENT"* home/kin-builds 2>/dev/null || echo "old sandbox and builds gone"
run --finish
chmod -R u+w "$HOST"`);
      // An empty file has nothing after its colon.
      const both = (at: string, plan: string) => `both/${at}cache/x:both/${at}plan.md:${plan}`;
      const undone = "from-the-undone-move/";
      expect(
        out.map((line) => line.trim()),
        said,
      ).toEqual([
        "--rehearse status 0",
        "--agreed 0a1b2c3d status 0",
        `${both("", "1")} busy/plan.md:1 quiet/plan.md:1`,
        "links stay links",
        "--agreed 0a1b2c3d status 0",
        `both/cache/x:${both(undone, "2new")} both/plan.md:2old busy/plan.md:2old fresh/plan.md:1new late/plan.md:1old quiet/plan.md:2new`,
        "key",
        "--agreed 0a1b2c3d status 0",
        `both/cache/x:${both(undone, "2new")} both/plan.md:3old busy/plan.md:2old fresh/plan.md:1new late/plan.md:1old quiet/plan.md:2new`,
        "--agreed 0a1b2c3d status 1",
        "busy fresh late quiet",
        "--agreed 0a1b2c3d status 0",
        `both/cache/x:both/${undone}cache/x:${both(undone + undone, "2new")} both/${undone}plan.md:4new both/plan.md:4old busy/plan.md:2old fresh/plan.md:1new late/plan.md:1old quiet/plan.md:2new`,
        "--finish status 1",
        "6",
        "old",
        "--finish status 0",
        `both/cache/x:both/${undone}cache/x:${both(undone + undone, "2new")} both/${undone}plan.md:4new both/plan.md:4old busy/from-before-the-move/plan.md:5old busy/plan.md:2old fresh/plan.md:1new late/plan.md:1old later/plan.md:1old quiet/plan.md:2new`,
        "old sandbox and builds gone",
        "--finish status 0",
      ]);
    },
  );

  it("update-kin-host.sh deploys a fix from its branch, and never a renamed build", () => {
    const { out, said } = onFakeHost(String.raw`
unset -f git mv
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
cd "$HOME"
at() { git -C origin rev-parse "$1"; }
git init -q -b main origin && mkdir -p origin/ops/kin/host
# Stands in for the old updater: only origin/main counts, and it hands over to a changed copy.
cat >origin/ops/kin/host/update.sh <<'OLD'
fetch_deploy_ref() { echo refs/remotes/origin/main; }
main() { echo "$COPY copy deploys $(git -C "$KIN_REPO" log -1 --format=%s "$1") from $(fetch_deploy_ref)"; }
COPY=old
OLD
git -C origin add -A && git -C origin commit -qm last-kin
git clone -q origin t3code && ln -s builds/old kin-current
git -C origin checkout -qb fix && echo COPY=fixed >>origin/ops/kin/host/update.sh && git -C origin commit -qam fix
git -C origin checkout -q main && git -C origin mv ops/kin ops/avalon && git -C origin commit -qm renamed
run() { bash "$(dirname "$SCRIPT")/update-kin-host.sh" "$@" 2>&1 | grep -E 'copy deploys|Nothing changed' | sed -E "s/[0-9a-f]{40}/<sha>/"; git -C t3code log -1 --format=%s; }
run main "$(at main)"
run fix "$(at main)"
run fix "$(at fix)"
# A rehearsal of the move brought the clone to the release; then another fix is needed.
git -C origin checkout -q fix && git -C origin commit -q --allow-empty -m fix-2 && git -C origin checkout -q main
git -C t3code fetch -q && git -C t3code reset -q --hard origin/main
run fix "$(at fix)"
# And the move leaves that fix's branch again, but not for commits that are only here.
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"; set +e
adopt() { (set -euo pipefail; adopt_clone "$(at main)") 2>&1 | sed -E "s/[0-9a-f]{12}/<sha>/g"; git -C t3code log -1 --format=%s; }
adopt
git -C t3code reset -q --hard origin/fix && git -C t3code commit -q --allow-empty -m mine; adopt | tail -n2
rm kin-current; run fix "$(at fix)"`);
    expect(out, said).toEqual([
      "update-kin-host.sh: <sha> is a build from after the rename. Move the host first (adopt-kin-host.sh). Nothing changed.",
      "last-kin",
      "update-kin-host.sh: <sha> is not on origin/fix. Nothing changed.",
      "last-kin",
      "fixed copy deploys fix from refs/remotes/origin/fix",
      "fix",
      "fixed copy deploys fix-2 from refs/remotes/origin/fix",
      "fix-2",
      "adopt-kin-host.sh: this host runs an urgent fix (<sha>) from its own branch. Check that <sha> has that fix too.",
      "renamed",
      expect.stringContaining("has commits that aren't on origin. Nothing changed."),
      "mine",
      "update-kin-host.sh: This host has moved, or isn't one from before the rename; use ~/t3code/ops/avalon/host/update.sh. Nothing changed.",
      "mine",
    ]);
  });

  it("update.sh reads and restores a database that still has the kin tables", () => {
    const { out, said } = onFakeHost(String.raw`
sqlite3 "$DB" "ALTER TABLE avalon_sql_migrations RENAME TO kin_sql_migrations;
  CREATE TABLE kin_wakeups (status TEXT); INSERT INTO kin_wakeups VALUES ('running');
  CREATE TABLE kin_dream_runs (status TEXT);"
db_heads
running_work
backup_db new && echo "backed up"
sqlite3 "$DB" "DELETE FROM notes;"
restore_db bbbb >/dev/null && sqlite3 "$DB" 'SELECT body FROM notes;'`);
    expect(out, said).toEqual(["80 148", "1", "backed up", "before the update"]);
  });

  it("a first renamed build that fails gives the tables and settings back, with no migration added", () => {
    const { out, said } = onFakeHost(String.raw`
sqlite3 "$DB" "ALTER TABLE avalon_sql_migrations RENAME TO kin_sql_migrations;"
echo '{"kinBackgroundModelSelection":"chosen"}' >"$HOME/.t3/userdata/settings.json"
NEW="$(build new 148)"
SERVER_ANSWERS=0
eval "$(declare -f systemctl | sed '1s/systemctl/base_systemctl/')"
systemctl() {
  if [ "$*" = "--user restart avalon-server" ] && [ "$(readlink "$CURRENT")" = "$NEW" ]; then
    sqlite3 "$DB" "ALTER TABLE kin_sql_migrations RENAME TO avalon_sql_migrations;"
    echo '{"avalonBackgroundModelSelection":"chosen"}' >"$HOME/.t3/userdata/settings.json"
  fi
  base_systemctl "$@"
}
SERVER_MIGRATES=0
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
sqlite3 "$DB" "SELECT name FROM sqlite_schema WHERE name LIKE '%n_sql_migrations';"
cat "$HOME/.t3/userdata/settings.json"`);
    expect(out, said).toEqual([
      "status 1",
      "current old",
      "kin_sql_migrations",
      '{"kinBackgroundModelSelection":"chosen"}',
    ]);
  });
});

describe("avalon public-address.sh", () => {
  it("serves only the challenge before TLS and proxies every path with the same trust boundary", () => {
    const { out, said } = onFakeHost(`${publicHost}
publish
cat "$HOME/calls"
cat "$HOME/challenge"
echo ---site
cat "$SITE"`);
    expect(out, said).toContain("status 0");
    expect(out.filter((line) => line.startsWith("OK "))).toHaveLength(4);
    const [bootstrap, site] = out.join("\n").split("---site");
    expect(bootstrap).toMatch(/certbot certonly .*--webroot .*--staging/);
    expect(bootstrap).toContain("--email=ops@example.org");
    expect(bootstrap).toContain("--deploy-hook systemctl reload-or-restart nginx");
    expect(bootstrap).not.toMatch(/listen .*443|proxy_pass/);
    for (const config of [bootstrap, site]) {
      expect(config).toContain("listen 80 default_server;");
      expect(config).toContain("location ^~ /.well-known/acme-challenge/");
      expect(config).toContain("return 308 https://h01.example.org$request_uri;");
      expect(config).toContain("access_log off;");
      expect(config).toContain("error_log /dev/null emerg;");
    }
    expect(site?.match(/access_log off;/g)).toHaveLength(4);
    expect(site?.match(/server_tokens off;/g)).toHaveLength(4);
    expect(site).toMatch(/listen 80 default_server;[^}]+return 444;/);
    expect(site).toMatch(/listen 443 ssl default_server;[^}]+ssl_reject_handshake on;/);
    expect(site).toContain("listen 443 ssl;");
    expect(site).toContain("listen 80;");
    expect(site).toContain("if ($host != h01.example.org) { return 444; }");
    expect(site).not.toContain("nodelay");
    expect(site?.match(/error_log \/dev\/null emerg;/g)).toHaveLength(4);
    expect(site).not.toMatch(
      /proxy_add_x_forwarded_for|\$http_x_forwarded|proxy_set_header .*\$host\b/,
    );
    const locations = [...site!.matchAll(/location [^{]+\{([^{}]+)\}/g)].filter((m) =>
      m[1]!.includes("proxy_pass"),
    );
    expect(locations.length).toBeGreaterThan(0);
    expect(site?.match(/proxy_pass /g)).toHaveLength(locations.length);
    for (const location of locations) {
      for (const header of [
        "proxy_set_header Upgrade $http_upgrade;",
        "proxy_set_header Connection $avalon_connection;",
        "proxy_set_header X-Forwarded-For $remote_addr;",
        "proxy_set_header X-Forwarded-Proto https;",
        "proxy_set_header X-Forwarded-Host h01.example.org;",
        "proxy_set_header Host h01.example.org;",
        'proxy_set_header Forwarded "";',
      ])
        expect(location[1]).toContain(header);
    }
    const strict = new RegExp(site!.match(/~(\^\/\(.*\)) \$avalon_client;/)![1]!);
    for (const path of [
      "/oauth/token",
      "/api/auth/session",
      "/avalon/invites/accept",
      "/kin/invites/accept",
      "/api/kin/invites/accept",
      "/api/kin/recovery/redeem",
      "/api/avalon/invites/app",
      "/api/avalon/recovery/redeem",
      "/avalon/github/hook",
      "/api/avalon/github-app/new",
      "/api/hooks/",
      "/api/guest/redeem",
      "/api/t3-connect/health",
      "/api/peer-link/client-pairing",
      "/api/voice/cloud/openrouter/callback",
    ])
      expect(path).toMatch(strict);
    for (const path of ["/ws", "/mcp", "/api/attachments/file", "/api/avalon/export/file"])
      expect(path).not.toMatch(strict);
    const client = new RegExp(site!.match(/"~\(\?s\)([^"]+)" \$avalon_prefix;/)![1]!, "s");
    for (const addr of ["ABCD", "ABCD\nDEFxxxxxxxx", "ABCD\nDEFyyyyyyyy"]) {
      expect(client.exec(addr)?.groups?.avalon_prefix ?? addr).toBe(addr.slice(0, 8));
    }
    for (const directive of [
      "ssl_prefer_server_ciphers off;",
      "ssl_session_tickets off;",
      "ssl_session_cache shared:avalon_tls:10m;",
      "ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305;",

      "listen 443 ssl default_server;",
      "ssl_protocols TLSv1.2 TLSv1.3;",
      'add_header Strict-Transport-Security "max-age=31536000" always;',
      "h01.example.org-staging/fullchain.pem;",
      "h01.example.org-staging/privkey.pem;",
      "location / {",
      "proxy_pass http://127.0.0.1:3773;",
      "proxy_http_version 1.1;",
      "map $http_upgrade $avalon_connection",
      "default upgrade;",
      "client_max_body_size 55m;",
      "proxy_read_timeout 300s;",
      "proxy_send_timeout 300s;",
      "send_timeout 300s;",
      "proxy_buffering off;",
      "proxy_request_buffering off;",
      "limit_req_status 429;",
      "limit_conn_status 429;",
      "client_body_timeout 60s;",
      "map $binary_remote_addr $avalon_client",
      "default $binary_remote_addr;",
      "limit_conn avalon_connections 256;",
      "limit_conn_zone $avalon_client zone=avalon_connections:10m;",
      "map $uri $avalon_sensitive",
      "limit_req_zone $avalon_sensitive zone=avalon_strict:10m rate=10r/s;",
      "limit_req_zone $avalon_client zone=avalon_requests:10m rate=100r/s;",
      "limit_req zone=avalon_strict burst=100 delay=20;",
      "limit_req zone=avalon_requests burst=400 delay=100;",
    ])
      expect(site).toContain(directive);
  });

  it("revokes a stolen device before the operator issues a replacement link", () => {
    const guide = NodeFS.readFileSync(
      NodePath.resolve(import.meta.dirname, "../docs/operations/avalon-client-hosts.md"),
      "utf8",
    );
    const recovery = guide.split("## 3.")[1]!.split("## 4.")[0]!;
    expect(recovery).toMatch(/t3 auth session revoke[^]*#the-first-pairing-link/);
  });

  it("edits only the public URL as avalon and does not rewrite, reissue or restart on a second run", () => {
    const { out, said } = onFakeHost(`${publicHost}
printf '%s\\n' '# retained' 'T3CODE_PORT="4812"' 'AVALON_PUBLIC_URL=old' 'OTHER=$(exit 7)' ' AVALON_PUBLIC_URL=again' >"$SERVICE_ENV"
chmod 640 "$SERVICE_ENV"
ss() { echo "LISTEN 0 511 127.0.0.1:4812 0.0.0.0:*"; }
snapshot() { python3 -c 'import os,sys;print([(s.st_ino,s.st_mtime_ns,s.st_uid,oct(s.st_mode & 511)) for s in map(os.stat,sys.argv[1:])])' "$SERVICE_ENV" "$SITE"; }
publish
snapshot >"$HOME/before"
cp "$HOME/calls" "$HOME/first"
publish
snapshot >"$HOME/after"
cmp "$HOME/before" "$HOME/after" && cmp "$HOME/first" "$HOME/calls" && echo unchanged
cat "$HOME/before" "$HOME/calls" "$SERVICE_ENV" "$SITE"`);
    expect(out, said).toContain("unchanged");
    expect(out.filter((line) => line === "status 0")).toHaveLength(2);
    expect(out.join("\n")).toContain("'0o640'");
    expect(out).toContain("systemctl --user restart avalon-server");
    expect(out.filter((line) => line.includes("AVALON_PUBLIC_URL"))).toEqual([
      "AVALON_PUBLIC_URL=https://h01.example.org",
    ]);
    expect(out).toEqual(
      expect.arrayContaining(["# retained", 'T3CODE_PORT="4812"', "OTHER=$(exit 7)"]),
    );
    expect(out.join("\n")).toContain("proxy_pass http://127.0.0.1:4812;");
  });

  it("repairs a failed restart even when the file is correct and nginx has stopped", () => {
    const { out, said } = onFakeHost(`${publicHost}
touch "$HOME/fail"
publish
rm "$HOME/fail"
touch "$HOME/nginx-stopped" "$HOME/stale"
publish
rm "$HOME/nginx-stopped" "$HOME/stale"
touch "$HOME/avalon-stopped"
publish
cat "$HOME/calls"`);
    expect(
      out.filter((line) => line.startsWith("status ")),
      said,
    ).toEqual(["status 1", "status 1", "status 0"]);
    expect(out.filter((line) => line === "systemctl --user restart avalon-server")).toHaveLength(3);
    expect(out.filter((line) => line === "systemctl reload-or-restart nginx")).toHaveLength(3);
    expect(out.filter((line) => line.startsWith("certbot certonly"))).toHaveLength(1);
    expect(said + out.join(" ")).not.toContain("private");
  });

  it("removes the uncommitted service.env copy when replacement fails", () => {
    const { out, said } = onFakeHost(`${publicHost}
as_avalon() {
  shift 3
  python3 -I -c 'import os,sys
def fail(*args): raise OSError("replace refused")
os.replace = fail
exec(sys.stdin.read())' "$@"
}
echo OTHER=retained >"$SERVICE_ENV"
(service_env 3773 h01.example.org); echo "status $?"
cat "$SERVICE_ENV"
ls -A "$HOME/.t3"`);
    expect(said).toContain("replace refused");
    expect(out).toEqual(["status 1", "OTHER=retained", "service.env", "userdata"]);
  });

  it("proves every DNS answer reaches the challenge behind NAT before issuing a certificate", () => {
    const { out, said } = onFakeHost(`${publicHost}
getent() { printf '192.0.2.1 STREAM\\n192.0.2.2 STREAM\\n'; }
publish
cat "$HOME/calls" "$SITE"
[ ! -e "$SERVICE_ENV" ] && echo untouched
ls -A "$WEBROOT/.well-known/acme-challenge"`);
    expect(out, said).toContain("status 1");
    expect(said).toContain("192.0.2.2");
    expect(out.join("\n")).not.toMatch(/certbot certonly|proxy_pass|restart avalon-server/);
    expect(out.at(-1)).toBe("untouched");
  });

  it("refuses unsafe hosts before any change", () => {
    for (const [setup, reason] of [
      ["id() { echo 1000; }", "root"],
      ["(public_main 'a.example;bad'); echo \"status $?\"; exit", "DNS"],
      ["(public_main '192.0.2.1'); echo \"status $?\"; exit", "DNS"],
      ["getent() { return 2; }", "no address"],
      ["curl() { echo '{}'; }", "No Avalon Flow server"],
      ['echo T3CODE_LAN=false >"$SERVICE_ENV"', "T3CODE_LAN"],
      ['echo \' T3CODE_HOST="0.0.0.0"\' >"$SERVICE_ENV"', "T3CODE_HOST"],
      ['echo T3CODE_PORT=65536 >"$SERVICE_ENV"', "T3CODE_PORT"],
      ['ss() { echo "LISTEN 0 511 0.0.0.0:3773 0.0.0.0:*"; }', "loopback"],
      ['ss() { echo "LISTEN 0 511 [::]:3773 [::]:*"; }', "loopback"],
    ] as const) {
      const { out, said } = onFakeHost(`${publicHost}
trap 'if [ -e "$HOME/calls" ] || [ -e "$SITE" ]; then echo changed; fi' EXIT
${setup}
publish`);
      expect(out, said).toEqual(["status 1"]);
      expect(said).toContain(reason);
    }
  });
});

describe("avalon update.sh", () => {
  it("signals a sandbox upgrade only after the switch succeeds", () => {
    for (const [version, answers, status, current, fence] of [
      [5, 1, 0, "new", "marker"],
      [6, 1, 42, "new", "marker"],
      [6, 1, 42, "new", "runner"],
      [6, 1, 0, "new", "absent"],
      [6, 0, 1, "old", "marker"],
    ] as const) {
      const { out, said } = onFakeHost(`
FENCE_MARKER="$HOME/version"
AGENT_OPT_DIR="$HOME/runner"
case "${fence}" in
  marker) touch "$FENCE_MARKER" ;;
  runner) mkdir "$AGENT_OPT_DIR" ;;
esac
NEW="$(build new 149)"
echo FENCE_VERSION=5 >"$OLD/ops/avalon/host/fence-version"
echo FENCE_VERSION=${version} >"$NEW/ops/avalon/host/fence-version"
SERVER_ANSWERS=${answers}
${deploy}
basename "$(readlink "$CURRENT")"`);
      expect(out, said).toEqual([`status ${status}`, current]);
      expect(said.includes("/root/avalon-ops/ops/avalon/host/setup.sh")).toBe(status === 42);
    }
  });

  it("reports every host check without exposing service, provider or backup output", () => {
    const sha = "a".repeat(40);
    const { out, said } = onFakeHost(`
source "$(dirname "$SCRIPT")/health.sh" || exit 1
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
PROC_DIR="$HOME/proc"
FENCE_MARKER="$HOME/version"
mkdir -p "$PROC_DIR/123"
printf 'SECRET=not-for-output\\0AVALON_BUILD_COMMIT=${sha}\\0' >"$PROC_DIR/123/environ"
echo 'SECRET=not-for-output' >"$SERVICE_ENV"
ln -sfn "$(build ${sha} 148)" "$CURRENT"
echo FENCE_VERSION=5 >"$CURRENT/ops/avalon/host/fence-version"
printf 'FENCE_VERSION=5\\nFENCE_MCP_PORT=3773\\n' >"$FENCE_MARKER"
available=2147483648
disk_of() { echo "/ $available"; }
date() { case "$1" in +%s%3N) echo 1800000000000 ;; +%s) echo 1800000000 ;; esac; }
echo '{"ok":true,"lastGoodAt":1799996400000,"error":"not-for-output"}' >"$BACKUP_STATUS"
mkdir -p "$(dirname "$BACKUP_ENV")" && echo 'AVALON_BACKUP_DEST=/not-for-output' >"$BACKUP_ENV"
signed=0
timeout() {
  echo not-for-output >&2
  if [ "$2" = codex ]; then echo not-for-output; return "$signed"; fi
  echo '{"loggedIn":false,"name":"not-for-output"}'
}
(health_main --json); echo "status $?"
echo 'AVALON_PUBLIC_URL="https://h01.example.org"' >>"$SERVICE_ENV"
curl() { case "$*" in *https://h01.example.org/.well-known/t3/environment*) echo certificate; return "$offline" ;; *) [ "$SERVER_ANSWERS" = 1 ] ;; esac; }
openssl() { read -r cert; [ "$cert" = certificate ] && [ "$*" = 'x509 -noout -checkend 1209600' ] && return "$expires"; return 1; }
offline=0; expires=0
(health_main --json); echo "status $?"
expires=1
(health_main --json); echo "status $?"
offline=1; expires=0
(health_main --json); echo "status $?"
signed=1; offline=0
(health_main --json); echo "status $?"
SERVER_STATE=failed; SERVER_ANSWERS=0; available=1
echo '{"ok":false,"lastGoodAt":1799800000000,"error":"not-for-output"}' >"$BACKUP_STATUS"
echo FENCE_VERSION=4 >"$FENCE_MARKER"
sqlite3 "$DB" 'DELETE FROM avalon_sql_migrations;'
printf 'AVALON_BUILD_COMMIT=${"b".repeat(40)}\\0' >"$PROC_DIR/123/environ"
(health_main --json); echo "status $?"
(health_main); echo "status $?"`);
    expect(said + out.join(" ")).not.toContain("not-for-output");
    expect(out[1], said).toBe("status 0");
    expect(out[0]).toContain(sha);
    expect(JSON.parse(out[0]!)).not.toHaveProperty("public");
    expect(JSON.parse(out[2]!).public.ok).toBe(true);
    expect(out[3]).toBe("status 0");
    for (const i of [4, 6]) {
      expect(JSON.parse(out[i]!).public.ok).toBe(false);
      expect(out[i + 1]).toBe("status 1");
    }
    expect(out[9]).toBe("status 1");
    expect(out[11]).toBe("status 1");
    const checks = [
      "service",
      "port",
      "commit",
      "migrations",
      "sandbox",
      "backup",
      "disk",
      "account",
    ];
    const healthy = JSON.parse(out[0]!);
    const signedOut = JSON.parse(out[8]!);
    const failed = JSON.parse(out[10]!);
    expect(failed.commit.value).toBe("b".repeat(40));
    expect(failed.migrations.value).toBe("80/K0");
    expect(failed.backup.value).toBe("3333 min old");
    expect(failed.disk.value).toBe("0 MiB free");
    for (const name of checks) {
      expect(healthy[name].ok).toBe(true);
      expect(signedOut[name].ok).toBe(name !== "account");
      const failure = failed[name];
      expect(failure.ok).toBe(false);
      expect(out).toContain(`FAIL ${name}: ${failure.detail}`);
    }
    expect(out.at(-1)).toBe("status 1");
  });

  it("says nightly backups are off without backup.env, and fails when the backup timer or avalon-server won't start after a reboot", () => {
    const sha = "a".repeat(40);
    const { out, said } = onFakeHost(`
source "$(dirname "$SCRIPT")/health.sh" || exit 1
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
PROC_DIR="$HOME/proc"
FENCE_MARKER="$HOME/version"
mkdir -p "$PROC_DIR/123" "$BACKUP_DIR"
printf 'AVALON_BUILD_COMMIT=${sha}\\0' >"$PROC_DIR/123/environ"
ln -sfn "$(build ${sha} 148)" "$CURRENT"
disk_of() { echo "/ 2147483648"; }
date() { case "$1" in +%s%3N) echo 1800000000000 ;; +%s) echo 1800000000 ;; esac; }
timeout() { echo '{"loggedIn":true}'; }
echo '{"ok":true,"lastGoodAt":1799996400000}' >"$BACKUP_STATUS"
(health_main --json); echo "status $?"
(health_main | grep backup)
mkdir -p "$(dirname "$BACKUP_ENV")" && touch "$BACKUP_ENV"
(health_main --json); echo "status $?"
BACKUP_TIMER_ENABLED=0
(health_main --json); echo "status $?"
BACKUP_TIMER_ENABLED=1 SERVER_ENABLED=0
(health_main --json); echo "status $?"
(health_main | grep service)`);
    const off = JSON.parse(out[0]!);
    expect(off.backup, said).toEqual({
      ok: false,
      detail: "nightly backups are OFF: ~/.config/avalon/backup.env is missing",
      value: "off",
    });
    expect(out[1]).toBe("status 1");
    expect(out[2]).toBe(
      "FAIL backup: nightly backups are OFF: ~/.config/avalon/backup.env is missing",
    );
    const on = JSON.parse(out[3]!);
    expect(on.backup).toEqual({ ok: true, detail: "60 min old" });
    expect(out[4]).toBe("status 0");
    const timerOff = JSON.parse(out[5]!);
    expect(timerOff.backup).toEqual({
      ok: false,
      detail:
        "60 min old; nightly backups won't run: systemctl --user enable --now avalon-backup.timer",
      value: "60 min old",
    });
    expect(timerOff.service.ok).toBe(true);
    expect(out[6]).toBe("status 1");
    const serverOff = JSON.parse(out[7]!);
    expect(serverOff.service).toEqual({
      ok: false,
      detail: "running, but won't start after a reboot: systemctl --user enable avalon-server",
    });
    expect(serverOff.backup.ok).toBe(true);
    expect(out[8]).toBe("status 1");
    expect(out[9]).toBe(
      "FAIL service: running, but won't start after a reboot: systemctl --user enable avalon-server",
    );
  });

  it("backs up before migrating, switches to a healthy build, and prunes old builds and backups", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
install_units "$OLD"
cp "$(dirname "$SCRIPT")/avalon-server.service" "$NEW/ops/avalon/host/"
for n in 1 2 3; do build "older$n" 147 >/dev/null; command sleep 0.01; done
mkdir -p "$BACKUP_DIR"
for n in $(seq -w 1 12); do touch "$BACKUP_DIR/statev2-202601\${n}T000000Z-aaaaaaaaaaaa.sqlite"; done
touch "$BACKUP_DIR/hand-made.sqlite"
PUBLISHED="$(printf 'b%.0s' {1..40})"
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
echo "env $(grep '^AVALON_BUILD_COMMIT=' "$ENV_FILE")"
echo "env $(grep '^TMPDIR=' "$ENV_FILE" | sed "s|$HOME|~|")"
echo "units $(ls "$UNIT_DIR" | tr '\\n' ' ')"
grep '^SuccessExitStatus=' "$UNIT_DIR/avalon-server.service"
grep -E 'daemon-reload|restart avalon-server' "$HOME/calls"
echo "temp clean on $(grep -c 'enable --now avalon-temp-clean.timer' "$HOME/calls")"
printf 'T3CODE_PORT=3999\\nexport TMPDIR="/srv/avalon tmp"\\n' >"$SERVICE_ENV"
echo "host's own temp folder $(avalon_tmpdir)"
echo "builds $(ls "$HOME/avalon-builds" | sort | tr '\\n' ' ')"
echo "backups $(ls "$BACKUP_DIR" | grep -c '^statev2-')"
ls "$BACKUP_DIR" | grep -q hand-made && echo "hand-made kept"
latest="$(ls "$BACKUP_DIR"/statev2-*-bbbbbbbbbbbb.sqlite)"
echo "backup holds $(sqlite3 "$latest" "SELECT max(migration_id) FROM avalon_sql_migrations; SELECT group_concat(body) FROM notes;" | tr '\\n' ' ')"
echo "database at $(heads)"`);
    expect(out, said).toEqual([
      "status 0",
      "current new",
      // memory-check in the memory repo is pinned to this commit when Avalon updates it.
      `env AVALON_BUILD_COMMIT=${"b".repeat(40)}`,
      "env TMPDIR=~/.cache/avalon-tmp",
      "units avalon-backup.service avalon-backup.timer avalon-server.service avalon-temp-clean.service avalon-temp-clean.timer ",
      "SuccessExitStatus=130 143",
      "systemctl --user daemon-reload",
      "systemctl --user restart avalon-server",
      "temp clean on 1",
      "host's own temp folder /srv/avalon tmp",
      "builds new old older3 ",
      "backups 10",
      "hand-made kept",
      "backup holds 148 before the update ",
      "database at 149",
    ]);
    expect(said).toContain("healthy: up, answering, migrations at 80/K149");
  });

  it.each([
    { ends: 2, said: "no agent turn or dream is running now (waited 10s)" },
    { ends: 99, said: "1 still running after 20s; stopping the server anyway" },
  ])(
    "waits for a running agent turn before it stops the server ($said)",
    ({ ends, said: words }) => {
      const { out, said } = onFakeHost(`
NEW="$(build new 149)"
TURN_WAIT=20
sqlite3 "$DB" "CREATE TABLE avalon_wakeups (status TEXT); INSERT INTO avalon_wakeups VALUES ('running');
  CREATE TABLE avalon_dream_runs (status TEXT);"
waits=0
sleep() { waits=$((waits + 1)); [ "$waits" -lt ${ends} ] || sqlite3 "$DB" "UPDATE avalon_wakeups SET status = 'completed'"; echo "sleep $waits" >>"$HOME/calls"; }
${deploy}
grep -m1 -E "^(sleep|systemctl --user stop)" "$HOME/calls"
grep -E "^sleep|^systemctl --user stop" "$HOME/calls" | grep -n "systemctl --user stop" | head -n1 | cut -d: -f1`);
      expect(out[0], said).toBe("status 0");
      expect(out[1]).toBe("sleep 1");
      expect(Number(out[2])).toBe(Math.min(ends, 4) + 1);
      expect(said).toContain(
        "waiting for 1 running agent turn(s) or dream to finish before stopping the server (up to 20s)",
      );
      expect(said).toContain(words);
    },
  );

  describe("the update that moves the lists into Spaces", () => {
    // The new build's `avalon movein`, as the host meets it: a report, a code, and a copy it takes itself.
    const LISTS = String.raw`
sqlite3 "$DB" "CREATE TABLE avalon_records (title TEXT); INSERT INTO avalon_records VALUES ('Old task');"
echo before >"$HOME/.t3/userdata/settings.json"
NEW="$(build new 149)"
SHA="$(printf 'c%.0s' {1..40})"
command mv "$NEW" "$BUILDS/$SHA" && NEW="$BUILDS/$SHA" && touch "$NEW/apps/server/dist/.built"
mkdir -p "$NEW/apps/server/src/avalon/spaceEngine/movein" && touch "$NEW/apps/server/src/avalon/spaceEngine/"{engine,movein/command}.ts
echo '{ "engines": { "node": "24.13.1" } }' | tee "$NEW/package.json" >"$OLD/package.json"
SERVER_MIGRATES=0
MOVES=1
mise() {
  echo "movein server=$(systemctl --user show -P ActiveState avalon-server) $*" | sed "s|$HOME|~|g" >>"$HOME/calls"
  case "$*" in
    *" --apply "*)
      if [ "$MOVES" = 0 ]; then echo "The list isn't the one somebody said yes to." >&2; return 1; fi
      cp "$DB" "\${!#}"
      sqlite3 "$DB" "CREATE TABLE avalon_engine_movein (org_id TEXT); INSERT INTO avalon_engine_movein VALUES ('o');
        INSERT INTO avalon_sql_migrations VALUES (149, 'New'); INSERT INTO notes VALUES ('moved');"
      printf '%s\n' "The company is in Spaces now." "By hand:" "  To go back to it: 1. Stop." ;;
    *) printf '%s\n' "Nothing is lost." "By hand:" "  Stop Avalon Flow, then run this again with --apply --agreed 0a1b2c3d." "  The server is away for about 6 minutes." ;;
  esac
}
export AVALON_UPDATE_HANDED_OVER=1
mkdir -p "$REPO" && touch "$REPO/.env" "$HOME/calls"
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
git() { case "$*" in *"branch --show-current"*) echo main ;; *absolute-git-dir*) echo "$HOME" ;; *rev-parse*) echo "$SHA" ;; esac; }
space_short() { :; }
# The script as somebody types it: nothing is set but what it sets itself.
run() { (unset REPO; main "$@"); echo "status $?"; }
at() { echo "$1: $(basename "$(readlink "$CURRENT")" | cut -c1-3), $(heads), $(sqlite3 "$DB" "SELECT group_concat(body) FROM notes;"), $(cat "$HOME/.t3/userdata/settings.json")"; }
use() { sqlite3 "$DB" "INSERT INTO notes VALUES ('$1');"; echo "$1" >"$HOME/.t3/userdata/settings.json"; }
`.replaceAll("\\${", "${");

    it("moves them in one stop, and one command goes back without writing over what was kept", () => {
      const { out, said } = onFakeHost(`${LISTS}
mkdir -p "$BACKUP_DIR/.settings" && echo "last year" >"$BACKUP_DIR/.settings/settings.json"
touch "$BACKUP_DIR/before-spaces-20260101T000000Z-cutoff.sqlite.partial"
run "$SHA" --agreed 0a1b2c3d
at moved
ls "$BACKUP_DIR" | wc -l | tr -d ' '
grep -E "^movein|(stop|restart) avalon-server$" "$HOME/calls" | sed 's/spaces-[0-9TZ]*/spaces-NOW/'
use "a day in Spaces"
run --undo-move
at back
grep -E "AVALON_NODE_VERSION|AVALON_BUILD_COMMIT" "$ENV_FILE"
use "a day back"
run --undo-move
at "asked twice"
run "$SHA" --agreed 0a1b2c3d >/dev/null
use "another day in Spaces"
run --undo-move
at "back again"
for kept in "$DB".after-move-*; do echo "$(basename "$kept" | sed 's/c\\{12\\}/NEW/'): $(sqlite3 "$kept" "SELECT group_concat(body) FROM notes;")"; done
echo "server $(systemctl --user show -P ActiveState avalon-server)"`);
      expect(out, said).toEqual([
        "The company is in Spaces now.",
        "status 0",
        "moved: ccc, 149, before the update,moved, before",
        "2",
        "systemctl --user stop avalon-server",
        "movein server=inactive exec node@24.13.1 -- node ~/avalon-builds/cccccccccccccccccccccccccccccccccccccccc/apps/server/dist/bin.mjs avalon movein --apply --agreed 0a1b2c3d --backup ~/avalon-update-backups/before-spaces-NOW-cccccccccccc.sqlite",
        "systemctl --user restart avalon-server",
        "status 0",
        "back: old, 148, before the update, before",
        "AVALON_NODE_VERSION=24.13.1",
        "AVALON_BUILD_COMMIT=old",
        "status 0",
        "asked twice: old, 148, before the update,a day back, a day back",
        "status 0",
        "back again: old, 148, before the update,a day back, a day back",
        "statev2.sqlite.after-move-NEW: before the update,moved,a day in Spaces",
        "statev2.sqlite.after-move-NEW-2: before the update,a day back,moved,another day in Spaces",
        "server active",
      ]);
      expect(said).toContain("update.sh --undo-move");
      expect(
        said.match(/you are back on the version from before the move.*running and healthy/g),
      ).toHaveLength(3);
    });

    it("goes on where a run was cut off, on the way there and on the way back", () => {
      const { out, said } = onFakeHost(`${LISTS}
# Cut off once the lists had moved, before the new build was chosen.
(switch_to() { kill -9 "$BASHPID"; }; eval 'BASHPID=$(exec sh -c "echo \\$PPID")'; run "$SHA" --agreed 0a1b2c3d) >/dev/null 2>&1
at "cut off"
echo 0a1b2c3d >"$NEW/.rehearsed"
run "$SHA" --rehearse
run "$SHA" --agreed 0a1b2c3d
at moved
SERVER_STOPPED=1
run "$SHA" --agreed 0a1b2c3d
grep -c "start avalon-server" "$HOME/calls"
# The way back: the lists are there, and it couldn't write the old build's settings for the unit.
use "a day in Spaces"
(write_env_file() { return 1; }; run --undo-move)
use "kept"
run --undo-move
at back
ls "$DB".after-move-* | wc -l | tr -d ' '
# Cut off on the way back, a later build chosen: the build kept for the way back is still the old one.
LATER="$BUILDS/$(printf 'e%.0s' {1..40})"
cp -R "$NEW" "$LATER" && ln -sfn "$LATER" "$CURRENT"
run "$SHA" --agreed 0a1b2c3d >/dev/null
basename "$(cat "$BACKUP_DIR"/before-spaces-*.before/build)"`);
      expect(out, said).toEqual([
        "cut off: old, 149, before the update,moved, before",
        "status 1",
        "status 0",
        "moved: ccc, 149, before the update,moved, before",
        "status 0",
        expect.any(String),
        "status 1",
        "status 0",
        "back: old, 148, before the update,kept, before",
        "1",
        "old",
      ]);
      expect(said).toContain("the lists had moved already, in a run that was cut off");
      expect(said).toContain(`Finish it with: ${SCRIPT} ${"c".repeat(40)} --agreed 0a1b2c3d`);
      expect(said).toContain("is chosen but wasn't running; starting it");
      expect(said).toContain("couldn't be started. avalon-server is stopped. Run this again");
      expect(said).toContain("the lists from before the move are back already");
    });

    it("keeps the copy and starts nothing when it can't tell whether the lists moved", () => {
      const { out, said } = onFakeHost(`${LISTS}
eval "seen_$(declare -f lists)"
lists() { if [ -f "$HOME/held" ] && grep -q -e "--apply" "$HOME/calls"; then echo unreadable; else seen_lists; fi; }
sleep() { :; }
touch "$HOME/held"
run "$SHA" --agreed 0a1b2c3d
echo "started $(grep -c "start avalon-server$" "$HOME/calls")"
for kept in "$BACKUP_DIR"/before-spaces-*.sqlite; do echo "kept: $(sqlite3 "$kept" "SELECT title FROM avalon_records;")"; done
# Readable again when it is run once more, and then not for a moment.
rm "$HOME/held"
(wait_for_turns() { touch "$HOME/held"; }; run "$SHA" --agreed 0a1b2c3d)
ls "$BACKUP_DIR"/before-spaces-*.sqlite | wc -l | tr -d ' '
rm "$HOME/held"
run "$SHA" --agreed 0a1b2c3d
at moved
run --undo-move
at back`);
      expect(out, said).toEqual([
        "The company is in Spaces now.",
        "status 1",
        "started 0",
        "kept: Old task",
        "status 1",
        "1",
        "status 0",
        "moved: ccc, 149, before the update,moved, before",
        "status 0",
        "back: old, 148, before the update, before",
      ]);
      expect(said).toContain("the database from before the move is kept");
    });

    it("runs the previous build on the old lists and settings again when anything fails", () => {
      for (const [fails, says] of [
        ["MOVES=0", "nothing changed; the server runs"],
        ["SERVER_ANSWERS=0", "rolled back to"],
        ["write_env_file() { return 1; }", "couldn't switch to"],
      ] as const) {
        const { out, said } = onFakeHost(`${LISTS}
mkdir -p "$BACKUP_DIR/.settings" && echo "last year" >"$BACKUP_DIR/.settings/settings.json"
${fails}
run "$SHA" --agreed 0a1b2c3d
at now
echo "server $(systemctl --user show -P ActiveState avalon-server)"`);
        expect(out.slice(-3), said).toEqual([
          "status 1",
          "now: old, 148, before the update, before",
          "server active",
        ]);
        expect(said).toContain(says);
      }
    });

    it("rehearses beside the running server, and won't update without the move", () => {
      for (const kin of ["", `sqlite3 "$DB" "ALTER TABLE avalon_records RENAME TO kin_records;"`]) {
        const { out, said } = onFakeHost(`${LISTS}
${kin}
run "$SHA"
run "$SHA" --agreed
run "$SHA" --rehearse --person dev
run "$SHA" --agreed 99999999
at now
grep -c "stop avalon-server" "$HOME/calls"
grep movein "$HOME/calls"`);
        expect(out, said).toEqual([
          "status 1",
          "status 1",
          "Nothing is lost.",
          "status 0",
          "status 1",
          "now: old, 148, before the update, before",
          "0",
          expect.stringMatching(/^movein server=active .* avalon movein --person dev$/),
        ]);
        expect(said).toContain("they haven't moved yet");
        expect(said).toContain("The server is away for about 6 minutes while it runs");
        expect(said).toContain(`update.sh ${"c".repeat(40)} --agreed 0a1b2c3d --person dev`);
        expect(said).toContain(
          "99999999 isn't the code the last rehearsal printed. Nothing changed.",
        );
      }
    });

    it("sends a host with old lists to the last version that moves them, and stops nothing", () => {
      const { out, said } = onFakeHost(`${LISTS}
git() { case "$*" in *"cat-file -e"*movein*) return 1 ;; *"branch --show-current"*) echo main ;; *absolute-git-dir*) echo "$HOME" ;; *rev-parse*) echo "$SHA" ;; esac; }
for how in "" "--rehearse" "--agreed 0a1b2c3d"; do run "$SHA" $how; done
at now
grep -c "stop avalon-server" "$HOME/calls"`);
      expect(out, said).toEqual([
        "status 1",
        "status 1",
        "status 1",
        "now: old, 148, before the update, before",
        "0",
      ]);
      expect(said.match(/update\.sh [0-9a-f]{40} --rehearse/g)).toHaveLength(3);
    });

    it("on a host with its old names only rehearses, and says what to run as root", () => {
      const { out, said } = onFakeHost(`${LISTS}
mkdir -p "$HOME/.config/kin" && echo "KIN_REPO=$REPO" >"$HOME/.config/kin/kin-server.env"
command mv "$CURRENT" "$HOME/kin-current"
run "$SHA"
run "$SHA" --agreed 0a1b2c3d
run "$SHA" --rehearse
grep -c "stop avalon-server" "$HOME/calls"
# The same once it has today's names and its old build: after going back, or a move that failed.
mkdir -p "$HOME/kin-builds" && command mv "$OLD" "$HOME/kin-builds/old" && command rm "$HOME/kin-current"
ln -s "$HOME/kin-builds/old" "$CURRENT"
run "$SHA" --agreed 0a1b2c3d
AVALON_ADOPTING=1 run "$SHA" --agreed 0a1b2c3d | tail -n1
run --undo-move
echo "current $(basename "$(readlink "$CURRENT")")"`);
      expect(out, said).toEqual([
        "status 1",
        "status 1",
        "Nothing is lost.",
        "status 0",
        "0",
        "status 1",
        "status 0",
        "status 0",
        "current old",
      ]);
      expect(said.match(/adopt-kin-host\.sh --rehearse/g)).toHaveLength(3);
      expect(said).toContain(
        "sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --agreed 0a1b2c3d",
      );
    });

    it("refuses an sqlite3 that can't read the moved database, before anything stops", () => {
      const { out, said } = onFakeHost(`${LISTS}
sqlite3() { if [ "$1" = --version ]; then echo "$HAVE 2022-12-28"; else command sqlite3 "$@"; fi; }
for HAVE in 3.40.1 3.44.0; do run "$SHA" --rehearse; done
grep -c "stop avalon-server" "$HOME/calls"`);
      expect(out, said).toEqual(["status 1", "Nothing is lost.", "status 0", "0"]);
      expect(said).toContain("this host's sqlite3 is 3.40.1, and this version needs 3.44 or newer");
    });
  });

  it("doesn't wait for turns that a stopped server left as running", () => {
    const { said } = onFakeHost(String.raw`
sqlite3 "$DB" "CREATE TABLE avalon_wakeups (status TEXT); INSERT INTO avalon_wakeups VALUES ('running'); CREATE TABLE avalon_dream_runs (status TEXT);"
TURN_WAIT=0
wait_for_turns
echo "stopped:" >&2
systemctl() { return 3; }
wait_for_turns`);
    expect(said).toMatch(/stopping the server anyway[^]*stopped:\n$/);
  });

  it("finishes its own half-done update of the clone, and leaves anybody else's changes alone", () => {
    const { out, said } = onFakeHost(String.raw`
unset -f git
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
git init -q -b main "$HOME/origin" && cd "$HOME/origin"
echo one >a && echo one >b && git add . && git commit -qm one && git clone -q . "$REPO"
echo two >a && echo two >b && git commit -qam two && two="$(git rev-parse HEAD)" && git -C "$REPO" fetch -q
now() { echo "$1: $(cat "$REPO/a" "$REPO/b" | tr '\n' ' ')$(git -C "$REPO" status --porcelain | wc -l | tr -d ' ') changed"; }
(set -e; fast_forward "$two" >/dev/null
 git -C "$REPO" reset -q --hard HEAD~1)
# The disk filled halfway: one file is new, git's own record isn't, and its lock is left.
echo two >"$REPO/a"; touch "$REPO/.git/index.lock" "$REPO/.git/avalon-update-merging"
(set -e; fast_forward "$two"); echo "status $?"
now finished
git -C "$REPO" reset -q --hard HEAD~1 && echo mine >"$REPO/a"
(set -e; fast_forward "$two"); echo "status $?"
now "left alone"`);
    expect(out, said).toEqual([
      "status 0",
      "finished: two two 0 changed",
      "status 1",
      "left alone: mine one 1 changed",
    ]);
    expect(said).toMatch(
      /has changes that aren't from a release.*git -C .* stash\. Then run this again/,
    );
  });

  it("goes back to the previous build when the new one's migrations don't run", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_MIGRATES=0
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
echo "database at $(heads)"
[ -e "$NEW/.failed" ] && echo "new marked failed"`);
    expect(out, said).toEqual(["status 1", "current old", "database at 148", "new marked failed"]);
    expect(said).toContain("the database is at migrations 80/K148, the build expects 80/K149");
    expect(said).toContain("rolled back to");
    expect(said).not.toContain("restored the database");
  });

  it("rejects either migration head ahead of the build, before stopping and at health check", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 147)"
health "$NEW"
${deploy}
sqlite3 "$DB" "INSERT INTO effect_sql_migrations VALUES (81, 'Future');"
NEW="$(build new 149)"
health "$NEW"
${deploy}
[ ! -e "$BACKUP_DIR" ] && echo "no backup"
echo "stops $(grep -c 'stop avalon-server' "$HOME/calls")"`);
    expect(out, said).toEqual([
      "the database is at migrations 80/K148, the build expects 80/K147",
      "status 1",
      "the database is at migrations 81/K148, the build expects 80/K149",
      "status 1",
      "no backup",
      "stops 0",
    ]);
  });

  it("goes back when the new build answers, then crashes and waits for its next restart", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
curl() { [ "$(readlink "$CURRENT")" != "$NEW" ] || SERVER_STATE=activating; }
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"`);
    expect(out, said).toEqual(["status 1", "current old"]);
    expect(said).toContain("didn't stay up (ActiveState=activating NRestarts=0)");
  });

  it("restores the backup when a build migrates the database and then fails", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
echo "database at $(heads): $(sqlite3 "$DB" "SELECT group_concat(body) FROM notes;")"
echo "kept $(sqlite3 "$DB.failed-bbbbbbbbbbbb" "SELECT max(migration_id) FROM avalon_sql_migrations;")"
echo "marked $(jq -r '.road + " " + .replaced' "$(dirname "$DB")/avalon-went-back.json" | sed "s|$DB|db|")"`);
    expect(out, said).toEqual([
      "status 1",
      "current old",
      "database at 148: before the update",
      "kept 149",
      "marked update db.failed-bbbbbbbbbbbb",
    ]);
    expect(said).toContain("didn't stay up (ActiveState=failed NRestarts=0)");
    expect(said).toContain("restored the database from");
    expect(said).toContain("Changes made after the switch are missing from the app");
    expect(said).toMatch(/statev2\.sqlite\.failed-bbbbbbbbbbbb.*before cleanup/);
  });

  it("leaves the server stopped, data intact, when the backup can't be copied back", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
cp() { case "$*" in *.restoring) return 28 ;; esac; command cp "$@"; }
{ ${deploy}; } 2>"$HOME/said"
cat "$HOME/said" >&2
tail -n1 "$HOME/said" | grep -q '^update\\.sh: ROLLBACK STOPPED: ' && echo "ends with the rollback line"
echo "current $(readlink "$CURRENT" || echo none)"
echo "database at $(heads): $(sqlite3 "$DB" "SELECT group_concat(body) FROM notes;")"
echo "starts after rollback stop $(sed -n '/reset-failed/,$p' "$HOME/calls" | grep -c 'start avalon-server')"
ls "$HOME/.t3/userdata" | grep -q 'restoring\\|failed-' && echo "leftovers"
# Then the recovery the last line prints, once the disk has room again, typed into a fresh
# login shell: no user-bus variables and none of this harness's functions.
mkdir -p "$HOME/stubs"
printf '#!/bin/sh\\necho "systemctl $* XDG_RUNTIME_DIR=\${XDG_RUNTIME_DIR:-unset} DBUS_SESSION_BUS_ADDRESS=\${DBUS_SESSION_BUS_ADDRESS:-unset}" >>"$HOME/calls"\\ncase "$*" in *"-P ActiveState avalon-server"*) echo inactive ;; *"-P MainPID avalon-server"*) echo 0 ;; *"stop avalon-litestream"*) touch "$HOME/litestream-stopped" ;; *"is-active --quiet avalon-litestream"*) [ ! -f "$HOME/litestream-stopped" ] ;; esac\\n' >"$HOME/stubs/systemctl"
printf '#!/bin/sh\\nif [ "$1" = -T ]; then exec python3 -c "import os, sys; os.replace(sys.argv[1], sys.argv[2])" "$2" "$3"; fi\\nexec /bin/mv "$@"\\n' >"$HOME/stubs/mv"
chmod +x "$HOME/stubs/systemctl" "$HOME/stubs/mv"
recover="$(tail -n1 "$HOME/said")"
env -i HOME="$HOME" PATH="$HOME/stubs:$PATH" LC_ALL=C bash --noprofile --norc -l -c "\${recover#*then run: }" &&
  echo "recovered: current $(basename "$(readlink "$CURRENT")"), database at $(heads), kept $(sqlite3 "$DB.failed-bbbbbbbbbbbb" "SELECT max(migration_id) FROM avalon_sql_migrations;")"
echo "last calls $(tail -n3 "$HOME/calls" | tr '\\n' '|')"`);
    const uid = process.getuid?.();
    const bus = `XDG_RUNTIME_DIR=/run/user/${uid} DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${uid}/bus`;
    expect(out, said).toEqual([
      "status 1",
      "ends with the rollback line",
      "current none",
      "database at 149: before the update,by the new build",
      "starts after rollback stop 0",
      "recovered: current old, database at 148, kept 149",
      `last calls systemctl --user start avalon-server ${bus}|systemctl --user is-enabled --quiet avalon-litestream ${bus}|systemctl --user start avalon-litestream ${bus}|`,
    ]);
    const last = said.split("\n").find((line) => line.includes("ROLLBACK STOPPED")) ?? "";
    expect(last).toContain("avalon-server is NOT running and its data is intact");
    expect(last).toMatch(
      /Good copy from before the update: \S+\/statev2-\S+-bbbbbbbbbbbb\.sqlite\./,
    );
    expect(last).toContain(`Database ${"b".repeat(40)} migrated: `);
    expect(said.indexOf("restored the database")).toBeGreaterThan(said.indexOf(last));
  });

  it("starts the previous build again when the new env file can't be written", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
mkdir -p "$(dirname "$ENV_FILE")" && echo "AVALON_NODE_VERSION=22" >"$ENV_FILE"
mktemp() { return 1; }
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
echo "env $(cat "$ENV_FILE")"
echo "database at $(heads)"
echo "last call $(tail -n1 "$HOME/calls")"`);
    expect(out, said).toEqual([
      "status 1",
      "current old",
      "env AVALON_NODE_VERSION=22",
      "database at 148",
      "last call systemctl --user start avalon-server",
    ]);
    expect(said.trim().split("\n").at(-1)).toMatch(
      /^update\.sh: the server runs \S+\/old again\.$/,
    );
  });

  // The host is Linux: this path uses bash 4 and GNU df and date, which macOS lacks.
  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "refuses before stopping anything when a disk it writes to lacks room",
    () => {
      const { out, said } = onFakeHost(`
NEW="$(build new 149)"
AVALON_DATA_FREE=$((5 * 1024 * 1024 * 1024))
df() { echo "Filesystem 1-blocks Used Available Capacity Mounted"; echo "/dev/data 0 0 $AVALON_DATA_FREE 0% /home"; }
SPACE_HEADROOM=$((5 * 1024 * 1024 * 1024))
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"
echo "stops $(cat "$HOME/calls" 2>/dev/null | grep -c 'stop avalon-server')"
SPACE_HEADROOM=0
space_short && echo "room once the headroom fits"
AVALON_DATA_FREE=100
space_short $((1024 * 1024))`);
      expect(out, said).toEqual([
        "status 1",
        "current old",
        "stops 0",
        "room once the headroom fits",
        "/home has 100 free, and the update needs 1.1M there (the database backup, room to migrate and roll back the database, the new build, the scripts, and 0 to spare)",
      ]);
      expect(said).toMatch(
        /^update\.sh: not enough disk space: \/home has 5\.0G free, and the update needs 5\.1G there \(the database backup, room to migrate and roll back the database, the scripts, and 5\.0G to spare\)\. Nothing changed; the server still runs \S+\/old\.$/m,
      );
    },
  );

  // The host is Linux: this path uses bash 4 and GNU df and date, which macOS lacks.
  it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
    "keeps 3 update backups while the nightly backup is good and recent, else 10",
    () => {
      const { out } = onFakeHost(`
now=$(date +%s%3N)
for status in "" '"ok":true,"lastGoodAt":'$((now - 3600000)) '"ok":true,"lastGoodAt":'$((now - 37 * 3600000)) '"ok":false,"lastGoodAt":'$((now - 3600000)); do
  mkdir -p "$BACKUP_DIR" && rm -f "$BACKUP_DIR"/* "$BACKUP_STATUS"
  [ -z "$status" ] || printf '{"ranAt":%s,%s,"bytes":1,"error":""}\\n' "$now" "$status" >"$BACKUP_STATUS"
  for n in $(seq -w 1 12); do touch "$BACKUP_DIR/statev2-202601\${n}T000000Z-aaaaaaaaaaaa.sqlite"{,-shm,-wal}; done
  prune_backups
  echo "kept $(ls "$BACKUP_DIR"/*.sqlite | wc -l | tr -d ' ') of $(ls "$BACKUP_DIR" | wc -l | tr -d ' ')"
done`);
      expect(out).toEqual(["kept 10 of 30", "kept 3 of 9", "kept 10 of 30", "kept 10 of 30"]);
    },
  );

  it("rolls back when the server never answers", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_ANSWERS=0
${deploy}
echo "current $(basename "$(readlink "$CURRENT")")"`);
    expect(out, said).toEqual(["status 1", "current old"]);
    expect(said).toContain("didn't answer on http://127.0.0.1:3773 within 90s");
    expect(said).toContain("but it is not healthy");
  });

  it("doesn't treat an HTTP error page as an answer", () => {
    const { out, said } = onFakeHost(String.raw`
curl() { case " $* " in *" --fail "*) return 22 ;; esac; }
ANSWER_TIMEOUT=0
wait_for_answer http://localhost && echo healthy || echo failed`);
    expect(out, said).toEqual(["failed"]);
  });

  it("keeps the previous build running when the web app the build packaged isn't Avalon's", () => {
    const repoRoot = NodePath.resolve(import.meta.dirname, "..");
    // A whole update from main: the repo, mise and the build are stubs; the brand check is real.
    const update = (packaged: string) =>
      onFakeHost(`
SHA="$(printf 'c%.0s' {1..40})"
# origin/main moved on after the release check passed $SHA.
TIP="$(printf 'd%.0s' {1..40})"
NEW="$BUILDS/$SHA"
export AVALON_UPDATE_HANDED_OVER=1
mkdir -p "$REPO" && touch "$REPO/.env" "$HOME/calls"
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
check_child_lock() {
  bash -c 'if [ -e /dev/fd/8 ]; then echo "inherited lock" >&2; fi'
  (exec 7>>"$STATE_LOCK"; flock -n 7) && echo "lost lock" >&2
  return 0
}
git() {
  case "$*" in
    *"branch --show-current"*) check_child_lock; echo main ;;
    *"merge-base --is-ancestor $SHA refs/remotes/origin/main"*) return 0 ;;
    *"merge-base --is-ancestor"*) return 1 ;;
    *"rev-parse --verify --quiet $SHA^{commit}"*) echo "$SHA" ;;
    *absolute-git-dir*) echo "$HOME" ;;
    *rev-parse*) echo "$TIP" ;;
    *"worktree add"*)
      build "$SHA" 149 >/dev/null && rm "$NEW/apps/server/dist/bin.mjs" && touch "$NEW/.env.example"
      echo '{ "engines": { "node": "24.13.1" } }' >"$NEW/package.json"
      ln -s "${repoRoot}/scripts" "$NEW/scripts" ;;
    *"worktree remove"*) return 1 ;;
  esac
}
mise() {
  [ "$1" = exec ] || return 0
  shift 3
  case "$*" in
    "node scripts/avalon-brand.ts --scope web --scope host --in-place")
      touch "$NEW/.branded" ;;
    "node scripts/avalon-brand.ts"*) return 1 ;;
    "vp run build:desktop") check_child_lock; [ -f "$NEW/.branded" ] && package ;;
    "node scripts/avalon-served-brand.ts"*) shift && "${process.execPath}" "$@" || return ;;
  esac
}
TITLE="Avalon Flow" SHORT_NAME="Avalon Flow" FAVICON="${repoRoot}/branding/assets/apps/web/public/favicon.ico"
package() {
  local client=apps/server/dist/client
  ${packaged}
  mkdir -p "$client" apps/server/dist/visual-lib
  touch apps/server/dist/bin.mjs apps/server/dist/visual-lib/{echarts,mermaid,d3}.js
  cp -R "${repoRoot}"/branding/assets/apps/web/public/. "$client"
  cp "$FAVICON" "$client/favicon.ico"
  printf '<!doctype html><html><head><title>%s</title><link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest"></head></html>' "$TITLE" >"$client/index.html"
  printf '{ "name": "Avalon Flow", "short_name": "%s", "icons": [{ "src": "/icon-192x192.png" }] }' "$SHORT_NAME" >"$client/manifest.webmanifest"
}
(main "$SHA"); echo "status $?"
echo "current $(basename "$(readlink "$CURRENT")")"
echo "stops $(grep -c 'stop avalon-server' "$HOME/calls")"
if [ -f "$ENV_FILE" ]; then grep '^AVALON_BUILD_COMMIT=' "$ENV_FILE"; fi`);

    const good = update("");
    expect(good.out, good.said).toEqual([
      expect.stringMatching(
        /apps\/server\/dist\/client is named Avalon Flow and has Avalon's icons$/,
      ),
      "status 0",
      `current ${"c".repeat(40)}`,
      "stops 1",
      `AVALON_BUILD_COMMIT=${"c".repeat(40)}`,
    ]);
    expect(good.said).toContain("origin/main has moved on to dddddddddddd; deploying cccccccccccc");
    expect(good.said).not.toMatch(/(inherited|lost) lock/);
    const changed = update('ln -sfn "$BUILDS/manual" "$CURRENT"');
    expect(changed.out.slice(-3), changed.said).toEqual(["status 1", "current manual", "stops 0"]);
    expect(changed.said).toContain("changed while building");
    for (const [packaged, problem] of [
      ['TITLE="T3 Code (Beta)"', 'index.html: <title> is "T3 Code (Beta)", not "Avalon Flow"'],
      ["SHORT_NAME=T3", 'manifest.webmanifest: short_name is "T3", not "Avalon Flow"'],
      // What the server build's development icon override copies over the client.
      [
        `FAVICON="${repoRoot}/assets/dev/blueprint-web-favicon.ico"`,
        "favicon.ico is not Avalon's icon",
      ],
    ] as const) {
      const { out, said } = update(packaged);
      expect(out, said).toEqual(["status 1", "current old", "stops 0"]);
      expect(said).toContain(problem);
      expect(said).toContain("failed; the server still runs");
    }
  });

  it("deploys the commit it is given, and the tip only when told to", () => {
    const { out, said } = onFakeHost(`
unset -f git
git init -q -b main "$HOME/origin" && cd "$HOME/origin"
git -c user.name=Rhea -c user.email=rhea@ambermill.test commit -q --allow-empty -m "before the updater"
git branch early
mkdir -p ops/avalon/host && cp "$SCRIPT" ops/avalon/host/update.sh
git add ops/avalon/host/update.sh
git -c user.name=Rhea -c user.email=rhea@ambermill.test commit -q -m checked
CHECKED="$(git rev-parse HEAD)"
git -c user.name=Rhea -c user.email=rhea@ambermill.test commit -q --allow-empty -m "merged after the check"
TIP="$(git rev-parse HEAD)"
git clone -q "$HOME/origin" "$REPO" && cd "$HOME"
git -C "$HOME/origin" branch -m main checked && git -C "$HOME/origin" branch -m early main
(fetch_deploy_ref) || echo "no updater on main: refused"
git -C "$HOME/origin" branch -m main early && git -C "$HOME/origin" branch -m checked main
DEPLOY_REF="$(fetch_deploy_ref)" || exit
echo "$DEPLOY_REF"
(deploy_target) || echo "no commit: refused"
[ "$(deploy_target --tip)" = "$TIP" ] && echo "--tip: the tip"
[ "$(deploy_target "\${CHECKED:0:12}")" = "$CHECKED" ] && echo "named: the checked commit"
(deploy_target 0123456789ab) || echo "unknown: refused"
git -C "$REPO" remote set-url origin "$HOME/missing"
(fetch_deploy_ref) || echo "remote error: refused despite stale tracking refs"`);
    expect(out, said).toEqual([
      "no updater on main: refused",
      "refs/remotes/origin/main",
      "no commit: refused",
      "--tip: the tip",
      "named: the checked commit",
      "unknown: refused",
      "remote error: refused despite stale tracking refs",
    ]);
    expect(said).toContain("name the commit the release check passed: update.sh <commit>.");
    expect(said).toContain("origin/main has moved on to");
    expect(said).toContain("0123456789ab is not a commit in");
  });

  it("hands over to the merged script once, when the merge changed it", () => {
    const { out } = onFakeHost(`
mkdir -p "$REPO/ops/avalon/host"
cp "$SCRIPT" "$REPO/ops/avalon/host/update.sh"
(hand_over first); echo "same script: stayed"
echo 'echo "merged script ran: $AVALON_UPDATE_HANDED_OVER $*"' >"$REPO/ops/avalon/host/update.sh"
(hand_over a b)
(AVALON_UPDATE_HANDED_OVER=1; hand_over c); echo "second time: stayed"`);
    expect(out).toEqual(["same script: stayed", "merged script ran: 1 a b", "second time: stayed"]);
  });

  it("holds the deployment lock before reading the current build and across exec", () => {
    const { out, said } = onFakeHost(String.raw`
id() { echo avalon; }
before_rename() { echo inspected; return 1; }
mkdir -p "$REPO/ops/avalon/host" && touch "$REPO/.env"
git() { echo touched >>"$HOME/git"; }
(exec 9>>"$STATE_LOCK"; flock -n 9; (main --tip); echo "blocked $?")
[ ! -f "$HOME/git" ] && echo untouched
cat >"$REPO/ops/avalon/host/update.sh" <<'SH'
source "$SCRIPT"
(exec 9>>"$STATE_LOCK"; flock -n 9) || echo "still locked"
acquire_state_lock && echo "handed over"
SH
(acquire_state_lock && hand_over --tip)
acquire_state_lock && echo released`);
    expect(out, said).toEqual([
      "blocked 1",
      "untouched",
      "still locked",
      "handed over",
      "released",
    ]);
  });

  it("reads the port from service.env", () => {
    const { out } = onFakeHost(`
printf 'T3CODE_LAN=true\\nexport T3CODE_PORT="4100"\\n' >"$SERVICE_ENV"
server_url`);
    expect(out).toEqual(["http://127.0.0.1:4100"]);
  });

  it("syncs avalon toolchains into /var/lib/avalon-agent/tools with group-read permissions and warns on /opt/avalon-agent drift", () => {
    const { out, said } = onFakeHost(`
umask 077
AGENT_TOOLS_DIR="$HOME/fake-agent-tools"
AGENT_OPT_DIR="$HOME/fake-opt-agent"
mkdir -p "$AGENT_TOOLS_DIR" "$AGENT_OPT_DIR"
mkdir -p "$HOME/.local/share/mise/installs/node/26.14.0/bin" \
  "$HOME/.local/share/claude/versions" \
  "$HOME/.t3/avalon-tools" \
  "$HOME/.local/share/fonts"
printf '#!/bin/sh\\nexit 0\\n' >"$HOME/.local/share/mise/installs/node/26.14.0/bin/node"
chmod 0700 "$HOME/.local/share/mise/installs/node/26.14.0/bin/node"
printf '#!/bin/sh\\nexit 0\\n' >"$HOME/.local/share/claude/versions/2.1.0"
chmod 0700 "$HOME/.local/share/claude/versions/2.1.0"
mkdir -p "$HOME/.local/bin" "$HOME/.opencode/bin"
for binary in .local/bin/codex .local/bin/agy .opencode/bin/opencode; do
  cp "$HOME/.local/share/claude/versions/2.1.0" "$HOME/$binary"
done
echo "typst" >"$HOME/.t3/avalon-tools/typst"
ln -s /nonexistent/target "$HOME/.t3/avalon-tools/kept-link"
echo "font" >"$HOME/.local/share/fonts/a.ttf"
sync_agent_tools
echo "sync-status $?"
echo "node-exists $(test -x "$AGENT_TOOLS_DIR/mise/installs/node/26.14.0/bin/node" && echo yes || echo no)"
for tool in codex agy opencode; do test -x "$AGENT_TOOLS_DIR/bin/$tool" && echo "$tool"; done
echo "claude-exists $(test -x "$AGENT_TOOLS_DIR/claude/versions/2.1.0" && echo yes || echo no)"
echo "tools-exists $(test -f "$AGENT_TOOLS_DIR/avalon-tools/typst" && echo yes || echo no)"
echo "symlink-kept $(test -L "$AGENT_TOOLS_DIR/avalon-tools/kept-link" && echo yes || echo no)"
echo "fonts-exists $(test -f "$AGENT_TOOLS_DIR/fonts/a.ttf" && echo yes || echo no)"
# Unchanged tree must not be recopied on a second sync.
inode1="$(stat -c '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst" 2>/dev/null || stat -f '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst")"
sync_agent_tools
inode2="$(stat -c '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst" 2>/dev/null || stat -f '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst")"
echo "unchanged-skipped $(test "$inode1" = "$inode2" && echo yes || echo no)"
# Modifying the source tree triggers a fresh sync.
echo "typst-v2" >"$HOME/.t3/avalon-tools/typst"
sync_agent_tools
inode3="$(stat -c '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst" 2>/dev/null || stat -f '%i' "$AGENT_TOOLS_DIR/avalon-tools/typst")"
echo "changed-resynced $(test "$inode1" != "$inode3" && grep -qx 'typst-v2' "$AGENT_TOOLS_DIR/avalon-tools/typst" && echo yes || echo no)"
# Group read/exec bits must be set despite umask 077 so avalon-agent can run synced tools.
echo "node-group-exec $(stat -c '%a' "$AGENT_TOOLS_DIR/mise/installs/node/26.14.0/bin/node" 2>/dev/null || stat -f '%Lp' "$AGENT_TOOLS_DIR/mise/installs/node/26.14.0/bin/node")"
# Check drift warning when /opt/avalon-agent differs from the build.
BUILD="$HOME/avalon-builds/agent-build"
mkdir -p "$BUILD/ops/avalon/agent"
echo "new-runner" >"$BUILD/ops/avalon/agent/runner.ts"
echo "old-runner" >"$AGENT_OPT_DIR/runner.ts"
check_opt_runner_drift "$BUILD"
# Never creates ops/avalon/agent/node inside the build.
echo "build-node-absent $(test ! -e "$BUILD/ops/avalon/agent/node" && echo yes || echo no)"
# Skips cleanly when AGENT_TOOLS_DIR does not exist.
AGENT_TOOLS_DIR="$HOME/no-such-tools-dir"
sync_agent_tools
echo "missing-dir-status $?"`);
    expect(out, said).toEqual([
      "sync-status 0",
      "node-exists yes",
      "codex",
      "agy",
      "opencode",
      "claude-exists yes",
      "tools-exists yes",
      "symlink-kept yes",
      "fonts-exists yes",
      "unchanged-skipped yes",
      "changed-resynced yes",
      expect.stringMatching(/^node-group-exec 7[57][045]$/),
      "build-node-absent yes",
      "missing-dir-status 0",
    ]);
    expect(said).toContain("agent runner files changed (runner.ts)");
  });

  it("warns and continues on tool-sync failure during deploy, skips sync when contract tests fail, and fails loudly on --sync-tools", () => {
    const repoRoot = NodePath.resolve(import.meta.dirname, "..");
    const runScenario = (extra: string) =>
      onFakeHost(`
SHA="$(printf 'e%.0s' {1..40})"
NEW="$BUILDS/$SHA"
export AVALON_UPDATE_HANDED_OVER=1
mkdir -p "$REPO" && touch "$REPO/.env" "$HOME/calls"
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
git() {
  case "$*" in
    *"branch --show-current"*) echo main ;;
    *"merge-base --is-ancestor"*) return 0 ;;
    *"rev-parse --verify --quiet $SHA^{commit}"*) echo "$SHA" ;;
    *absolute-git-dir*) echo "$HOME" ;; *rev-parse*) echo "$SHA" ;;
    *"worktree add"*)
      build "$SHA" 149 >/dev/null && rm "$NEW/apps/server/dist/bin.mjs" && touch "$NEW/.env.example"
      echo '{ "engines": { "node": "24.13.1" } }' >"$NEW/package.json"
      ln -s "${repoRoot}/scripts" "$NEW/scripts" ;;
    *"worktree remove"*) return 1 ;;
  esac
}
mise() {
  [ "$1" = exec ] || return 0
  shift 3
  case "$*" in
    "vp test run avalon-contract")
      echo "contract-tests" >>"$HOME/calls"
      [ "\${FAIL_CONTRACT:-0}" -eq 0 ] || return 1 ;;
    "node scripts/avalon-brand.ts --scope web --scope host --in-place")
      touch "$NEW/.branded" ;;
    "vp run build:desktop")
      mkdir -p apps/server/dist/client apps/server/dist/visual-lib
      touch apps/server/dist/bin.mjs apps/server/dist/visual-lib/{echarts,mermaid,d3}.js ;;
    "node scripts/avalon-served-brand.ts"*) return 0 ;;
  esac
}
sync_agent_tools() {
  echo "sync-called" >>"$HOME/calls"
  return 1
}
${extra}`);

    // 1. Failing contract tests abort before sync_agent_tools is ever invoked.
    const failedContract = runScenario(`
FAIL_CONTRACT=1
(main "$SHA"); echo "status $?"
echo "sync-calls $(grep -c '^sync-called$' "$HOME/calls")"`);
    expect(failedContract.out, failedContract.said).toEqual(["status 1", "sync-calls 0"]);

    // 2. Failing sync_agent_tools during deploy warns (naming update.sh --sync-tools) and lets deploy finish.
    const failedSyncDeploy = runScenario(`
(main "$SHA"); echo "status $?"
echo "sync-calls $(grep -c '^sync-called$' "$HOME/calls")"
echo "current $(basename "$(readlink "$CURRENT")")"`);
    expect(failedSyncDeploy.out, failedSyncDeploy.said).toEqual([
      "status 0",
      "sync-calls 1",
      `current ${"e".repeat(40)}`,
    ]);
    expect(failedSyncDeploy.said).toContain("update.sh --sync-tools");

    // 3. Explicit --sync-tools fails loudly when sync_agent_tools returns non-zero.
    const failedExplicit = runScenario(`AGENT_TOOLS_DIR="$HOME/tools"
mkdir "$AGENT_TOOLS_DIR"
(main --sync-tools); echo "status $?"`);
    expect(failedExplicit.out, failedExplicit.said).toEqual(["status 1"]);
  });

  it("clears a failed stop with no main process before switching and on rollback", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
STOP_STATE=failed
SERVER_ANSWERS=0
${deploy}
grep -E '^systemctl --user (reset-failed|restart) avalon-server$' "$HOME/calls"
echo "current $(basename "$(readlink "$CURRENT")") at $(heads)"
echo "migrated $(sqlite3 "$DB.failed-bbbbbbbbbbbb" "SELECT max(migration_id) FROM avalon_sql_migrations;")"`);
    expect(out, said).toEqual([
      "status 1",
      "systemctl --user reset-failed avalon-server",
      "systemctl --user restart avalon-server",
      "systemctl --user reset-failed avalon-server",
      "systemctl --user restart avalon-server",
      "current old at 148",
      "migrated 149",
    ]);
    expect(said).toContain("rolled back to");
  });

  it.each([
    { state: "failed", pid: 123 },
    { state: "inactive", pid: 123 },
    { state: "active", pid: 0 },
  ])(
    "refuses an unverified stop ($state, MainPID=$pid) and waits for the previous build",
    ({ state, pid }) => {
      const { out, said } = onFakeHost(`
NEW="$(build new 149)"
STOP_STATE=${state}
STOP_PID=${pid}
sqlite3() { if [ "$STOP_ATTEMPT" -gt 0 ]; then echo database >>"$HOME/calls"; fi; command sqlite3 "$@"; }
curl() { echo probe >>"$HOME/calls"; [ "$(grep -c '^probe' "$HOME/calls")" -ge 2 ]; }
${deploy}
grep -E 'reset-failed|start avalon-server|^probe|^database' "$HOME/calls"
echo "current $(basename "$(readlink "$CURRENT")") at $(heads)"
[ ! -e "$BACKUP_DIR" ] && echo "no backup"`);
      expect(out, said).toEqual([
        "status 1",
        "systemctl --user start avalon-server",
        "probe",
        "probe",
        "current old at 148",
        "no backup",
      ]);
      expect(said).toContain("could not verify avalon-server stopped");
      expect(said).toContain("The previous build is running and answering.");
    },
  );

  it("installs the server unit on first install even when the stop reports a missing unit", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
cp "$(dirname "$SCRIPT")/avalon-server.service" "$NEW/ops/avalon/host/"
rm "$CURRENT"
OLD=""
SERVER_STOPPED=1
FAIL_STOP=1
${deploy}
grep '^SuccessExitStatus=' "$UNIT_DIR/avalon-server.service"
grep -E 'daemon-reload|start avalon-server' "$HOME/calls"`);
    expect(out, said).toEqual([
      "status 0",
      "SuccessExitStatus=130 143",
      "systemctl --user daemon-reload",
      "systemctl --user restart avalon-server",
    ]);
  });

  it.each(["FAIL_STOP", "STUCK_STOP"])(
    "protects both database copies when avalon-server cannot stop (%s)",
    (fault) => {
      for (const attempt of [1, 2]) {
        const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_ANSWERS=0
${fault}=${attempt}
${deploy}
echo "current $(basename "$(readlink "$CURRENT")") at $(heads)"
echo "backups $(ls "$BACKUP_DIR" 2>/dev/null | wc -l | tr -d ' ')"
echo "starts $(grep -c '^systemctl --user start avalon-server$' "$HOME/calls")"
echo "restarts $(awk '/restart avalon-server/ {n++} END {print n+0}' "$HOME/calls")"`);
        expect(out, said).toEqual([
          "status 1",
          attempt === 1 ? "current old at 148" : "current new at 149",
          `backups ${attempt - 1}`,
          attempt === 1 ? "starts 1" : "starts 0",
          `restarts ${attempt - 1}`,
        ]);
        expect(said).toContain("could not verify avalon-server stopped");
        if (attempt === 1)
          expect(said).toContain("Could not confirm the previous build is running");
      }
    },
  );

  it("stops avalon-litestream before restoring statev2.sqlite on rollback and restarts it after avalon-server", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
LITESTREAM_STATE=active
LITESTREAM_ENABLED=1
orig_restore_db="$(declare -f restore_db)"
eval "\${orig_restore_db/restore_db ()/restore_db_real ()}"
restore_db() { echo "restore_db" >>"$HOME/calls"; restore_db_real "$@"; }
${deploy}
grep -E '^(systemctl --user (stop|start) avalon-litestream|restore_db|systemctl --user restart avalon-server)$' "$HOME/calls"`);
    expect(out, said).toEqual([
      "status 1",
      "systemctl --user restart avalon-server",
      "systemctl --user stop avalon-litestream",
      "restore_db",
      "systemctl --user restart avalon-server",
      "systemctl --user start avalon-litestream",
    ]);
  });

  it("stops a crash-looping (activating) avalon-litestream before restoring statev2.sqlite on rollback", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
LITESTREAM_STATE=activating
LITESTREAM_ENABLED=1
orig_restore_db="$(declare -f restore_db)"
eval "\${orig_restore_db/restore_db ()/restore_db_real ()}"
restore_db() { echo "restore_db" >>"$HOME/calls"; restore_db_real "$@"; }
${deploy}
grep -E '^(systemctl --user (stop|start) avalon-litestream|restore_db|systemctl --user restart avalon-server)$' "$HOME/calls"`);
    expect(out, said).toEqual([
      "status 1",
      "systemctl --user restart avalon-server",
      "systemctl --user stop avalon-litestream",
      "restore_db",
      "systemctl --user restart avalon-server",
      "systemctl --user start avalon-litestream",
    ]);
  });

  it("refuses to run restore_db when avalon-litestream fails to stop or stays activating", () => {
    for (const scenario of [
      { label: "stop-fail", vars: "LITESTREAM_STATE=active\nLITESTREAM_STOP_FAIL=1" },
      {
        label: "stays-activating",
        vars: "LITESTREAM_STATE=activating\nLITESTREAM_STAYS_STATE=activating",
      },
    ]) {
      const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
${scenario.vars}
orig_restore_db="$(declare -f restore_db)"
eval "\${orig_restore_db/restore_db ()/restore_db_real ()}"
restore_db() { echo "restore_db" >>"$HOME/calls"; restore_db_real "$@"; }
${deploy}
echo "restore_calls $(grep -c '^restore_db$' "$HOME/calls")"
echo "current_exists $(test -L "$CURRENT" && echo yes || echo no)"`);
      expect(out, `${scenario.label}: ${said}`).toEqual([
        "status 1",
        "restore_calls 0",
        "current_exists no",
      ]);
      expect(said, scenario.label).toContain("ROLLBACK STOPPED:");
      expect(said, scenario.label).toContain("stop_litestream_if_active");
      expect(said, scenario.label).toContain(
        "systemctl --user is-enabled --quiet avalon-litestream",
      );
    }
  });

  it("leaves avalon-litestream stopped and prints Litestream-safe recovery command when database restore fails", () => {
    const { out, said } = onFakeHost(`
NEW="$(build new 149)"
SERVER_STATE=failed
LITESTREAM_STATE=active
LITESTREAM_ENABLED=1
cp() { case "$*" in *.restoring) return 28 ;; esac; command cp "$@"; }
${deploy}
grep -E '^systemctl --user (stop|start) avalon-litestream$' "$HOME/calls"`);
    expect(out, said).toEqual(["status 1", "systemctl --user stop avalon-litestream"]);
    expect(said).toContain("ROLLBACK STOPPED:");
    expect(said).toContain("stop_litestream_if_active");
    expect(said).toContain(
      "systemctl --user is-enabled --quiet avalon-litestream 2>/dev/null || systemctl --user start avalon-litestream",
    );
  });
});

const drillHost = String.raw`
sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ln -sfn "$(build "$sha" 149)" "$CURRENT"
mkdir -p "$HOME/.config/avalon" "$HOME/proc/123" "$HOME/.cache/avalon-tmp" "$BACKUP_DIR"
printf 'AVALON_BUILD_COMMIT=%s\0' "$sha" >"$HOME/proc/123/environ"
update="$BACKUP_DIR/statev2-20261214T120000Z-aaaaaaaaaaaa.sqlite"
mkdir -p "$HOME/volume" "$HOME/.t3/userdata/secrets"
echo 'AVALON_BACKUP_DEST="'"$HOME"'/volume"' >"$HOME/.config/avalon/backup.env"
echo 11111111-1111-4111-8111-111111111111 >"$HOME/.t3/userdata/environment-id"
echo private >"$HOME/.t3/userdata/secrets/key"
echo private >"$SERVICE_ENV"
hash="$(printf hello | sha256sum | cut -d' ' -f1)"
blob="kin/blobs/$(echo "$hash" | cut -c1-2)/$hash"
mkdir -p "$HOME/.t3/userdata/$(dirname "$blob")"
printf hello >"$HOME/.t3/userdata/$blob"
sqlite3 "$DB" "CREATE TABLE avalon_blob_refs(sha256 TEXT); INSERT INTO avalon_blob_refs VALUES ('$hash');"
getent() { echo "user:x:1000:1000::$HOME:/bin/bash"; }
findmnt() {
  case "$*" in
    *TARGET*) echo /mnt/backup ;;
    *"$HOME/volume"*) if [ -e "$HOME/unmounted" ]; then echo /dev/data; else echo /dev/backup; fi ;;
    *) echo /dev/data ;;
  esac
}
export -f getent findmnt
backup() {
  bash "$(dirname "$SCRIPT")/backup.sh" --user "$(id -un)" --dest "$HOME/volume" --i-know-dest-is-encrypted >/dev/null
}
copy="$HOME/volume/avalon-$(date +%F)"
nightly="$copy/userdata/statev2.sqlite"
cat >"$HOME/drill" <<'BASH'
source "$(dirname "$SCRIPT")/restore-drill.sh" || exit 1
PROC_DIR="$HOME/proc"
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
systemctl() { [ "$*" = "--user show -P MainPID avalon-server" ] && echo 123; }
drill_main "$@"
BASH
`;

describe("avalon restore-drill.sh", () => {
  // The real nightly writer and restore checks use GNU find, stat and sha256sum.
  const onLinux = it.skipIf(HostProcess.Platform.defaultValue() !== "linux");
  onLinux(
    "checks the newest nightly on a copy, comparing older migrations and committed live WAL rows",
    () => {
      const { out, said } = onFakeHost(`
set -e
${drillHost}
backup
echo broken >"$update"
before=$(cksum "$nightly" "$update")
# The writer holds uncheckpointed and uncommitted rows while the drill runs.
export DB
node --input-type=module <<'JS'
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
const db = new DatabaseSync(process.env.DB);
db.exec("PRAGMA journal_mode=WAL; INSERT INTO avalon_sql_migrations VALUES (149, 'New'); INSERT INTO notes VALUES ('private'); BEGIN; INSERT INTO notes VALUES ('not committed')");
execFileSync("bash", [process.env.HOME + "/drill"], {stdio: "inherit"});
db.exec("ROLLBACK");
db.close();
JS
[ "$before" = "$(cksum "$nightly" "$update")" ] && echo "backups unchanged"
sqlite3 "$DB" 'SELECT count(*) FROM notes;'
[ -z "$(ls -A "$HOME/.cache/avalon-tmp")" ] && echo clean`);
      expect(out, said).toContain(
        "nightly: integrity and foreign keys OK; migrations 80/K148 (running 80/K149)",
      );
      expect(out).toContain("table backup live");
      expect(out).toContain("notes 1 2");
      expect(out.slice(-3)).toEqual(["backups unchanged", "2", "clean"]);
      expect(out.join(" ") + said).not.toContain("private");
    },
  );

  onLinux(
    "fetches the complete nightly backup from another server and removes what it fetched",
    () => {
      const { out, said } = onFakeHost(`
set -e
${drillHost}
sqlite3 "$DB" "INSERT INTO avalon_sql_migrations VALUES (149, 'New');"
backup
echo 'AVALON_BACKUP_DEST=sftp:away:/repo' >"$HOME/.config/avalon/backup.env"
mkdir -p "$HOME/.local/bin"
cat >"$HOME/.local/bin/restic" <<'SH'
#!/bin/bash
case "$*" in
  *--include*) exit 1 ;;
  *"stats latest --tag avalon-nightly"*) echo '{"total_size":40960}'; exit ;;
  *"restore latest --tag avalon-nightly"*) [ ! -e "$HOME/down" ] || exit 1 ;;
  *) exit 1 ;;
esac
cp -a "$HOME/volume" "\${!#}"
SH
chmod +x "$HOME/.local/bin/restic"
bash "$HOME/drill"
touch "$HOME/down"
bash "$HOME/drill" 2>&1 || echo "status $?"
[ -z "$(ls -A "$HOME/.cache/avalon-tmp")" ] && echo clean`);
      expect(out, said).toContain(
        "nightly: integrity and foreign keys OK; migrations 80/K149 (running 80/K149)",
      );
      expect(out.slice(-3)).toEqual([
        "restore-drill.sh: cannot fetch the newest backup from sftp:away:/repo",
        "status 1",
        "clean",
      ]);
    },
  );

  onLinux(
    "rejects an incomplete or damaged nightly even with a fresh update and an older good nightly",
    () => {
      const { out, said } = onFakeHost(`
set -e
${drillHost}
sqlite3 "$DB" "INSERT INTO avalon_sql_migrations VALUES (149, 'New');"
backup
cp -a "$copy" "$HOME/volume/avalon-2000-01-01"
sqlite3 "$DB" ".backup '$update'"
run() { bash "$HOME/drill" 2>&1 || echo "status $?"; }
touch "$HOME/unmounted"
run
rm "$HOME/unmounted"
printf wrong >"$copy/userdata/$blob"
run
printf hello >"$copy/userdata/$blob"
for item in userdata/secrets/key service.env userdata/environment-id userdata/kin/blobs userdata/statev2.sqlite files.txt; do
  mv "$copy/$item" "$HOME/removed"
  run
  mv "$HOME/removed" "$copy/$item"
done
echo 22222222-2222-4222-8222-222222222222 >"$copy/userdata/environment-id"
run
rm "$HOME/.config/avalon/backup.env"
run
[ -z "$(ls -A "$HOME/.cache/avalon-tmp")" ] && echo clean`);
      expect(
        out.filter((line) => line === "status 1"),
        said,
      ).toHaveLength(10);
      expect(out.join(" ")).toContain("Mount the backup volume");
      expect(out.join(" ")).toContain("blob in the copy is missing or damaged");
      expect(out.join(" ")).toContain("backup belongs to another environment");
      expect(out.join(" ") + said).not.toContain("private");
      expect(out.at(-1)).toBe("clean");
    },
  );

  onLinux(
    "fails on missing, old, corrupt, orphaned or incompatible nightlies and removes the copy",
    () => {
      const { out, said } = onFakeHost(`
set -e
${drillHost}
sqlite3 "$DB" "INSERT INTO avalon_sql_migrations VALUES (149, 'New');"
run() { bash "$HOME/drill" "$@" 2>&1 || echo "status $?"; }
sqlite3 "$DB" ".backup '$update'"
run
backup
touch -t 200001010000 "$nightly"
run
run --max-days 30000
printf corrupt | dd of="$nightly" conv=notrunc status=none
run
backup
sqlite3 "$nightly" "PRAGMA foreign_keys=OFF; CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER REFERENCES p); INSERT INTO c VALUES (1);"
source "$(dirname "$SCRIPT")/backup-layout.sh"
list_files "$copy" >"$copy/files.txt"
run
sqlite3 "$nightly" "DELETE FROM c; INSERT INTO avalon_sql_migrations VALUES (150, 'Future');"
run
sqlite3 "$nightly" "DELETE FROM avalon_sql_migrations WHERE migration_id=150; UPDATE avalon_sql_migrations SET name='other' WHERE migration_id=148;"
run
[ -z "$(ls -A "$HOME/.cache/avalon-tmp")" ] && echo clean`);
      expect(
        out.filter((line) => line.startsWith("status")),
        said,
      ).toEqual(Array(6).fill("status 1"));
      expect(out).toContain("restore-drill.sh: no nightly backup found");
      expect(out).toContain("restore-drill.sh: backup older than 2 days");
      expect(out).toContain(
        "nightly: integrity and foreign keys OK; migrations 80/K149 (running 80/K149)",
      );
      expect(out).toContain("restore-drill.sh: backup failed the SQLite integrity check");
      expect(out).toContain("restore-drill.sh: backup failed the foreign key check");
      expect(out.filter((line) => line.includes("incompatible migrations"))).toHaveLength(2);
      expect(out.at(-1)).toBe("clean");
    },
  );
});

describe("avalon retire-workers.sh", () => {
  it("prints a restart that reaches avalon's user manager from a bare login shell", () => {
    const retire = NodePath.resolve(import.meta.dirname, "../ops/avalon/host/retire-workers.sh");
    const { out, said } = onFakeHost(`
grep -q 'restart avalon-server: $(restart_hint)' "${retire}" || echo "leftovers print another restart"
eval "$(sed -n '/^restart_hint()/p' "${retire}")"
AVALON_USER="$(id -un)"
mkdir -p "$HOME/stubs"
printf '#!/bin/sh\\necho "systemctl $* XDG_RUNTIME_DIR=\${XDG_RUNTIME_DIR:-unset}" >>"$HOME/calls"\\n' >"$HOME/stubs/systemctl"
chmod +x "$HOME/stubs/systemctl"
: >"$HOME/calls"
env -i HOME="$HOME" PATH="$HOME/stubs:$PATH" LC_ALL=C bash --noprofile --norc -l -c "$(restart_hint)"
tail -n1 "$HOME/calls"`);
    expect(out, said).toEqual([
      `systemctl --user restart avalon-server XDG_RUNTIME_DIR=/run/user/${process.getuid?.()}`,
    ]);
  });
});

describe("avalon fleet-health.sh", () => {
  it("compares commits locally and isolates bad SSH sessions without printing remote text", () => {
    const { out, said } = onFakeHost(`
set -e
unset -f git
cd "$HOME"
git init -q
git config user.name test
git config user.email test@example.invalid
git commit -qm first --allow-empty
export FIRST=$(git rev-parse HEAD)
git commit -qm second --allow-empty
export LAST=$(git rev-parse HEAD)
mkdir bin
export PATH="$HOME/bin:$PATH"
mkfifo rendezvous hang
cat >bin/ssh <<'SSH'
#!/usr/bin/env bash
echo private-stderr >&2
[[ "$*" = *"-l avalon -- "* ]] || exit 255
target="\${!#}"
[[ "$target" = '~/t3code/ops/avalon/host/health.sh --json' ]] || exit 255
sha=$LAST
service=true
extra=''
backup='"ok":true,"detail":"60 min old"'
case " $* " in
  *" https.invalid "*) extra='"public":{"ok":false,"detail":"private-https"},' ;;
  *" nobackup.invalid "*) backup='"ok":false,"detail":"private-backup","value":"off"' ;;
  *" slow.invalid "*) exec cat "$HOME/hang" ;;
  *" down.invalid "*) exit 255 ;;
  *" broken.invalid "*) echo private-banner; exit 0 ;;
  *" incomplete.invalid "*) echo '{}'; exit 0 ;;
  *" old.invalid "*) read -r sha <"$HOME/rendezvous" ;;
  *" failed.invalid "*) echo "$FIRST" >"$HOME/rendezvous"; service=false ;;
esac
cat <<JSON
{$extra"service":{"ok":$service,"detail":"private-service"},"port":{"ok":true,"detail":"private-port"},
 "commit":{"ok":true,"detail":"$sha"},"migrations":{"ok":true,"detail":"80/K148"},
 "sandbox":{"ok":true,"detail":"private-name"},"account":{"ok":$service,"detail":"private-account"},
 "backup":{$backup},"disk":{"ok":true,"detail":"2048 MiB free"}}
JSON
[ "$service" = true ]
SSH
chmod +x bin/ssh
fleet="$(dirname "$SCRIPT")/fleet-health.sh"
echo "ready avalon@ready.invalid" >hosts
echo "$LAST $FIRST"
"$fleet" hosts HEAD
cat >hosts <<'HOSTS'
# No real hosts
slow slow.invalid
old old.invalid
down down.invalid
broken broken.invalid
incomplete incomplete.invalid
failed failed.invalid
nobackup nobackup.invalid
https https.invalid
HOSTS
"$fleet" hosts HEAD --timeout 1 || echo "status $?"
echo "bad root@private-target" >hosts
"$fleet" hosts HEAD || echo "status $?"
`);
    expect(said + out.join(" ")).not.toMatch(/private|\.invalid/);
    const [last, first] = out[0]!.split(" ");
    const fields = "migrations=80/K148 backup=60min disk=2048MiB";
    expect(out.slice(1), said).toEqual([
      `ready reachable commit=${last} behind=0 ${fields} AI=signed-in OK`,
      "slow unreachable FAIL: timed out",
      `old reachable commit=${first} behind=1 ${fields} AI=signed-in OK`,
      "down unreachable FAIL: SSH failed",
      "broken reachable FAIL: invalid health report",
      "incomplete reachable FAIL: invalid health report",
      `failed reachable commit=${last} behind=0 ${fields} AI=sign-in-needed FAIL: service is not stable`,
      `nobackup reachable commit=${last} behind=0 migrations=80/K148 backup=off disk=2048MiB AI=signed-in FAIL: nightly backups are off`,
      `https reachable commit=${last} behind=0 ${fields} AI=signed-in HTTPS=failed FAIL: check public address and certificate`,
      "status 1",
      "status 2",
    ]);
  });
});
