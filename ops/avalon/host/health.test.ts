// oxlint-disable effecttsgo/node-builtin-import -- Sources the real host health script in bash against a throwaway home.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

const HEALTH_SCRIPT = NodePath.resolve(import.meta.dirname, "health.sh");
const INSTALL_SCRIPT = NodePath.resolve(import.meta.dirname, "install.sh");
const AVALON_CLI_SCRIPT = NodePath.resolve(import.meta.dirname, "avalon");
const SHA = "a".repeat(40);

const BASE_HARNESS = String.raw`
set -u
mkdir -p "$HOME/.t3/userdata" "$HOME/avalon-builds" "$HOME/proc/123"
dir="$HOME/avalon-builds/${SHA}"
mkdir -p "$dir/apps/server/dist" "$dir/apps/server/src/persistence/Migrations" \
  "$dir/apps/server/src/avalon/persistence/migrations" "$dir/ops/avalon/host"
touch "$dir/apps/server/dist/bin.mjs" "$dir/apps/server/src/persistence/Migrations/080_Last.ts" \
  "$dir/apps/server/src/avalon/persistence/migrations/K148_Last.ts"
echo FENCE_VERSION=5 >"$dir/ops/avalon/host/fence-version"
ln -s "$dir" "$HOME/avalon-current"
printf 'AVALON_BUILD_COMMIT=${SHA}\0' >"$HOME/proc/123/environ"

DB="$HOME/.t3/userdata/statev2.sqlite"
sqlite3 "$DB" "
  CREATE TABLE effect_sql_migrations (migration_id INTEGER, name TEXT);
  CREATE TABLE avalon_sql_migrations (migration_id INTEGER, name TEXT);
  INSERT INTO effect_sql_migrations VALUES (80, 'Last');
  INSERT INTO avalon_sql_migrations VALUES (27, 'Auth'), (148, 'Last');
  CREATE TABLE auth_sessions (session_id TEXT PRIMARY KEY, subject TEXT, scopes TEXT, revoked_at TEXT, expires_at TEXT);
  CREATE TABLE avalon_auth_paired_sessions (session_id TEXT PRIMARY KEY);
"

source "$HEALTH_SCRIPT" || exit 1
id() { if [ "$1" = -un ]; then echo avalon; else command id "$@"; fi; }
PROC_DIR="$HOME/proc"
FENCE_MARKER="$HOME/version"
printf 'FENCE_VERSION=5\nFENCE_MCP_PORT=3773\n' >"$FENCE_MARKER"
systemctl() {
  case "$*" in
    *"-P ActiveState avalon-server"*) echo active ;;
    *"-P MainPID avalon-server"*) echo 123 ;;
    *"-P NRestarts"*) echo 0 ;;
    *"is-enabled --quiet avalon-server"*) return 0 ;;
    *"is-enabled --quiet avalon-backup.timer"*) return 0 ;;
  esac
}
curl() { return 0; }
disk_of() { echo "/ 2147483648"; }
date() { case "$1" in +%s%3N) echo 1800000000000 ;; +%s) echo 1800000000 ;; esac; }
SIGNED=1
timeout() {
  if [ "$2" = codex ]; then return "$SIGNED"; fi
  echo '{"loggedIn":false}'
}
pair_owner() {
  sqlite3 "$DB" "
    INSERT INTO auth_sessions VALUES (
      'owner-1', 'owner',
      '[\"orchestration:read\",\"orchestration:operate\",\"settings:write\",\"providers:manage\",\"environment:maintain\",\"preview:operate\",\"diagnostics:read\",\"terminal:read\",\"terminal:operate\",\"source-control:write\",\"filesystem:read\",\"filesystem:write\",\"relay:read\",\"access:read\",\"access:write\",\"relay:write\"]',
      NULL, '2099-01-01T00:00:00Z'
    );
    INSERT INTO avalon_auth_paired_sessions VALUES ('owner-1');
  "
}
`;

function runHealth(program: string) {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-health-"));
  try {
    const result = NodeChildProcess.spawnSync("bash", ["-c", `${BASE_HARNESS}\n${program}`], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, HEALTH_SCRIPT, LC_ALL: "C" },
    });
    return {
      out: result.stdout.trim() === "" ? [] : result.stdout.trim().split("\n"),
      said: result.stderr,
    };
  } finally {
    NodeFS.rmSync(home, { recursive: true, force: true });
  }
}

