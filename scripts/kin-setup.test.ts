// @effect-diagnostics nodeBuiltinImport:off - Runs the real host setup script in --dry-run mode.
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
    expect(stdout).toContain(
      "+ install -d -m 0700 -o kinagentdry -g kinagentdry /var/lib/kin-agent/homes",
    );
    expect(stdout).toContain(
      "+ install -d -m 2750 -o kintestdry -g kinagentdry /var/lib/kin-agent/in",
    );
    expect(stdout).toContain("/etc/kin-agent/firewall.nft");
    expect(stdout).toContain("/etc/kin-agent/version");
    expect(stdout).toContain("/etc/systemd/system/kin-agent-firewall.service");
    expect(stdout).toContain("/etc/systemd/system/kin-agent.socket");
    expect(stdout).toContain("/etc/systemd/system/kin-agent@.service");
    expect(stdout).toContain("+ systemctl daemon-reload");
    expect(stdout).toContain(
      "+ systemctl enable --now kin-agent-firewall.service kin-agent.socket",
    );
    expect(stdout).toContain("agent user kinagentdry exists, no login, no extra groups");
    expect(stdout).toContain("agent folders owned correctly (/var/lib/kin-agent)");
    expect(stdout).toContain(
      "agent runner socket listening (/run/kin-agent/runner.sock, kintestdry only)",
    );
    expect(stdout).toContain(
      "agent firewall loaded (agents reach only port 3773 on this computer)",
    );
    expect(stdout).toMatch(/Landlock on \((setpriv|kernel) can fence a folder/);
    expect(stdout).toContain(
      "fence self-test: an agent run can't read ~kintestdry/.t3, can't reach 127.0.0.1:<other port>, can write its own folder",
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

  it("ships consistent fence templates and version file", () => {
    const version = NodeFS.readFileSync(NodePath.join(HOST_DIR, "fence-version"), "utf8").trim();
    expect(version).toBe("FENCE_VERSION=1");

    const nft = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent.nft"), "utf8");
    expect(nft).toContain("table inet kin_agent {");
    expect(nft).toContain("type filter hook output priority -150; policy accept;");
    expect(nft).toContain(
      'meta skuid "@AGENT_USER@" ip daddr 127.0.0.1 tcp dport @T3CODE_PORT@ accept',
    );
    expect(nft).toContain(
      'meta skuid "@AGENT_USER@" ip daddr 127.0.0.53 meta l4proto { udp, tcp } th dport 53 accept',
    );
    expect(nft).toContain('meta skuid "@AGENT_USER@" fib daddr type local reject');
    expect(nft).toContain('meta skuid "@AGENT_USER@" oifname { "docker0", "br-*" } reject');
    expect(nft).toContain('meta skuid "@AGENT_USER@" ip daddr 169.254.0.0/16 reject');
    expect(nft).toContain('meta skuid "@AGENT_USER@" ip6 daddr fd00:ec2::254 reject');
    expect(nft).toContain('meta skuid "@AGENT_USER@" jump internet');
    expect(nft).toMatch(/chain internet \{\s*\}/);

    const socket = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent.socket"), "utf8");
    expect(socket).toContain("Requires=kin-agent-firewall.service");
    expect(socket).toContain("ListenStream=/run/kin-agent/runner.sock");
    expect(socket).toContain("Accept=yes");
    expect(socket).toContain("SocketUser=@KIN_USER@");
    expect(socket).toContain("SocketMode=0600");

    const service = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent@.service"), "utf8");
    expect(service).toContain("User=@AGENT_USER@");
    expect(service).toContain("Group=@AGENT_USER@");
    expect(service).toContain("ExecStart=/usr/bin/python3 -I /opt/kin-agent/runner.py");
    expect(service).toContain("KillMode=control-group");
    expect(service).toContain("ProtectHome=tmpfs");
    expect(service).toContain("ProtectSystem=strict");
    expect(service).toContain("TemporaryFileSystem=/run:ro");
    expect(service).toContain(
      "BindReadOnlyPaths=-/run/systemd/resolve/stub-resolv.conf -/run/systemd/resolve/resolv.conf",
    );
    expect(service).toContain("ReadWritePaths=/var/lib/kin-agent/work /var/lib/kin-agent/homes");
    expect(service).toContain("PrivateTmp=yes");
    expect(service).toContain("PrivateIPC=yes");
    expect(service).toContain("NoNewPrivileges=yes");
    expect(service).toContain("ProtectProc=invisible");
    expect(service).toContain("ProcSubset=pid");
    expect(service).toContain("RestrictNamespaces=yes");
    expect(service).toContain("RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6");
    expect(service).toContain("InaccessiblePaths=-/mnt -/media -/run/WSL");

    const fw = NodeFS.readFileSync(NodePath.join(HOST_DIR, "kin-agent-firewall.service"), "utf8");
    expect(fw).toContain("After=local-fs.target nftables.service");
    expect(fw).toContain("PartOf=nftables.service");
    expect(fw).toContain("Before=kin-agent.socket");
    expect(fw).toContain("ExecStart=/usr/sbin/nft -f /etc/kin-agent/firewall.nft");
  });
});
