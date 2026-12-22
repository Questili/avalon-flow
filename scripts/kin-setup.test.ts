// oxlint-disable effecttsgo/node-builtin-import -- Runs the real host setup script in --dry-run mode.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

const HOST_DIR = NodePath.resolve(import.meta.dirname, "../ops/kin/host");
const SCRIPT = NodePath.join(HOST_DIR, "setup.sh");

function runSetup(args: ReadonlyArray<string>) {
  const result = NodeChildProcess.spawnSync("bash", [SCRIPT, ...args], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

describe("kin setup.sh agent fence", () => {
  it("previews the root and kin steps in order without accepting an unchecked release", () => {
    const preview = (commit: string) =>
      NodeChildProcess.spawnSync(
        "/bin/bash",
        [NodePath.join(HOST_DIR, "install.sh"), "--dry-run", commit],
        {
          encoding: "utf8",
          env: { PATH: "/no-tools" },
        },
      );
    const { status, stdout, stderr } = preview("abcdef123456");
    expect(status, stderr).toBe(0);
    expect(stdout).toMatch(
      /0\. .*\/root\/kin-ops[\s\S]*1\. .*setup.sh[\s\S]*2\. .*mise.*vp.*claude.*codex[\s\S]*3\. .*t3code.*update.sh abcdef123456[\s\S]*4\. .*setup.sh[\s\S]*health.sh[\s\S]*bin.mjs auth pairing create/,
    );
    expect(preview("--tip").status).toBe(2);
  });

  it("prints every fence action and all six checklist lines in --dry-run", () => {
    const { status, stdout, stderr } = runSetup([
      "--dry-run",
      "--user",
      "kintestdry",
      "--agent-user",
      "kinagentdry",
    ]);
    expect(status, stderr).toBe(0);
    expect(stdout).toContain(
      "+ useradd --system --user-group --no-create-home --home-dir /var/lib/kin-agent --shell",
    );
    expect(stdout).toContain("kinagentdry");
    expect(stdout).toContain("+ install -d -m 0755 -o root -g root /var/lib/kin-agent");
    expect(stdout).toContain(
      "+ install -d -m 0700 -o kinagentdry -g kinagentdry /var/lib/kin-agent/work",
    );
    // A run's home lives in its unit's private /tmp, so setup makes no homes/ folder.
    expect(stdout).not.toContain("/var/lib/kin-agent/homes");
    expect(stdout).toContain(
      "+ install -d -m 2750 -o kintestdry -g kinagentdry /var/lib/kin-agent/in",
    );
    expect(stdout).toContain(
      "+ install -d -m 2750 -o kintestdry -g kinagentdry /var/lib/kin-agent/tools",
    );
    expect(stdout).toContain("/opt/kin-agent");
    expect(stdout).toContain("/etc/kin-agent/version");
    expect(stdout).toContain("/etc/systemd/system/kin-agent.slice");
    expect(stdout).toContain("/etc/systemd/system/kin-agent.socket");
    expect(stdout).toContain("/etc/systemd/system/kin-agent@.service");
    expect(stdout).not.toContain("kin-agent-firewall.service");
    expect(stdout).not.toContain("firewall.nft");
    expect(stdout).toContain("+ systemctl daemon-reload");
    expect(stdout).toContain("+ systemctl enable --now kin-agent.socket");
    // The version file goes in last, once the units it names are installed and loaded.
    const versionInstall = stdout.search(/^\+ install -m 0644 .* \/etc\/kin-agent\/version$/m);
    expect(versionInstall).toBeGreaterThan(stdout.indexOf("+ systemctl daemon-reload"));
    expect(versionInstall).toBeGreaterThan(
      stdout.indexOf("+ systemctl enable --now kin-agent.socket"),
    );
    expect(stdout).toContain("agent user kinagentdry exists, no login, no extra groups");
    expect(stdout).toContain("agent folders owned correctly (/var/lib/kin-agent)");
    expect(stdout).toContain(
      "agent runner socket listening (/run/kin-agent/runner.sock, kintestdry only)",
    );
    expect(stdout).toMatch(/sandbox tools installed \(bubblewrap.*socat; ripgrep\)/);
    expect(stdout).toMatch(/sandbox can start here \(AppArmor: .*; nested sandboxes refused\)/);
    expect(stdout).toContain(
      "fence self-test: an agent run can't read ~kintestdry/.t3 or another job's folder, can't reach this computer's services, reaches Avalon's MCP port and the internet, can't start a sandbox of its own",
    );
    expect(stdout).toContain("Dry run: nothing was changed.");
  });

  it("refuses root, matching user, invalid usernames, and non-dedicated existing accounts for --agent-user", () => {
    const asRoot = runSetup(["--dry-run", "--user", "kintestdry", "--agent-user", "root"]);
    expect(asRoot.status).toBe(1);
    expect(asRoot.stderr).toContain("Refusing:");

    const sameUser = runSetup(["--dry-run", "--user", "kintestdry", "--agent-user", "kintestdry"]);
    expect(sameUser.status).toBe(1);
    expect(sameUser.stderr).toContain("must be different");

    const badName = runSetup(["--dry-run", "--user", "kintestdry", "--agent-user", "bad;name"]);
    expect(badName.status).toBe(1);
    expect(badName.stderr).toContain("not a valid Linux username");

    if (HostProcess.Platform.defaultValue() === "linux") {
      const nobody = runSetup(["--dry-run", "--user", "kintestdry", "--agent-user", "nobody"]);
      expect(nobody.status).toBe(1);
      expect(nobody.stderr).toContain("Refusing:");
    }
  });

  it("ships consistent fence units matching the F1'-F2' contract and no legacy firewall files", () => {
    expect(NodeFS.existsSync(NodePath.join(HOST_DIR, "kin-agent.nft"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(HOST_DIR, "kin-agent-firewall.service"))).toBe(false);

    const version = NodeFS.readFileSync(NodePath.join(HOST_DIR, "fence-version"), "utf8").trim();
    expect(version).toContain("FENCE_VERSION=5");
    expect(version).toContain("FENCE_MCP_PORT=@T3CODE_PORT@");

    const slice = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent.slice"), "utf8");
    expect(slice).toContain("CPUWeight=10");
    expect(slice).toContain("IOWeight=10");
    expect(slice).toContain("MemoryMax=75%");
    expect(slice).toContain("TasksMax=25%");

    const socket = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent.socket"), "utf8");
    expect(socket).not.toContain("kin-agent-firewall.service");
    expect(socket).toContain("ListenStream=/run/kin-agent/runner.sock");
    expect(socket).toContain("Accept=yes");
    expect(socket).toContain("SocketUser=@KIN_USER@");
    expect(socket).toContain("SocketMode=0600");

    const service = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent@.service"), "utf8");
    expect(service).not.toContain("kin-agent-firewall.service");
    expect(service).not.toMatch(/^ProcSubset=/m);
    expect(service).not.toMatch(/^ProtectKernelTunables=/m);
    expect(service).not.toMatch(/^InaccessiblePaths=.*\/mnt/m);
    // H1: root unit must NEVER resolve, mount, or execute any path under @KIN_HOME@.
    expect(service).not.toContain("@KIN_HOME@");
    expect(service).not.toContain("@KIN_TOOLS@");
    expect(service).toContain("ConditionPathExists=/opt/kin-agent/runner.ts");
    expect(service).toContain("User=@AGENT_USER@");
    expect(service).toContain("Group=@AGENT_USER@");
    expect(service).toContain("ExecStart=/opt/kin-agent/node /opt/kin-agent/runner.ts");
    expect(service).toContain("KillMode=control-group");
    expect(service).toContain("Slice=kin-agent.slice");
    expect(service).toContain("OOMPolicy=continue");
    expect(service).toContain("Environment=KIN_MCP_PORT=@T3CODE_PORT@");
    expect(service).toContain("Environment=TMPDIR=/tmp/kin-runner");
    expect(service).toContain("Environment=PATH=/usr/bin:/bin");
    expect(service).toContain("Environment=KIN_AGENT_ROOT=/var/lib/kin-agent");
    expect(service).toContain("ProtectHome=tmpfs");
    expect(service).toContain("ProtectSystem=strict");
    expect(service).toContain("TemporaryFileSystem=/run:ro");
    expect(service).toContain(
      "BindReadOnlyPaths=-/run/systemd/resolve/stub-resolv.conf -/run/systemd/resolve/resolv.conf",
    );
    expect(service).toContain("TemporaryFileSystem=/mnt:ro");
    expect(service).toContain("BindReadOnlyPaths=-/mnt/wsl/resolv.conf");
    expect(service).toContain("ReadWritePaths=/var/lib/kin-agent/work\n");
    expect(service).toContain("ReadOnlyPaths=/var/lib/kin-agent/in /var/lib/kin-agent/tools");
    expect(service).toContain("PrivateTmp=yes");
    expect(service).toContain("PrivateIPC=yes");
    expect(service).toContain("NoNewPrivileges=yes");
    expect(service).toContain("AppArmorProfile=-kin-agent-bwrap");
    expect(service).toContain("ProtectProc=invisible");
    // Either setting covers part of /proc, and the kernel then refuses the sandbox's own /proc.
    expect(service).not.toMatch(/^ProtectKernelLogs=/m);
    expect(service).not.toMatch(/^ProtectHostname=/m);
    expect(service).toContain("RestrictNamespaces=user net mnt pid");
    expect(service).toContain("RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK");
    expect(service).toContain(
      "SystemCallFilter=~io_uring_setup io_uring_enter io_uring_register request_key ptrace process_vm_readv process_vm_writev",
    );
    expect(service).toContain("SystemCallErrorNumber=EPERM");
    expect(service).toContain("InaccessiblePaths=-/media -/run/WSL");

    // AppArmor branch must never install a host-wide unconfined /usr/bin/bwrap profile.
    const setupText = NodeFS.readFileSync(SCRIPT, "utf8");
    expect(setupText).not.toContain("profile bwrap /usr/bin/bwrap");
    expect(setupText).not.toContain("/etc/apparmor.d/bwrap\n");
    expect(setupText).toContain('property="NoNewPrivileges=yes"');
    expect(setupText).toContain('property="AppArmorProfile=-kin-agent-bwrap"');
    expect(setupText).toContain("print_selftest_diagnostics");
  });

  it("detaches every root-to-user runuser/sudo invocation with setsid and redirected stdin (TIOCSTI defense)", () => {
    const rawLines = NodeFS.readFileSync(SCRIPT, "utf8").split("\n");
    // Join backslash-continued lines into logical commands while preserving line numbers.
    const statements: Array<{ readonly line: number; readonly text: string }> = [];
    for (let i = 0; i < rawLines.length; i++) {
      let text = rawLines[i]!;
      const startLine = i + 1;
      while (text.endsWith("\\") && i + 1 < rawLines.length) {
        text = `${text.slice(0, -1)} ${rawLines[++i]!.trim()}`;
      }
      statements.push({ line: startLine, text: text.trim() });
    }

    const invocations: Array<{
      readonly index: number;
      readonly line: number;
      readonly text: string;
    }> = [];
    for (let i = 0; i < statements.length; i++) {
      const { line, text } = statements[i]!;
      if (text.startsWith("#") || text.startsWith("say ") || text.startsWith("echo ")) continue;
      if (/\b(runuser|sudo)\s+-u\b/.test(text)) {
        invocations.push({ index: i, line, text });
      }
    }

    expect(invocations.length).toBeGreaterThanOrEqual(4);

    let setsidCount = 0;
    for (const inv of invocations) {
      const hasSetsid = /\bsetsid\s+-w\s+(runuser|sudo)\s+-u\b/.test(inv.text);
      if (hasSetsid) {
        setsidCount++;
      } else {
        // Only allowed as the immediate `else` fallback of a `command -v setsid` guard.
        const prev1 = statements[inv.index - 1]?.text ?? "";
        const prev2 = statements[inv.index - 2]?.text ?? "";
        const isSetsidElseFallback = prev1 === "else" || (prev2 === "else" && prev1.endsWith("|"));
        expect(
          isSetsidElseFallback,
          `setup.sh:${inv.line} runs unprivileged code without setsid -w: ${inv.text}`,
        ).toBe(true);
      }

      const prevText = statements[inv.index - 1]?.text ?? "";
      const hasRedirectedStdin =
        /<\/dev\/null\b/.test(inv.text) ||
        /<"\$[A-Za-z_][A-Za-z0-9_]*"/.test(inv.text) ||
        prevText.endsWith("|");
      expect(
        hasRedirectedStdin,
        `setup.sh:${inv.line} runs unprivileged code without redirecting stdin away from root's tty: ${inv.text}`,
      ).toBe(true);
    }

    // Both primary helpers must detach with setsid -w and </dev/null.
    expect(setsidCount).toBeGreaterThanOrEqual(4);
    const setupText = NodeFS.readFileSync(SCRIPT, "utf8");
    expect(setupText).toMatch(/setsid -w runuser -u "\$account" -- "\$@" <\/dev\/null/);
    expect(setupText).toMatch(/setsid -w sudo -u "\$KIN_USER" -H env[\s\S]*?"\$@" <\/dev\/null/);
  });
});