describe("avalon health.sh flags and bootstrap readiness", () => {
  it("ignores CLI login in key-only mode and accepts a ready provider without reading its key", () => {
    const { out } = runHealth(`
SIGNED=0
for value in TRUE yES On 1; do
  echo AVALON_API_KEY_ONLY=$value >"$SERVICE_ENV"
  provider_account_ready || echo needs-key
done
mkdir -p "$HOME/.t3/caches"
echo '{"enabled":true,"installed":true,"setup":{"apiKey":"configured"},"status":"ready","auth":{"status":"authenticated"}}' >"$HOME/.t3/caches/personal.json"
provider_account_ready && echo ready`);
    expect(out).toEqual(["needs-key", "needs-key", "needs-key", "needs-key", "ready"]);
  });

  it("parses --bootstrap and --json in either order and rejects unknown flags with exit 2", () => {
    const { out, said } = runHealth(`
(health_main --bootstrap --json); echo "status $?"
(health_main --json --bootstrap); echo "status $?"
(health_main --unknown); echo "status $?"
(health_main --json --bogus); echo "status $?"`);

    expect(JSON.parse(out[0]!).readiness).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(out[1]).toBe("status 0");
    expect(JSON.parse(out[2]!).readiness).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(out[3]).toBe("status 0");
    expect(out[4]).toBe("status 2");
    expect(out[5]).toBe("status 2");
    expect(said).toContain("Usage: health.sh [--bootstrap] [--json]");
  });

  it("reports updated phone AI accounts path and tolerates unset backup.env only under --bootstrap", () => {
    const { out, said } = runHealth(`
pair_owner
# Paired, not signed in, backups unset
(health_main --json --bootstrap); echo "status $?"
# Paired, signed in, backups unset (install.sh rerun case)
SIGNED=0
(health_main --bootstrap --json); echo "status $?"
(health_main --json); echo "status $?"
# Backups configured and good -> operational in both modes
mkdir -p "$(dirname "$BACKUP_ENV")" && echo 'AVALON_BACKUP_DEST=/backup' >"$BACKUP_ENV"
echo '{"ok":true,"lastGoodAt":1799996400000}' >"$BACKUP_STATUS"
(health_main --bootstrap --json); echo "status $?"
(health_main --json); echo "status $?"
# Sandbox mismatch fails in both bootstrap and normal modes
echo FENCE_VERSION=4 >"$FENCE_MARKER"
(health_main --bootstrap --json); echo "status $?"
(health_main --json); echo "status $?"`);

    const needsSignIn = JSON.parse(out[0]!);
    expect(needsSignIn.account.detail, said).toContain("Settings → AI accounts");
    expect(needsSignIn.account.detail).not.toContain("This computer");
    expect(needsSignIn.account.detail).not.toContain("Agents & automation");
    expect(needsSignIn.readiness, said).toMatchObject({
      ok: true,
      value: "owner_setup_required",
    });
    expect(needsSignIn.readiness.detail).toContain("Settings → AI accounts");
    expect(needsSignIn.readiness.detail).not.toContain("This computer");
    expect(out[1]).toBe("status 0");

    const bootstrapBackupsPending = JSON.parse(out[2]!);
    expect(bootstrapBackupsPending.backup).toMatchObject({ ok: false, value: "off" });
    expect(bootstrapBackupsPending.readiness).toEqual({
      ok: true,
      detail:
        "backups_pending: configure nightly backups in ~/.config/avalon/backup.env before team use",
      value: "backups_pending",
    });
    expect(out[3]).toBe("status 0");

    const normalBackupsMissing = JSON.parse(out[4]!);
    expect(normalBackupsMissing.readiness).toMatchObject({ ok: false, value: "unhealthy" });
    expect(out[5]).toBe("status 1");

    const bootstrapOperational = JSON.parse(out[6]!);
    expect(bootstrapOperational.readiness).toEqual({
      ok: true,
      detail: "operational",
      value: "operational",
    });
    expect(out[7]).toBe("status 0");

    const normalOperational = JSON.parse(out[8]!);
    expect(normalOperational.readiness).toEqual({
      ok: true,
      detail: "operational",
      value: "operational",
    });
    expect(out[9]).toBe("status 0");

    const bootstrapSandboxFail = JSON.parse(out[10]!);
    expect(bootstrapSandboxFail.sandbox.ok).toBe(false);
    expect(bootstrapSandboxFail.readiness).toMatchObject({ ok: false, value: "unhealthy" });
    expect(out[11]).toBe("status 1");

    const normalSandboxFail = JSON.parse(out[12]!);
    expect(normalSandboxFail.sandbox.ok).toBe(false);
    expect(normalSandboxFail.readiness).toMatchObject({ ok: false, value: "unhealthy" });
    expect(out[13]).toBe("status 1");
  });

  it("fails while the lists wait to move under a build that shows only Spaces", () => {
    const { out, said } = runHealth(`
sqlite3 "$DB" "CREATE TABLE avalon_records (title TEXT); INSERT INTO avalon_records VALUES ('Old task');"
health_main --bootstrap | grep -c "lists"
mkdir -p "$dir/apps/server/src/avalon/spaceEngine"
touch "$dir/apps/server/src/avalon/spaceEngine/engine.ts"
health_main --bootstrap | grep "lists"
echo "status \${PIPESTATUS[0]}"
sqlite3 "$DB" "CREATE TABLE avalon_engine_movein (org_id TEXT); INSERT INTO avalon_engine_movein VALUES ('o');"
health_main --bootstrap | grep -c "lists"`);
    expect(out[0], said).toBe("0");
    expect(out[1], said).toMatch(/^FAIL lists: .*update\.sh [0-9a-f]{40} --rehearse\. If/);
    expect(out[2]).toBe("status 1");
    expect(out[3]).toBe("0");
  });

  it("prints operator-ordered next steps without AVALON_PUBLIC_URL and real auth pairing create with AVALON_PUBLIC_URL", () => {
    const { out, said } = runHealth(`
# Without AVALON_PUBLIC_URL
(health_main --bootstrap --json); echo "status $?"
# With AVALON_PUBLIC_URL set in service.env
echo 'AVALON_PUBLIC_URL="https://h01.example.org"' >"$SERVICE_ENV"
curl() {
  case "$*" in
    *https://h01.example.org/.well-known/t3/environment*) echo certificate; return 0 ;;
    *) return 0 ;;
  esac
}
openssl() { read -r cert; [ "$cert" = certificate ] && [ "$*" = 'x509 -noout -checkend 1209600' ]; }
(health_main --bootstrap --json); echo "status $?"
# With backups configured and healthy (AI account still unsigned)
mkdir -p "$(dirname "$BACKUP_ENV")" && echo 'AVALON_BACKUP_DEST=/backup' >"$BACKUP_ENV"
echo '{"ok":true,"lastGoodAt":1799996400000}' >"$BACKUP_STATUS"
(health_main --bootstrap --json); echo "status $?"
# With backups configured and healthy, without AVALON_PUBLIC_URL
rm -f "$SERVICE_ENV"
(health_main --bootstrap --json); echo "status $?"`);

    const withoutPublic = JSON.parse(out[0]!);
    const unsetDetail: string = withoutPublic.readiness.detail;
    expect(withoutPublic.readiness, said).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(unsetDetail).toContain("public-address.sh <dns-name>");
    expect(unsetDetail).toContain("auth pairing create --base-url https://<dns-name> --ttl 30m");
    expect(unsetDetail).toContain("Settings → AI accounts");
    expect(unsetDetail).toContain("backup.env");
    expect(unsetDetail).not.toContain("bin.mjs pair ");
    expect(unsetDetail.indexOf("public-address.sh")).toBeLessThan(
      unsetDetail.indexOf("backup.env"),
    );
    expect(unsetDetail.indexOf("backup.env")).toBeLessThan(
      unsetDetail.indexOf("auth pairing create"),
    );
    expect(unsetDetail.indexOf("auth pairing create")).toBeLessThan(
      unsetDetail.indexOf("Settings → AI accounts"),
    );
    expect(out[1]).toBe("status 0");

    const withPublic = JSON.parse(out[2]!);
    const setDetail: string = withPublic.readiness.detail;
    expect(withPublic.public, said).toMatchObject({ ok: true });
    expect(withPublic.readiness, said).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(setDetail).toContain("backup.env");
    expect(setDetail).toContain("auth pairing create --base-url https://h01.example.org --ttl 30m");
    expect(setDetail.indexOf("backup.env")).toBeLessThan(setDetail.indexOf("auth pairing create"));
    expect(setDetail).not.toContain("public-address.sh");
    expect(setDetail).not.toContain("bin.mjs pair ");
    expect(out[3]).toBe("status 0");

    const withBackups = JSON.parse(out[4]!);
    const backedUpDetail: string = withBackups.readiness.detail;
    expect(withBackups.backup, said).toMatchObject({ ok: true });
    expect(withBackups.readiness, said).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(backedUpDetail).not.toContain("backup.env");
    expect(backedUpDetail).toContain(
      "auth pairing create --base-url https://h01.example.org --ttl 30m",
    );
    expect(backedUpDetail).toContain("Settings → AI accounts");
    expect(out[5]).toBe("status 0");

    const withBackupsNoUrl = JSON.parse(out[6]!);
    const backedUpNoUrlDetail: string = withBackupsNoUrl.readiness.detail;
    expect(withBackupsNoUrl.backup, said).toMatchObject({ ok: true });
    expect(withBackupsNoUrl.readiness, said).toMatchObject({ ok: true, value: "ready_to_pair" });
    expect(backedUpNoUrlDetail).not.toContain("backup.env");
    expect(backedUpNoUrlDetail).toContain("public-address.sh <dns-name>");
    expect(backedUpNoUrlDetail).toContain(
      "auth pairing create --base-url https://<dns-name> --ttl 30m",
    );
    expect(out[7]).toBe("status 0");

    const missingServiceEnv = NodePath.join(
      NodeOS.tmpdir(),
      `avalon-nonexistent-${process.pid}.env`,
    );
    const dryUnset = NodeChildProcess.spawnSync("bash", [INSTALL_SCRIPT, "--dry-run", SHA], {
      encoding: "utf8",
      env: {
        ...process.env,
        AVALON_PUBLIC_URL: "",
        AVALON_SERVICE_ENV: missingServiceEnv,
        LC_ALL: "C",
      },
    });
    expect(dryUnset.status, dryUnset.stderr).toBe(0);
    expect(dryUnset.stdout).toContain("public-address.sh <dns-name>");
    expect(dryUnset.stdout).toContain("backup.env");
    expect(dryUnset.stdout).toContain(
      "auth pairing create --base-url https://<dns-name> --ttl 30m",
    );
    expect(dryUnset.stdout).toContain("Settings → AI accounts");
    expect(dryUnset.stdout.indexOf("public-address.sh")).toBeLessThan(
      dryUnset.stdout.indexOf("backup.env"),
    );
    expect(dryUnset.stdout.indexOf("backup.env")).toBeLessThan(
      dryUnset.stdout.indexOf("auth pairing create"),
    );
    expect(dryUnset.stdout).not.toContain("bin.mjs pair");
    expect(dryUnset.stdout).not.toContain("This computer");

    const drySet = NodeChildProcess.spawnSync("bash", [INSTALL_SCRIPT, "--dry-run", SHA], {
      encoding: "utf8",
      env: {
        ...process.env,
        AVALON_PUBLIC_URL: "https://h01.example.org",
        AVALON_SERVICE_ENV: missingServiceEnv,
        LC_ALL: "C",
      },
    });
    expect(drySet.status, drySet.stderr).toBe(0);
    expect(drySet.stdout).toContain("backup.env");
    expect(drySet.stdout).toContain(
      "auth pairing create --base-url https://h01.example.org --ttl 30m",
    );
    expect(drySet.stdout).toContain("Settings → AI accounts");
    expect(drySet.stdout.indexOf("backup.env")).toBeLessThan(
      drySet.stdout.indexOf("auth pairing create"),
    );
    expect(drySet.stdout).not.toContain("public-address.sh");
    expect(drySet.stdout).not.toContain("bin.mjs pair");
  });

  it("avalon wrapper pins execution to AVALON_NODE_VERSION via mise when configured", () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-cli-"));
    try {
      const binDir = NodePath.join(home, ".local/bin");
      const cfgDir = NodePath.join(home, ".config/avalon");
      NodeFS.mkdirSync(binDir, { recursive: true });
      NodeFS.mkdirSync(cfgDir, { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(cfgDir, "avalon-server.env"),
        'AVALON_NODE_VERSION="26.14.0"\n',
      );
      NodeFS.writeFileSync(
        NodePath.join(binDir, "mise"),
        '#!/usr/bin/env bash\nprintf "MISE:%s|%s|%s\\n" "$AVALON_ENABLED" "$T3CODE_HOME" "$*"\n',
        { mode: 0o755 },
      );
      const result = NodeChildProcess.spawnSync("bash", [AVALON_CLI_SCRIPT, "lead", "list"], {
        encoding: "utf8",
        env: { HOME: home, PATH: "/usr/bin:/bin", LC_ALL: "C" },
      });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout.trim()).toBe(
        `MISE:true|${home}/.t3|exec node@26.14.0 -- node ${home}/avalon-current/apps/server/dist/bin.mjs avalon lead list`,
      );
    } finally {
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  });
});
