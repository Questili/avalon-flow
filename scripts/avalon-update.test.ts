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
  it("adopt-kin-host.sh moves its files once and keeps the running build", () => {
    const { out, said } = onFakeHost(String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"
unset -f git mv
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
rm -rf "$HOME/avalon-builds" "$HOME/avalon-current"
git init -q -b main "$HOME/origin" && git -C "$HOME/origin" commit -q --allow-empty -m old
git clone -q "$HOME/origin" "$HOME/t3code" && git -C "$HOME/t3code" branch -m kin
git -C "$HOME/origin" commit -q --allow-empty -m renamed
release="$(git -C "$HOME/origin" rev-parse HEAD)"
cd "$HOME"
mkdir -p .config/kin .config/systemd/user .local/bin .t3/kin-tools/bin .t3/userdata/kin/blobs kin-builds/old kin-update-backups
ln -s "$HOME/kin-builds/old" kin-current
printf 'KIN_NODE_VERSION=24.13.1\nKIN_REPO=%s\n' "$HOME/t3code" >.config/kin/kin-server.env
mkdir -p drive/kin-2026-12-01 && printf 'export KIN_BACKUP_DEST="%s"' "$HOME/drive" >.config/kin/backup.env
printf 'KIN_PUBLIC_URL=https://h01.example.org\nKIN_SET=old\nAVALON_SET=new\nOTHER=1\n' >.t3/service.env
echo '{}' >.t3/userdata/kin-backup-status.json
touch .config/systemd/user/kin-server.service .config/systemd/user/kin-backup.timer .local/bin/kin
systemctl() { case "$*" in *"show -P MainPID"*) echo 0 ;; *) echo "$*" >>"$HOME/calls" ;; esac; }
(set -euo pipefail; adopt_home "$release") || echo "failed"
(set -euo pipefail; adopt_home "$release") || echo "failed again"
echo "$(git -C t3code branch --show-current) $([ "$(git -C t3code rev-parse HEAD)" = "$release" ] && echo at the release)"
echo "current $(basename "$(readlink avalon-current)"), tools $(readlink .t3/kin-tools)"
ls -d avalon-update-backups .t3/avalon-tools/bin .t3/userdata/avalon-backup-status.json .t3/userdata/kin/blobs
ls -A .config/avalon .local/bin .config/systemd/user | tr '\n' ' '; echo
tr '\n' ' ' <.config/avalon/avalon-server.env | sed "s#$HOME#~#"; echo
tr '\n' ' ' <.config/avalon/backup.env | sed "s#$HOME#~#g"; echo; ls drive
tr '\n' ' ' <.t3/service.env; echo
grep -c '^Environment=KIN_' .config/systemd/user/avalon-server.service.d/kin.conf
grep -c 'disable --now kin-server.service' calls
(set -euo pipefail; finish_home) || echo "not updated yet"
mkdir -p "avalon-builds/$release" && ln -sfn "$HOME/avalon-builds/$release" avalon-current
(set -euo pipefail; finish_home) || echo "failed to finish"
tr '\n' ' ' <.t3/service.env; tr '\n' ' ' <.config/avalon/backup.env | sed "s#$HOME#~#g"; echo
ls -d kin-builds .t3/kin-tools .config/systemd/user/avalon-server.service.d/kin.conf 2>/dev/null || echo "old build gone"
tail -n1 calls`);
    expect(out, said).toEqual([
      "main at the release",
      "current old, tools avalon-tools",
      ".t3/avalon-tools/bin",
      ".t3/userdata/avalon-backup-status.json",
      ".t3/userdata/kin/blobs",
      "avalon-update-backups",
      ".config/avalon: avalon-server.env backup.env  .config/systemd/user: avalon-server.service.d  .local/bin: ",
      "AVALON_NODE_VERSION=24.13.1 AVALON_REPO=~/t3code ",
      'export KIN_BACKUP_DEST="~/drive" AVALON_BACKUP_DEST="~/drive" ',
      "avalon-2026-12-01",
      "KIN_PUBLIC_URL=https://h01.example.org KIN_SET=old AVALON_SET=new OTHER=1 AVALON_PUBLIC_URL=https://h01.example.org ",
      "4",
      "2",
      "not updated yet",
      'AVALON_SET=new OTHER=1 AVALON_PUBLIC_URL=https://h01.example.org AVALON_BACKUP_DEST="~/drive" ',
      "old build gone",
      "--user restart avalon-server",
    ]);
  });

  it("adopt-kin-host.sh leaves the server on while a backup runs", () => {
    const { out, said } = onFakeHost(String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"; set +e
unset -f git mv
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=Rhea GIT_AUTHOR_EMAIL=rhea@ambermill.test
export GIT_COMMITTER_NAME=Rhea GIT_COMMITTER_EMAIL=rhea@ambermill.test
git init -q -b main "$HOME/origin" && git -C "$HOME/origin" commit -q --allow-empty -m old
git clone -q "$HOME/origin" "$HOME/t3code"
cd "$HOME" && mkdir -p .config/kin
systemctl() { case "$*" in *"show -P MainPID kin-backup") echo 7 ;; *"show -P MainPID"*) echo 0 ;; *) echo "$*" >>"$HOME/calls" ;; esac; }
(set -euo pipefail; adopt_home "$(git -C origin rev-parse HEAD)") 2>&1; echo "status $?"
grep -E 'able --now' calls; ls -A .config`);
    expect(out, said).toEqual([
      "adopt-kin-host.sh: kin-backup is still running. No file moved, and what this stopped is on again.",
      "status 1",
      "--user disable --now kin-backup.timer",
      "--user enable --now kin-backup.timer",
      "kin",
    ]);
  });

  it("adopt-kin-host.sh copies what sandboxed agents wrote before it deletes their old folder", () => {
    const { out, said } = onFakeHost(String.raw`
source "$(dirname "$SCRIPT")/adopt-kin-host.sh"; set +e
unset -f mv sleep
OLD_AGENT="$HOME/kin-agent" NEW_AGENT="$HOME/avalon-agent" ACCOUNT=kin SCRIPT_DIR="$HOME/ops"
OLD="$OLD_AGENT/work" NEW="$NEW_AGENT/work"
mkdir -p "$OLD/quiet" "$OLD/busy" "$OLD/both" "$NEW" "$SCRIPT_DIR" "$HOME/kin-builds/old" "$HOME/avalon-builds/new"
mkdir -p "$HOME/.config/avalon" "$HOME/.config/systemd/user/avalon-server.service.d"
touch "$HOME/.config/avalon/avalon-server.env"
ln -sfn "$HOME/kin-builds/old" "$HOME/avalon-current"
for name in quiet busy both; do echo 1 >"$OLD/$name/plan.md"; done
id() { case "$*" in -u) echo 0 ;; "-u kin") echo 1000 ;; *) return 1 ;; esac; }
in_home() { shift; (set -euo pipefail; "$@"); }
adopt_home() { :; }
getent() { echo "kin:x:1000:1000::$HOME:/bin/bash"; }
runuser() { shift 3; "$@"; }
# Nothing outside this throwaway home.
rm() { local a mine=(); for a; do case "$a" in "$HOME"/* | [!/]*) mine+=("$a") ;; esac; done; command rm "${"$"}{mine[@]}"; }
setup() { printf '#!/bin/sh
exit %s
' "$1" >"$SCRIPT_DIR/setup.sh"; chmod +x "$SCRIPT_DIR/setup.sh"; }
run() { (set -euo pipefail; main "$@") >"$HOME/said" 2>&1; echo "$* status $?, $(grep -c 'now update' "$HOME/said") now update"; }
plans() { (cd "$1" && grep -r . . | sort | tr '
' ' '); echo; }
setup 1; run; plans "$NEW"
setup 0; run; plans "$NEW"
# Until update.sh ends, agents still write in the old sandbox; after it, in the new one.
echo 2 >"$OLD/busy/plan.md"; echo 2 >"$OLD/both/plan.md"; mkdir "$OLD/late"; echo 1 >"$OLD/late/plan.md"
ln -sfn "$HOME/avalon-builds/new" "$HOME/avalon-current"
echo 3 >"$NEW/both/plan.md"; echo 2 >"$NEW/quiet/plan.md"
run; plans "$NEW"
echo 3 >"$OLD/late/plan.md"; echo 4 >"$OLD/both/plan.md"
mv "$NEW" "$NEW.away"; run --finish; ls "$OLD" | tr '
' ' '; echo; mv "$NEW.away" "$NEW"
run --finish; plans "$NEW"; [ -e "$OLD" ] || echo "old sandbox gone"`);
    const copied = "./both/plan.md:1 ./busy/plan.md:1 ./quiet/plan.md:1 ";
    const after = (late: number, both: number) =>
      `./both/from-before-the-update/plan.md:${both} ./both/plan.md:3 ./busy/plan.md:2 ./late/plan.md:${late} ./quiet/plan.md:2 `;
    expect(out, said).toEqual([
      "status 1, 0 now update",
      "",
      " status 0, 1 now update",
      copied,
      " status 0, 0 now update",
      after(1, 2),
      "--finish status 1, 0 now update",
      "both busy late quiet ",
      "--finish status 0, 0 now update",
      after(3, 4),
      "old sandbox gone",
    ]);
  });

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
git -C origin checkout -qb fix && sed -i s/=old/=fixed/ origin/ops/kin/host/update.sh && git -C origin commit -qam fix
git -C origin checkout -q main && git -C origin mv ops/kin ops/avalon && git -C origin commit -qm renamed
run() { bash "$(dirname "$SCRIPT")/update-kin-host.sh" "$@" 2>&1 | grep -E 'copy deploys|Nothing changed' | sed -E "s/[0-9a-f]{40}/<sha>/"; git -C t3code log -1 --format=%s; }
run main "$(at main)"
run fix "$(at main)"
run fix "$(at fix)"
rm kin-current; run fix "$(at fix)"`);
    expect(out, said).toEqual([
      "update-kin-host.sh: <sha> is a build from after the rename. Move the host first (adopt-kin-host.sh). Nothing changed.",
      "last-kin",
      "update-kin-host.sh: <sha> is not on origin/fix. Nothing changed.",
      "last-kin",
      "fixed copy deploys fix from refs/remotes/origin/fix",
      "fix",
      "update-kin-host.sh: This host has moved, or isn't one from before the rename; use ~/t3code/ops/avalon/host/update.sh. Nothing changed.",
      "fix",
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
    for (const [version, answers, status, current] of [
      [5, 1, 0, "new"],
      [6, 1, 42, "new"],
      [6, 0, 1, "old"],
    ] as const) {
      const { out, said } = onFakeHost(`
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
echo "kept $(sqlite3 "$DB.failed-bbbbbbbbbbbb" "SELECT max(migration_id) FROM avalon_sql_migrations;")"`);
    expect(out, said).toEqual([
      "status 1",
      "current old",
      "database at 148: before the update",
      "kept 149",
    ]);
    expect(said).toContain("didn't stay up (ActiveState=failed NRestarts=0)");
    expect(said).toContain("restored the database from");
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
        "/home has 100 free, and the update needs 1.1M there (the database backup, room to migrate and roll back the database, the new build, and 0 to spare)",
      ]);
      expect(said).toMatch(
        /^update\.sh: not enough disk space: \/home has 5\.0G free, and the update needs 5\.1G there \(the database backup, room to migrate and roll back the database, and 5\.0G to spare\)\. Nothing changed; the server still runs \S+\/old\.$/m,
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
  for n in $(seq -w 1 12); do touch "$BACKUP_DIR/statev2-202601\${n}T000000Z-aaaaaaaaaaaa.sqlite"; done
  prune_backups
  echo "kept $(ls "$BACKUP_DIR" | wc -l | tr -d ' ')"
done`);
      expect(out).toEqual(["kept 10", "kept 3", "kept 10", "kept 10"]);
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
git() {
  case "$*" in
    *"branch --show-current"*) echo main ;;
    *"merge-base --is-ancestor $SHA refs/remotes/origin/main"*) return 0 ;;
    *"merge-base --is-ancestor"*) return 1 ;;
    *"rev-parse --verify --quiet $SHA^{commit}"*) echo "$SHA" ;;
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
    "vp run build:desktop") [ -f "$NEW/.branded" ] && package ;;
    "node scripts/avalon-served-brand.ts"*) shift && "${process.execPath}" "$@" || return ;;
  esac
}
TITLE="Avalon Flow" SHORT_NAME="Avalon Flow" FAVICON="${repoRoot}/branding/assets/apps/web/public/favicon.ico"
package() {
  local client=apps/server/dist/client
  mkdir -p "$client" apps/server/dist/visual-lib
  touch apps/server/dist/bin.mjs apps/server/dist/visual-lib/{echarts,mermaid,d3}.js
  cp -R "${repoRoot}"/branding/assets/apps/web/public/. "$client"
  cp "$FAVICON" "$client/favicon.ico"
  printf '<!doctype html><html><head><title>%s</title><link rel="icon" href="/favicon.ico"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest"></head></html>' "$TITLE" >"$client/index.html"
  printf '{ "name": "Avalon Flow", "short_name": "%s", "icons": [{ "src": "/icon-192x192.png" }] }' "$SHORT_NAME" >"$client/manifest.webmanifest"
}
${packaged}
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
echo "typst" >"$HOME/.t3/avalon-tools/typst"
ln -s /nonexistent/target "$HOME/.t3/avalon-tools/kept-link"
echo "font" >"$HOME/.local/share/fonts/a.ttf"
sync_agent_tools
echo "sync-status $?"
echo "node-exists $(test -x "$AGENT_TOOLS_DIR/mise/installs/node/26.14.0/bin/node" && echo yes || echo no)"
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
    *rev-parse*) echo "$SHA" ;;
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
    const failedExplicit = runScenario(`(main --sync-tools); echo "status $?"`);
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
cat >"$HOME/drill" <<'BASH'
source "$(dirname "$SCRIPT")/restore-drill.sh" || exit 1
PROC_DIR="$HOME/proc"
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
systemctl() { [ "$*" = "--user show -P MainPID avalon-server" ] && echo 123; }
drill_main "$@"
BASH
`;

describe("avalon restore-drill.sh", () => {
  it("checks the newest snapshot on a copy, comparing older migrations and committed live WAL rows", () => {
    const { out, said } = onFakeHost(`
set -e
${drillHost}
echo 'AVALON_BACKUP_DEST="'"$HOME"'/volume"' >"$HOME/.config/avalon/backup.env"
nightly="$HOME/volume/avalon-2026-12-14/userdata/statev2.sqlite"
mkdir -p "$(dirname "$nightly")"
echo broken >"$update"
touch -t 200001010000 "$update"
sqlite3 "$DB" ".backup '$nightly'"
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
  });

  it("fails on missing, old, corrupt, orphaned or incompatible backups and removes the copy", () => {
    const { out, said } = onFakeHost(`
set -e
${drillHost}
sqlite3 "$DB" "INSERT INTO avalon_sql_migrations VALUES (149, 'New');"
run() { bash "$HOME/drill" "$@" 2>&1 || echo "status $?"; }
run
sqlite3 "$DB" ".backup '$update'"
touch -t 200001010000 "$update"
run
run --max-days 30000
echo corrupt >"$update"
run
rm "$update"
sqlite3 "$DB" ".backup '$update'"
sqlite3 "$update" "PRAGMA foreign_keys=OFF; CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER REFERENCES p); INSERT INTO c VALUES (1);"
run
sqlite3 "$update" "DELETE FROM c; INSERT INTO avalon_sql_migrations VALUES (150, 'Future');"
run
sqlite3 "$update" "DELETE FROM avalon_sql_migrations WHERE migration_id=150; UPDATE avalon_sql_migrations SET name='other' WHERE migration_id=148;"
run
[ -z "$(ls -A "$HOME/.cache/avalon-tmp")" ] && echo clean`);
    expect(
      out.filter((line) => line.startsWith("status")),
      said,
    ).toEqual(Array(6).fill("status 1"));
    expect(out).toContain("restore-drill.sh: no backup found");
    expect(out).toContain("restore-drill.sh: backup older than 2 days");
    expect(out).toContain(
      "update: integrity and foreign keys OK; migrations 80/K149 (running 80/K149)",
    );
    expect(out).toContain("restore-drill.sh: backup failed the SQLite integrity check");
    expect(out).toContain("restore-drill.sh: backup failed the foreign key check");
    expect(out.filter((line) => line.includes("incompatible migrations"))).toHaveLength(2);
    expect(out.at(-1)).toBe("clean");
  });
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
