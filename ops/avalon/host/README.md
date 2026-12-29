# Avalon Flow host

Avalon was named Kin until December 2026. Move a host set up before then once, before its next update: see [A host from before the rename](#a-host-from-before-the-rename).

Runs the Avalon Flow server from a source build on the always-on Linux machine, as the dedicated `avalon` user. Design and reasons: [triggers spec, "Running on the Avalon Flow host"](../../../docs/avalon/specs/triggers.md#running-on-the-avalon-flow-host).

Running a client company's host (day one, updates, a lost device, restores, moves, a client leaving): [Running a client's Avalon Flow host](../../../docs/operations/avalon-client-hosts.md).

| File                                                  | What it does                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `setup.sh`                                            | As root, from `/root/avalon-ops`: creates `avalon` and the powerless `avalon-agent` user, installs sandbox tools (`bubblewrap`, `socat`, `ripgrep`), handles AppArmor, turns on linger, masks sleep, installs units and policy, prints a checklist.                                                    |
| `public-address.sh`                                   | As root, from `/root/avalon-ops`: puts nginx and a renewable HTTPS certificate in front of the loopback server and sets `AVALON_PUBLIC_URL`.                                                                                                                                                           |
| `avalon`                                              | Wrapper installed to `~avalon/.local/bin/avalon` by `setup.sh` so an avalon shell can run the current build's `avalon` CLI against `~/.t3` with `AVALON_ENABLED=true`.                                                                                                                                 |
| `policy.json`                                         | Root-owned managed host policy installed to `/etc/t3code/policy.json` by `setup.sh` (locks linked environments, guest sharing, workflows, telemetry, browser cookie import, and updates off).                                                                                                          |
| `avalon-server.service`                               | The server, as a systemd user unit for `avalon`. Restarts 15 seconds after any exit and never gives up.                                                                                                                                                                                                |
| `avalon-agent.socket`, `avalon-agent@.service`        | Root-installed, socket-activated runner units (`/run/avalon-agent/runner.sock`, `avalon`-only) that spawn each fenced agent run as `avalon-agent` without sudo, running `@anthropic-ai/sandbox-runtime` (bubblewrap) inside.                                                                           |
| `avalon-agent.slice`                                  | Shared systemd slice capping aggregate CPU/IO weight, RAM (`75%`) and tasks (`25%`) across all concurrent fenced agent runs.                                                                                                                                                                           |
| `fence-version`                                       | The host fence version (`FENCE_VERSION=7`), installed to `/etc/avalon-agent/version`.                                                                                                                                                                                                                  |
| `backup.sh`, `avalon-backup.{service,timer}`          | Nightly backup of `~/.t3/userdata` and `service.env` to an encrypted volume, keeping 14 days.                                                                                                                                                                                                          |
| `litestream.yml.example`, `avalon-litestream.service` | Optional continuous SQLite WAL replication of `statev2.sqlite` to an encrypted S3/R2 bucket (1s sync interval).                                                                                                                                                                                        |
| `update.sh`                                           | As `avalon`: builds the named commit in its own worktree, syncs agent toolchains into `/var/lib/avalon-agent/tools`, runs contract tests, then switches `~/avalon-current` to it and restarts. Also does the first build (`--sync-tools` refreshes tools alone).                                       |
| `restore.sh`, `restore.md`                            | As `avalon`: stages and checks a backup (SQLite integrity/FKs, migration heads, UUID `environment-id` format/match, referenced blobs, regular files/dirs only), moves existing data aside on `--replace-existing`, swaps safely under a lock, starts services, and runs `health.sh`. See `restore.md`. |
| `adopt-kin-host.sh`                                   | As root, once: moves a host set up under the name Kin onto today's names and into Spaces (see [A host from before the rename](#a-host-from-before-the-rename)).                                                                                                                                        |
| `update-kin-host.sh`                                  | As `kin`, on a host not moved yet: deploys an urgent fix from its own branch (see [An urgent fix before the move](#an-urgent-fix-before-the-move)).                                                                                                                                                    |
| `retire-workers.sh`                                   | As root, once: removes what the retired workers installed and lists what they left in avalon's files; keeps the GitHub App.                                                                                                                                                                            |
| `clean-temp.sh`, `avalon-temp-clean.{service,timer}`  | Hourly: removes avalon's old temporary files (see Storage).                                                                                                                                                                                                                                            |
| `wipe-company.sh`                                     | As `avalon`: dry-runs or wipes one leaving client company's data on the host after exact company-name confirmation, then prints and saves a secret-free receipt and operator checklist.                                                                                                                |

## An avalon shell

Every `avalon` step below runs in an avalon shell. `sudo -iu avalon` starts no user session, so point `systemctl --user` at avalon's user manager first:

```bash
sudo -iu avalon
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"
export XDG_RUNTIME_DIR=/run/user/$(id -u)
```

`update.sh`, `health.sh`, `restore.sh` and `restore-drill.sh` set this themselves.

## Install

On a fresh Ubuntu 24.04 host (amd64 or arm64), use the SHA that passed the [release check](../../../docs/operations/avalon-release.md). Copy that release’s `ops/avalon/host/install.sh` to `/root/install.sh` as a root-owned file, mode 0700. Never run a root step from a checkout another user can write, including `~avalon/t3code`.

Allow outbound access to nodejs.org, mise.run, vite.plus, claude.ai, chatgpt.com, opencode.ai, antigravity.google, npm and GitHub. A clean install took about 12 minutes on 2 vCPUs and used 17 GB. Start with at least 40 GB of disk.

Use `sudo /root/install.sh --api-key-only <commit>` to require API keys for all four AI accounts. On an existing host, set `AVALON_API_KEY_ONLY=true` in `~/.t3/service.env` or set `limits.apiKeyOnly` to `true` in `/etc/t3code/policy.json` and restart the server. Setup preserves the policy switch when refreshing the shipped settings. The environment switch accepts `1`, `true`, `yes` or `on` in any case and survives rollbacks. Prefer it when rolling back to a build that rejects the new policy field. Builds predating API-key-only mode ignore the environment switch, so keep enforcement on a supporting build. Either switch enforces the limit. Turn both off to restore subscription sign-in. Existing CLI logins stay in their original profiles.

In **Settings → AI accounts**, turn on a provider, install its CLI if missing, then save a key. OpenCode uses a Zen key. A gateway must speak the same API as the selected provider. When the agent fence is on, use a public domain name on HTTPS port 443. Settings installs sync verified vendor CLIs to the Linux fence automatically. To change the address, enter the key again and set the custom HTTPS base URL, or leave the URL empty to return to the default. Use **Load models** if the CLI needs to connect before listing models.

Run these commands from an operator shell, replacing `<commit>` with the checked SHA:

```bash
sudo /root/install.sh <commit>                          # first install or retry
sudo -iu avalon ./t3code/ops/avalon/host/health.sh            # add --json for one object
sudo -iu avalon ./t3code/ops/avalon/host/update.sh <commit>   # later releases
```

`install.sh --dry-run <commit>` prints the plan without root, network or writes. The installer fast-forwards a clean root clone to the named commit, verifies the runner’s Node download against its SHA-256 checksum and runs the steps below. Retry the same command after an interruption. It preserves an existing `.env` and skips a build already current. It adds the support address **Settings → Help & guides → Support & diagnostics** shows (`AVALON_SUPPORT_EMAIL`, by default `support@avalonflow.com`, or `--support-email <address>`) to `~/.t3/service.env` only when that file sets none. The server runs from `~/avalon-current`, not the source clone.

**Finish by hand.** On a fresh host, `install.sh` runs `health.sh --bootstrap`, prints `SETUP backup`, `SETUP account`, and `OK readiness: ready_to_pair` (with the next-step commands, not a link), and exits `0`. A nonzero exit (`Host checks failed`) is a real failure to fix before continuing. Plain `health.sh` (without `--bootstrap`) exits nonzero until backups and AI sign-in are in place.

- Operator: set up [remote access](#link-the-laptop-and-phone) (`public-address.sh`) and give the first pairing link (`auth pairing create --base-url ... --ttl 30m`) privately to the owner.
- Operator: configure [push notification keys](#phone-notifications) and a separate encrypted [backup volume](#backups). Start the first backup with `systemctl --user start avalon-backup` as avalon.
- Owner: sign in under **Settings → AI accounts**. No credentials go into the install command.

Run health again. Exit 0 means all checks passed. It compares the process commit with the current build, checks both migration heads and the installed sandbox version and port, and requires at least 1 GiB free on the database disk. Backup age includes the latest update snapshot, but a local snapshot never excuses a failed, missing or over-36-hour-old nightly backup. The account check uses the last ready API key status or, when permitted, the Claude and Codex CLI sign-ins. It does not make a paid request. JSON has one `{ok, detail}` entry per check.

### Check several hosts

Keep a file outside Git with one `name ssh-target` per line, for example `h01 flow-01`. Use neutral labels, not company or person names. Set up key access and verify each host key as `avalon` first. From your local clone:

```bash
ops/avalon/host/fleet-health.sh ~/.config/avalon/hosts origin/main
```

The checks run in parallel as `avalon` with a 40-second limit per host (override with `--timeout 60`). Each line shows the running commit, commits missing from the named local revision (`behind`), migrations, backup age, free disk and AI sign-in. Lag alone isn't a failed check. A `?` means unknown. On `FAIL` the command exits nonzero: check SSH for an unreachable host, fetch missing history locally for a comparison failure, or run `~/t3code/ops/avalon/host/health.sh` as `avalon` there for the next steps. In JSON, failed checks can also include a `value` when the measurement is available.

### Manual fallback

0. Root: `git clone --branch main https://github.com/Questili/avalon-flow /root/avalon-ops`. Check out the approved SHA there. Install `curl git gh git-filter-repo gitleaks sqlite3 pkg-config libsecret-1-dev gcc` from apt and a root-owned Node ≥22.12 with npm for the sandbox.
1. Root: `/root/avalon-ops/ops/avalon/host/setup.sh --prepare`. This defers the checklist until step 4.
2. In an avalon shell: `curl -fsSL https://mise.run | sh`, then `mise use -g node@<engines.node>` from the release’s package.json. Install Vite+ with the same lines as step 2 of `install.sh` (its own installer, not the npm package, which cannot build). Use the same step’s vendor installers for Claude Code, Codex, OpenCode and Antigravity.
3. As avalon: `git clone --branch main https://github.com/Questili/avalon-flow ~/t3code && cd ~/t3code && cp .env.example .env && ops/avalon/host/update.sh <commit>`.
4. Root: `/root/avalon-ops/ops/avalon/host/setup.sh` at the same SHA. Check the full checklist, then finish by hand as above.

### How the unit finds Node

`ExecStart` runs `/usr/bin/env mise exec node@${AVALON_NODE_VERSION} -- node …`. systemd doesn't expand variables in the executable path, so `env` finds `mise` on the unit's `PATH` (`~/.local/bin` first, then mise's shims, then the system directories). `setup.sh` and `update.sh` write `PATH`, `AVALON_ENABLED=true`, `AVALON_CHECKOUT=~/avalon-current`, `AVALON_NODE_VERSION` (the build's `engines.node`) and `TMPDIR` (see Storage) into `~/.config/avalon/avalon-server.env`, so a Node bump in the repo moves the server with it.

Owner overrides such as `T3CODE_LAN=true` go in `~/.t3/service.env`, which the unit reads and the backup copies. The unit reads it before `avalon-server.env`, so it can't change `PATH`, the build or the Node version.

On a phone, the invite and pairing pages offer to open their link in the app at `https://app.avalonflow.app/kin/join`, an address only Avalon Flow's store app can claim; the link stays in the fragment, and is spent only once the person chooses the app's button or the browser. A fork whose app registers another scheme sets `AVALON_APP_SCHEME` (such as `kin-preview`) in `~/.t3/service.env` and restarts avalon-server; its invite and pairing pages then open that scheme instead.

Team memory is the owner's switch in **Settings → Memory**, taking effect on the next reply. Until the owner sets it once, `AVALON_TEAM_MEMORY=on` in `~/.t3/service.env` is its starting value (unset or any other value is off): while it is off, a chat other people read gets no memory at all, and your own chats, the Memory page and its suggestions work as before.

## Agent fence

`setup.sh` also prepares a second, powerless system user (`avalon-agent`, no login shell, no extra groups) and runs each fenced agent inside Anthropic's pinned `@anthropic-ai/sandbox-runtime` (`0.0.83`, backed by `bubblewrap` on Linux) inside a root-installed systemd unit, with no sudo and no per-user nftables firewall:

- **Service home permissions:** if `~avalon` is readable or searchable by others, `setup.sh` tightens it with `chmod o-rwx` so `avalon-agent` cannot read `~avalon` even outside systemd. If another account legitimately reads from `~avalon`, undo that with `chmod o+rx ~avalon`.
- **Folders (`/var/lib/avalon-agent`, `/opt/avalon-agent`):** `/var/lib/avalon-agent` is owned by `root:root` (`0755`); `work/` is owned by `avalon-agent` (`0700`); each run's home lives in its unit instance's private `/tmp`, which no other run can see and systemd removes when the instance stops, however it stops (an older install's empty `homes/` folder is no longer used); `in/` and `tools/` are owned by `avalon:avalon-agent` (`2750`) so Avalon Flow can stage read-only inputs and synced toolchains for runs without root ever resolving paths inside `~avalon`. `/opt/avalon-agent` is root-owned (`0755`) and holds the runner, Node binary, and pinned `@anthropic-ai/sandbox-runtime` (`0.0.83`), installed by `setup.sh` from `/root/avalon-ops/ops/avalon/agent` with zero symlinks.
- **Sandbox tools:** `setup.sh` installs `bubblewrap`, `socat` and `ripgrep` from apt when missing (running `apt-get update` only when installing) and checks for non-setuid `bwrap`, version `>= 0.8`, and the CVE-2026-87766 / USN-8779-1 fix (`0.11.1-1ubuntu0.2` on 26.04, `0.9.0-1ubuntu0.2` on 24.04, or upstream `0.12.0`). If a prerequisite is missing or bubblewrap is too old, `setup.sh` skips the fence parts with a clear message and finishes the rest of host setup instead of aborting.
- **AppArmor user-namespace lock:** `setup.sh` never edits or deletes an existing AppArmor profile, never reloads all of AppArmor, and never relaxes `/usr/bin/bwrap` for every user on the host:
  - **Restriction off (sysctl absent or `0`, e.g. WSL2 / Debian):** writes nothing.
  - **Ubuntu 26.04 stock `/etc/apparmor.d/bwrap-userns-restrict` only:** writes nothing (`srt` runs in `allowAllUnixSockets: true` mode with `--disable-userns`, so its seccomp helper is never invoked).
  - **Both stock and `/etc/apparmor.d/bwrap` present:** writes nothing and prints a note; if the existing profile blocks `bwrap`, `setup.sh` leaves it untouched and skips the fence with a clear message.
  - **Ubuntu 24.04 with restriction on and no bwrap profile:** installs a private copy of `/usr/bin/bwrap` at `/opt/avalon-agent/bwrap` (`0750 root:avalon-agent`, executable only by `avalon-agent` and root) and loads `/etc/apparmor.d/avalon-agent-bwrap` scoped strictly to `/opt/avalon-agent/bwrap` (never `/usr/bin/bwrap`), or skips the fence if `apparmor_parser` cannot load it.
- **Socket-activated runner (`avalon-agent.socket`, `avalon-agent@.service`, `avalon-agent.slice`):** `/run/avalon-agent/runner.sock` is owned by `avalon` (`0600`) with `Accept=yes`. Each connection runs root-owned `/opt/avalon-agent/node /opt/avalon-agent/runner.ts` as `avalon-agent` inside `avalon-agent.slice` (`CPUWeight=10`, `IOWeight=10`, `MemoryMax=75%`, `TasksMax=25%` across all concurrent runs) with `OOMPolicy=continue` (so the runner can report `oomKilled` before `KillMode=control-group` reaps the cgroup), `ProtectHome=tmpfs`, `ProtectSystem=strict`, `TemporaryFileSystem=/run:ro` (binding back only `/run/systemd/resolve/stub-resolv.conf` and `resolv.conf`), `TemporaryFileSystem=/mnt:ro` (binding back only `/mnt/wsl/resolv.conf` so WSL2 DNS works while Windows drives stay hidden), `ReadOnlyPaths=/var/lib/avalon-agent/in /var/lib/avalon-agent/tools`, `PrivateTmp=yes`, `PrivateDevices=yes`, `PrivateIPC=yes`, `ProtectProc=invisible`, `RestrictNamespaces=user net mnt pid`, `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK`, `SystemCallFilter=~io_uring_setup io_uring_enter io_uring_register request_key ptrace process_vm_readv process_vm_writev`, `NoNewPrivileges=yes`, and `AVALON_MCP_PORT` rendered from `~/.t3/service.env`. Root never resolves, mounts, or executes any path under `~avalon`.
- **Updating toolchains vs updating the runner:** `update.sh` syncs `avalon`'s local toolchains including the Codex, OpenCode and Antigravity executables (`mise/installs`, `claude`, `avalon-tools`, `fonts`) into `/var/lib/avalon-agent/tools` as `avalon` without root; after upgrading a CLI directly as `avalon`, run `~/t3code/ops/avalon/host/update.sh --sync-tools` to refresh them. Updating the root-owned runner code or pinned `@anthropic-ai/sandbox-runtime` in `/opt/avalon-agent` requires running `sudo git -C /root/avalon-ops pull --ff-only && sudo /root/avalon-ops/ops/avalon/host/setup.sh` (and `update.sh` reminds you if `/opt/avalon-agent` lags behind a new build).
- **What is blocked and what runs outside bubblewrap (blast radius):**
  - Inside bubblewrap (`--unshare-net`, `--unshare-pid`, `--unshare-user`, `--disable-userns`), the agent sees only its own job folder and private loopback, cannot reach host loopback/LAN/Docker/metadata/abstract sockets, and reaches the web only through `srt`'s proxy (and Avalon Flow's MCP port through the in-sandbox forwarder). Raw TCP (`ssh` to arbitrary hosts, remote DBs), UDP, QUIC, and `ping` do not work inside the fence.
  - **Gatekeeper blast radius (plainly):** the runner, `srt`'s HTTP/SOCKS proxy, host-side `socat` bridges, and launch-time `rg` run _outside_ bubblewrap's network and folder namespace as `avalon-agent` with `ReadWritePaths=/var/lib/avalon-agent/work` and `ReadOnlyPaths=/var/lib/avalon-agent/in`. A code-execution bug in the proxy, `socat`, or `rg` would break both the network namespace and per-turn separation — reaching other active runs' work folders under `/var/lib/avalon-agent/work` (not their homes or sign-ins, which sit in each instance's private `/tmp`) as well as host loopback/LAN/Docker/metadata services and host abstract Unix sockets as `avalon-agent`. It still cannot reach `avalon`'s database, SSH keys, memory deploy key, or home folder (`~avalon/.t3`, `~avalon/.ssh`, `~avalon/.config/avalon` stay protected by the separate OS user and `ProtectHome=tmpfs`).
- **macOS hosts (for comparison):** macOS runs the same `srt` library via Seatbelt as the same user (no second user, "fence only"). Because macOS lacks a private loopback namespace, fenced agents on macOS cannot run their own loopback dev servers or drive a headless browser on loopback, and Go MCP clients that bypass proxies for loopback do not work there.
- **The switch:** installing the fence turns nothing on. `AVALON_AGENT_FENCE` defaults to `off`; the server uses the fence only with `AVALON_AGENT_FENCE=on` in `~/.t3/service.env` (unset or any other value means off, and agents run as before). When `AVALON_AGENT_FENCE=on`:
  - **What runs fenced:** delegated tasks (default `internet: none`, reaching only their provider's hosts) and owner leads (`internet: full` through `srt`'s proxy, blocking loopback/LAN/Docker/metadata) on hooked drivers (`claudeAgent`, `opencode` and the ACP drivers `acpRegistry`, `antigravity`, `kiro`, `fx`). Each fenced run works inside its own `/var/lib/avalon-agent/work/<thread>` folder and has no direct access to host workspaces or attachments outside staged `/var/lib/avalon-agent/in/<thread>`.
  - **Refused fail-closed:** Codex (shared app-server) is refused fail-closed for fenced turns (owner leads and delegated tasks; shared chats still run), and unhooked providers (`cursor`, `grok`, `pi`, `muse`, etc.) are refused fail-closed for every Avalon thread including shared chats.
- **Sign-ins inside the fence:** a fenced run gets its provider's sign-in from the server's environment (and Claude's `settings.json` auth env routed through the credential proxy); no sign-in file is ever copied in, and nothing is copied back.
  - **Claude:** API key / token auth (`ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`, or a subscription token made once with `claude setup-token` and set as `CLAUDE_CODE_OAUTH_TOKEN` in `~/.t3/service.env`). The stored `~/.claude` OAuth login (`~/.claude/.credentials.json`), `apiKeyHelper`, and Bedrock/Vertex/Foundry (`AWS_*` and cloud sign-ins) are not passed into the fence (so runs relying on them fail to sign in), non-HTTPS `ANTHROPIC_BASE_URL` values with a key present are refused fail-closed by the runner, `ANTHROPIC_CUSTOM_HEADERS` is stripped from the fenced child environment, and fenced owner leads receive no GitHub token (`gh` is not signed in).
  - **Codex:** refused fail-closed for fenced turns (`AVALON_AGENT_FENCE=on`). T3 runs one shared app-server for every thread, so a fenced thread would need its own, and the ChatGPT login's token socket doesn't cross into the fence.
  - **Other providers** OpenCode and Antigravity can use their own API keys through the credential proxy. Kiro and fx run inside the fence without provider sign-in. Cursor, Grok, Pi and Muse aren't hooked, so with `AVALON_AGENT_FENCE=on` they are refused fail-closed for all Avalon work.
  - **Linux:** the real sign-ins stay outside the sandbox. The run holds per-run `avalon-decoy-*` values and a base URL pointing at a credential proxy on the host side, which swaps in the real value only for that sign-in's own hosts (the provider's, a configured `https` base URL's host instead, or GitHub's for a `GH_TOKEN`/`GITHUB_TOKEN` the request asks for), refuses any other host, and redacts real values echoed back. Other providers' sign-ins are never handed in.
  - **macOS:** no proxy; the run's own provider's keys, and `GH_TOKEN`/`GITHUB_TOKEN` when the request asks for them, are handed in as they are, and that run's own shell can read them.
- **Version marker (`/etc/avalon-agent/version`):** records `FENCE_VERSION=7` and `FENCE_MCP_PORT=<port>` rendered from `ops/avalon/host/fence-version`. The server checks both on startup and refuses fenced runs with a plain message if the installed unit is missing, the wrong version, or configured for a different port. **Rule:** root installs the runner into `/opt/avalon-agent`, so a new server must never use an older runner: any change under `ops/avalon/agent/` or to a fence unit bumps `FENCE_VERSION` in `ops/avalon/host/fence-version` and `EXPECTED_FENCE_VERSION` in `apps/server/src/avalon/fence/AgentFence.ts` together, and the owner re-runs the setup command once.

**On an existing host**, run this once as the administrator (idempotent; it never restarts a running `avalon-server`, and removes any pre-rework `avalon-agent-firewall.service` / `/etc/avalon-agent/firewall.nft` if present):

```bash
sudo git -C /root/avalon-ops pull --ff-only && sudo /root/avalon-ops/ops/avalon/host/setup.sh
```

If `T3CODE_PORT` changes in `~/.t3/service.env` later, re-run the same command so `avalon-agent@.service` picks up the new `AVALON_MCP_PORT`.

## Memory storage and upgrades

New hosts need no memory repository, deploy key or GitHub login to run leads. Connect a GitHub account or App separately for work on code repositories. Memory and standing rules use `~/.t3/userdata/statev2.sqlite` and the content it references in `~/.t3/userdata/kin/blobs/`. Back up and restore them together.

**Before upgrading a host that used Git for memory**, stop the server and preserve a separate, protected copy of the full state folder, including the database and each organization's local memory checkout. The database snapshot from `update.sh` alone is not a rollback plan. Check for changes that exist only on GitHub or only in an uncommitted working tree before proceeding.

On first access, the importer reads local `~/.t3/userdata/kin/<encoded-org-id>/memory` snapshots of `main` and `kin/shadow/*`, preferring the commits recorded in SQLite. It also supports plain memory directories, falling back to `memory-read` if the writer directory is absent. It doesn't fetch remote changes or import the full Git history. It records completion in SQLite before retiring the old local checkouts. Copying one back after that won't repeat the import.

Keep the protected copy and any old remote history until you've checked the imported rules and items for each organization and tested recovery from a full backup. If import fails, preserve the original checkout and database together for diagnosis. Don't delete the writer or reset the migration marker. On older installations, check `AVALON_MEMORY_REPOSITORIES` before removing it: configured organizations still participate in the startup import of earlier work into Work, and configured GitHub repositories are excluded from watches. The setting doesn't enable Git sync.

## Link the laptop and phone

For a client host, follow [Remote access](../../../docs/operations/avalon-client-hosts.md#remote-access) and [The first pairing link](../../../docs/operations/avalon-client-hosts.md#the-first-pairing-link). Don't use T3 Connect.

For a non-client host using T3 Connect, use `connect link`, not `up --connect`. On Linux with systemd, `up` installs the upstream background service: it downloads the pinned upstream release that matches the version and writes `~/.config/systemd/user/t3.service`. That would be a second server on avalon's state.

```bash
node ~/avalon-current/apps/server/dist/bin.mjs connect link --base-dir ~/.t3 --headless
systemctl --user restart avalon-server
```

To create a direct pairing link, open Avalon Flow on the server and go to **Settings → Sharing & access → Authorized clients → Create link**. From a shell on the host, `node ~/avalon-current/apps/server/dist/bin.mjs pair` also works as `avalon` when the client can reach the address it prints.

## Create the first lead

The owner can create the first lead in the app, on the web, the desktop or the phone. On a fresh host the chat list offers a Chief of staff. If no AI account is signed in on the host, the form says so and leads to AI accounts, where the owner signs one in. With `AVALON_AGENT_FENCE=on`, fenced agents ignore that sign-in and use only the token in `~/.t3/service.env` (see the agent fence above), so set the token up before you hand the host over.

To create it from a shell instead, pair the phone first (above), then in an avalon shell find its session id:

```bash
AVALON_ENABLED=true node ~/avalon-current/apps/server/dist/bin.mjs auth session list --base-dir ~/.t3
```

Create the lead with that session as its owner:

```bash
AVALON_ENABLED=true node ~/avalon-current/apps/server/dist/bin.mjs avalon lead create --base-dir ~/.t3 \
  --session <session id> --name <lead name> \
  --model claudeAgent:<model>
```

The lead starts at L0 with a direct chat to you. `--model` takes `<provider instance id>:<model>` on a supported provider (Claude by default, or OpenAI once **Agents on other providers** is on in Settings → Agents; see [docs/avalon/providers.md](../../../docs/avalon/providers.md)). Instead of `--session` you can pass `--person kin-default-owner`. Either one has to resolve to the Avalon Flow owner.

A charter says what the lead does, in the words the lead should use with you. Write what it does itself, not what it hands away: a lead told it "never does another lead's work" will send you to ask someone else. For a chief of staff, something like: "The owner's chief of staff and front door. Takes any request and answers it from what it can read: repos, PRs, CI and memory. Keeps one agenda across leads, runs reminders and routines, and sends a short daily brief." Change one later with `avalon lead charter <agent id> --charter <text>`; it applies at the lead's next turn.

Running it again with the same name and domain changes nothing and prints the existing lead. A host can run several live leads: give each its own `--domain <slug>` (default `engineering`) and `--charter <text>`. When `--model` is left out, a new lead uses the company default, else the first live lead's model. Older notes say `--strong`, which still works. It's safe while `avalon-server` runs; a phone that's already open shows the new chat once it reconnects.

- `avalon lead list` shows every lead with its name, agent id, domain, org, owner, owner chat, creator, charter, model, and whether it's live or retired (`--json` prints the full fields, including level).
- `avalon lead character` lists each lead's character doc; `--agent <agent id> --file <path>` or `--from-dir <dir>` sets characters from Markdown files on the host, as a new version each. See [Setting agents' characters](../../../docs/operations/avalon-characters.md).
- `avalon lead retire <agent id>` retires one and `avalon lead restore <agent id>` brings it back; the owner's last lead can't be retired. Nothing is deleted. Its queued events expire, its timers, schedules and mail rules pause, and its held questions, watches and host troubles close at once; a running server stops its current turn within a minute, or at its next start if it's stopped.

## Phone notifications

iPhones are notified through Apple (the `AVALON_APNS_*` lines in `~/.t3/service.env`; see [the mobile spec](../../../docs/avalon/specs/mobile.md)). Android phones are notified through Firebase Cloud Messaging:

1. Download a service-account key (JSON) for the Firebase project the Android app is registered in (Project settings, Service accounts), copy it to the host as `~/.config/avalon/fcm-service-account.json`, owned by avalon with `chmod 600`, outside any checkout. The nightly backup doesn't copy it; a lost key is replaced by downloading a new one.
2. Add `AVALON_FCM_SERVICE_ACCOUNT_FILE=/home/avalon/.config/avalon/fcm-service-account.json` (its full path) to `~/.t3/service.env`, then `systemctl --user restart avalon-server`. The log says `Avalon push to Android is on.`; without the line it says Android push is off once, and Android phones get nothing.

## Minimum phone app

A host can turn away phone apps older than the Avalon Flow it runs. Each phone app carries an Avalon Flow app level, a whole number raised when the host needs newer phone code. Set these in `~/.t3/service.env`, then `systemctl --user restart avalon-server`; the restart reconnects every phone, and nothing else changes them:

```sh
AVALON_MIN_PHONE_LEVEL=6
AVALON_PHONE_UPDATE_LINK_IOS=<TestFlight link>
AVALON_PHONE_UPDATE_LINK_ANDROID=<Android download link>
```

Even when `AVALON_MIN_PHONE_LEVEL` is unset, invalid, or lower, the host always enforces its built-in floor `AVALON_REQUIRED_PHONE_LEVEL` (currently `7`, in `apps/server/src/avalon/appRequirement.ts`). Setting `AVALON_MIN_PHONE_LEVEL` higher raises the effective minimum (`Math.max(AVALON_REQUIRED_PHONE_LEVEL, setting)`); unset links mean no link is offered. A phone below the effective minimum, or from before levels, is refused every Avalon Flow request and every new Avalon Flow file link, except finding its host and reading the minimum, and offers its own OS's link. Three things still reach it: accepting an invite, a file or export link handed out before the restart (until it expires, within an hour), and notifications. Web and the desktop app always match the host and are never turned away. A value that isn't a whole number from 1 to 1,000,000, or a link that isn't `https`, logs one warning at start and counts as unset (leaving the built-in `AVALON_REQUIRED_PHONE_LEVEL` floor in place), so a typo can't lock every phone out.

To raise it:

1. Make a build carrying the new level installable from both links.
2. Read `avalon.app.builds` fresh (owner and co-owners); it lists the phones seen in the last 30 days. Compare each phone's level with the level you are about to set; a phone with no level counts as below. Its `below` flag compares each phone against the host's current effective minimum (`Math.max(AVALON_REQUIRED_PHONE_LEVEL, setting)`), so any phone below `AVALON_REQUIRED_PHONE_LEVEL` is already marked `below` even when `AVALON_MIN_PHONE_LEVEL` is unset.
3. Raise `AVALON_MIN_PHONE_LEVEL` and restart.
4. Only then delete the host code that older phones needed.

## Reply latency

Each wake-up logs one `Avalon wake-up latency` line with every stage's ms since its first message was queued: claimed, memory prepared, provider launched, first token, reply posted. Wake-ups from before warm sessions were removed still group as `warm`. For p50 and p90 over the last 20 owner-message wake-ups, read the database without writing to it:

```bash
sqlite3 -readonly ~/.t3/userdata/statev2.sqlite "
WITH w AS (
  SELECT * FROM avalon_wakeups
  WHERE org_id = (SELECT org_id FROM avalon_leads ORDER BY org_id LIMIT 1) AND enqueued_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = avalon_wakeups.org_id
      AND e.wakeup_id = avalon_wakeups.wakeup_id AND e.priority = 'P0' AND e.tag = 'chat.message')
  ORDER BY started_at DESC LIMIT 20
), s(warm, stage, ms) AS (
  SELECT resumed, '1 claimed', started_at - enqueued_at FROM w
  UNION ALL SELECT resumed, '2 prepared', prepared_at - enqueued_at FROM w
  UNION ALL SELECT resumed, '3 launched', launched_at - enqueued_at FROM w
  UNION ALL SELECT resumed, '4 first token', first_token_at - enqueued_at FROM w
  UNION ALL SELECT resumed, '5 posted', posted_at - enqueued_at FROM w
), r AS (
  SELECT warm, stage, ms, ROW_NUMBER() OVER (PARTITION BY warm, stage ORDER BY ms) AS n,
    COUNT(*) OVER (PARTITION BY warm, stage) AS c
  FROM s WHERE ms IS NOT NULL
)
SELECT CASE warm WHEN 1 THEN 'warm' ELSE 'cold' END AS session, stage, c AS wakeups,
  MAX(CASE WHEN n = (c + 1) / 2 THEN ms END) AS p50_ms,
  MAX(CASE WHEN n = (9 * c + 9) / 10 THEN ms END) AS p90_ms
FROM r GROUP BY warm, stage ORDER BY warm, stage;"
```

The lead's working line shows in the chat as soon as the message is queued, before any of these stages.

## Connect GitHub from the phone

Avalon Flow watches your repos with your own login, held by `gh` on this host. In the Avalon Flow app (or on the web), **Settings → Connections → GitHub → Connect**, then **Get a code**, open GitHub, enter the code and authorize, granting your organizations if GitHub asks. A classic token with `repo`, `read:org` and `workflow` works instead of a code. The server runs `gh auth login` and `gh auth setup-git` as avalon, and Avalon Flow checks your repos about once a minute for what should wake an agent.

**Disconnect** signs this host out of GitHub; revoke GitHub CLI under GitHub's Settings → Applications to end it there too.

### Agents work as Avalon Flow's GitHub App

With a GitHub App set up, agents' commits, pushes, pull requests, comments and reviews show the App as author, with the agent's name on each commit (`Avalon-Agent:`) and post. Repos the App isn't installed on, and any command an agent runs with `avalon-as-owner`, go out as you; Connections lists those runs. Without an App, everything goes out as you. Avalon Flow asks GitHub for tokens without administration, secrets, hooks or member permissions, so the App can't change a repo's settings, access or secrets. Its tokens can still merge and approve as far as GitHub is concerned: an agent's `gh` and `git` refuse to, and refuse pushes to a default branch, but they run in the same shell that can read those tokens, so they aren't a lock. Branch protection on each default branch (pull requests only, a review from someone other than the App) is what stops a merge you didn't make.

To set one up, open **Settings → Connections → GitHub → Create Avalon Flow's GitHub App** as the owner or a co-owner. Avalon Flow names it ("Avalon Flow for <company>", which you can change), sends your browser to GitHub with the App filled in (no webhook; Contents, Pull requests, Issues and Checks read and write; Actions and Metadata read), and when you choose **Create GitHub App** GitHub sends you back. Avalon Flow keeps the key in its secret store, `~/.t3/userdata/secrets/` (owner-only files, kept by backups like every other secret), and starts using the App straight away, with no restart. Then install it from the account rows. The App is made public when you watch an organisation's repos, since a private App installs only on the account that owns it. **Disconnect the App** makes Avalon Flow forget the App and its key; the App itself stays on GitHub until you delete it from its settings page, which Avalon Flow links to.

Create is the way. Only if your browser can't reach GitHub and Avalon Flow in one go, or you already have an App you want Avalon Flow to use, set it up by hand as a fallback:

1. On GitHub, Settings → Developer settings → GitHub Apps → New GitHub App, with the permissions above and no webhook. Make it public (its settings → Advanced) to use it on organisations. Generate a private key.
2. As avalon, put the key in Avalon Flow's secret store:

   ```bash
   APP_ID=<app id> KEY=<path to the .pem> node -e 'const fs = require("fs"); const dir = `${process.env.HOME}/.t3/userdata/secrets`; fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(`${dir}/kin-github-app-${process.env.APP_ID}.bin`, JSON.stringify({ privateKeyPem: fs.readFileSync(process.env.KEY, "utf8") }), { mode: 0o600 })'
   ```

   Then delete the `.pem`.

3. Add `AVALON_GITHUB_APP_ID=<app id>` to `~/.t3/service.env`, then `systemctl --user restart avalon-server`. This line only hands the App to Avalon Flow: on its next look at GitHub Avalon Flow adopts it into Settings → Connections, which owns it from then on. Disconnect and making another work there, a Disconnect stays after a restart even with the line still set, and once Connections shows the App you may delete it.

The key stays in the server; agents' shells only ever hold one-hour tokens. Hosts that kept the key in avalon's keyring (the `kin-github-app` item) keep working: when the secret store has no key, Avalon Flow reads that item and copies it into the store once. The item stays in the keyring; once Connections shows the App working you may delete it, or keep it as a spare.

**Hosts set up before November 2026** still carry the retired workers. Once `update.sh` has built a current release, run `sudo /root/avalon-ops/ops/avalon/host/retire-workers.sh` to see what it would remove, then again with `--yes`. It removes the `kin-worker` user, its units, sudoers entry and mount, and never touches avalon's home, `~/.t3`, the database or backups. It then lists what only you remove: the `KIN_WORKER_*` and `AVALON_WORKER_*` lines in `~/.t3/service.env`, the `kin-owner-merge` keyring item and the "Avalon Flow · GitHub App" scheduled task. Keep the App: if Settings → Connections → GitHub doesn't show it yet, leave its `AVALON_GITHUB_*` lines and the `kin-github-app` keyring item until it does, since Avalon Flow adopts the App from them on its next look.

## Documents

Files an agent asks for (`avalon_document`: invoices, the accountant's pack, reports) are made by avalon-server from the org's recipes, in the call that asks for them.

- Each org's recipes are a git repository in `~/.t3/userdata/kin/workspaces/`, made from Avalon Flow's six starter recipes (`invoice`, `quotation`, `credit-note`, `receipt`, `accountant-pack`, and `report`) on first use and never pushed anywhere. It is backed up with the rest of `~/.t3/userdata`. A recipe change an agent makes is committed there by avalon-server, with its history.
- Typst 0.15.1 is fetched from its GitHub release the first time a recipe needs it, checked against the checksum pinned in avalon-server, and kept in `~/.t3/avalon-tools/`; an agent's shell can read it and finds it on its PATH. Unpacking needs `tar` with xz support (`xz-utils`). On a host without internet, put the release's `typst` in `~/.t3/avalon-tools/typst-0.15.1/` with its archive's SHA-256 in a `.sha256` file beside it.
- A job's worktree, `~/.t3/worktrees/avalon-documents/<job>`, holds its inputs while it runs and is removed once avalon-server has taken the files back.

## Update

**Exit 42 means the new build is running but the sandbox version changed.** As root, run `git -C /root/avalon-ops fetch origin main && git -C /root/avalon-ops merge --ff-only <commit>`, confirm `git -C /root/avalon-ops rev-parse HEAD` is the deployed SHA, then run `/root/avalon-ops/ops/avalon/host/setup.sh`. Recheck health as avalon. Do not retry the update as a substitute for the root step.

In an avalon shell: `~/t3code/ops/avalon/host/update.sh <commit>`, with the commit the release check passed. It fetches `origin/main` and builds that commit in a fresh worktree, even when `main` has moved on since the check. Without a commit it refuses and names `main`'s tip; `--tip` deploys the tip unchecked. The worktree is `~/avalon-builds/<sha>`, and the steps are `vp i`, then `(cd apps/server && vp test run avalon-contract)`, then `node scripts/avalon-brand.ts --scope web --scope host --in-place` (Avalon Flow web assets, host startup grace and recovery guidance, with upstream data, service identities and hosted sign-in and approval URLs preserved), then `vp run build:desktop`, then `node scripts/avalon-served-brand.ts apps/server/dist/client` (the packaged web app the server serves has Avalon Flow's title, manifest names and icons). The running build is never touched. A failed step deletes the half-built worktree and the server keeps running the old build.

Before building, and again before stopping anything, it checks that each disk it writes to has room for the build, the database backup and twice the database beside it, with 1 GiB to spare, and stops with a sentence naming the short disk if not. Only after every step passes does it wait for agents' running turns and a running nightly dream to end, up to 2 minutes, saying how many it waits for; past that it stops the server anyway, and a stopped turn saves what it had noted to memory as it stops. It checks that `avalon-server` has stopped (no main process and the unit is `inactive` or `failed`) and clears any failed state. If it can’t verify the stop, it skips the backup and switch, tries to start the previous build if there is one, reports whether it answered and exits non-zero. Otherwise it backs the database up into `~/avalon-update-backups` (or `$AVALON_UPDATE_BACKUPS`; the 10 newest are kept, or 3 while the nightly backup last succeeded within 36 hours), refreshes the units and the Node version, switches `~/avalon-current` and starts the server. It then checks that the service stays up with no restarts, answers on its port (`T3CODE_PORT` from `~/.t3/service.env`, else 3773), and that the database reached the build's highest T3 and Avalon Flow migrations. If not, it switches `~/avalon-current` and the Node version back to the previous build, restores the backup when the failed build had migrated the database (keeping that copy as `statev2.sqlite.failed-<sha>`, numbered when there is one already), restarts it and exits non-zero. On a first install there is nothing to go back to, so it leaves `avalon-server` stopped and removes `~/avalon-current`; the next run rebuilds. A failed build stays in `~/avalon-builds` for inspection until the next good update. It keeps the 3 newest builds. Unit files are not rolled back; if a failed build changed one, re-run `sudo /root/avalon-ops/ops/avalon/host/setup.sh` after the rollback (refresh `/root/avalon-ops` to the build you rolled back to first). The agent fence's root parts (`/etc/avalon-agent/version`, `/opt/avalon-agent`, `avalon-agent.slice`, `avalon-agent.socket`, `avalon-agent@.service`) behave the same: upgrading or rolling back the runner or pinned `@anthropic-ai/sandbox-runtime` requires re-running `sudo /root/avalon-ops/ops/avalon/host/setup.sh`, while agent CLI/runtime updates ride `update.sh` (or `update.sh --sync-tools`) as `avalon` without root.

`update.sh` builds with the steps of the copy you run, and it hands over to the fetched copy only when the copy you run already knows how. An older copy builds the new commit its own way, without Avalon Flow's name and without the check. So before the first update that brings the Avalon Flow name and its check:

1. Fast-forward the clone the script lives in: `git -C ~/t3code fetch origin +refs/heads/main:refs/remotes/origin/main && git -C ~/t3code merge --ff-only origin/main` (if `~/.config/avalon/avalon-server.env` sets `AVALON_REPO`, do steps 1 to 3 in that clone instead).
2. Confirm the script now has the hand-over: `grep -n 'hand_over' ~/t3code/ops/avalon/host/update.sh` shows it.
3. Then run `~/t3code/ops/avalon/host/update.sh <commit>`.

If a host already runs the right commit built without the name (the tab says T3 Code, and `update.sh` says `already running <sha>`), running it again does not repair that build. Deploy a newer commit on `main`. Don't delete files inside the running build to force a rebuild: the server runs from that directory.

Before deploying, run the release check on this Mac: [Releasing Avalon Flow](../../../docs/operations/avalon-release.md).

The update that first brings Spaces also moves the company's lists: [rehearse it, then agree to it](../../../docs/operations/avalon-release.md#the-release-that-moves-the-lists-into-spaces). To undo that one, run `update.sh --undo-move`, not the steps below.

### If an update goes back

**The new build can take messages and edits before it passes its checks.** If the updater restores the old database, those writes are missing from the app. Anything already sent outside it, such as an email, is still sent. Do not retry sends or run another update yet.

1. As the host user, note both builds and the exact backup and failed database paths printed by the updater. Keep people off the host. In one Bash shell, source the same `update.sh`, then run `user_bus && acquire_state_lock && stop_server rollback && stop_litestream_if_active`. Stop on any failure. Keep this shell open to hold the lock.
2. Make private copies outside the cleanup folders of both databases, their `-wal` and `-shm` files if present, the update backup, settings, attachments, build details and server environment. Hourly cleanup can remove older failed databases. Compare **copies** with each build's matching schema. Account for writes on both sides of the rollback, including sends and payments. Agree with the owner which state to use and how to recover missing work.
3. Prefer fixing forward. Never switch the link alone or copy the newest SQLite file over the live one. For a manual rewind, get explicit approval for the exact snapshot and any work it omits. Use the [restore runbook](restore.md) with a matching full backup and `--no-start`, not an update's SQLite file. Release the lock only when ready to hand over to the restore script, which takes its own lock. Keep services stopped until the build, both migration heads, settings, units, Node version and `AVALON_BUILD_COMMIT` match. If anything is missing, stop and recover it first.
4. Start `avalon-server`, then restart Litestream if it was running. Run `health.sh`, check the reported commit and migrations, and verify the last messages and edits with the owner before reopening access. Close the recovery shell.

### A host from before the rename

One move gives a host that was set up under the name Kin today's names and Spaces, and stops the server once. Update it to today's version after that. Until then its `update.sh` refuses every commit, and an urgent fix goes in with `update-kin-host.sh` ([below](#an-urgent-fix-before-the-move)). The host keeps its `kin` account: where these pages say `avalon`, use `kin` there.

Send or dismiss open mail cards first: a card left open must be made again. Then, as root:

```bash
git clone --branch main https://github.com/Questili/avalon-flow /root/avalon-ops
git -C /root/avalon-ops checkout -B main <commit>                                # LAST_TO_MOVE in update.sh, the last that moves lists
/root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --rehearse                    # stops nothing
/root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --agreed <code>               # the one stop
/root/avalon-ops/ops/avalon/host/public-address.sh <name>                        # only with a public address
/root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --finish                      # after a few good days
```

- `--rehearse` prints [the list to read](../../../docs/operations/avalon-release.md#the-release-that-moves-the-lists-into-spaces), the code, and how long the server will be away.
- `--agreed` says when Avalon Flow is back. Then check a backup: `systemctl --user start avalon-backup` as `kin`, and look for the newest `avalon-<date>` folder. Release the phone app that asks for level 6 or higher right after it. Scripts that call the `kin` command need `avalon`.
- `--finish` deletes the old builds, the old agent sandbox and the `KIN_*` settings. There is no way back after it.

**If it stops,** read its last line. It says what runs now and what to put right. Then type the same command again: it goes on from where it was. After `--agreed`, everything it said is also in `/root/adopt-kin-host.log`. A dropped connection doesn't stop it.

**To go back** before `--finish`, as `kin`: `~/t3code/ops/avalon/host/update.sh --undo-move`. The version you had starts again, with the lists, files and settings from right before the move. Nothing written after the move is deleted:

- The database is kept as `~/.t3/userdata/statev2.sqlite.after-move-<sha>`. The nightly backup leaves it out.
- Files that sandboxed agents wrote stay in `/var/lib/avalon-agent/work`. If you move again, an agent that went on in the old version finds its old folder as it left it, with those files inside it in `from-the-undone-move`.

To move again, start at `--rehearse`.

The data folder `~/.t3/userdata/kin` stays: the server keeps using that name.

#### An urgent fix before the move

Start the fix's branch from `59dd241f5`, the last commit before the rename, or from the last such fix the host runs. Push it, run the release check on its commit, then as `kin` on the host:

```bash
git -C ~/t3code fetch origin main
bash -c "$(git -C ~/t3code show FETCH_HEAD:ops/avalon/host/update-kin-host.sh)" _ <branch> <commit>
```

It fetches that branch, refuses a renamed commit before the clone moves, and runs the fix's own `update.sh`. Put the same fix on `main` too: `adopt-kin-host.sh` later moves the clone to the release, and can't tell whether the release has it. Keep the branch on origin until then.

## Backups

Put the destination in `~avalon/.config/avalon/backup.env`:

```bash
AVALON_BACKUP_DEST=/mnt/backup/avalon
# Only if the destination is encrypted in a way lsblk can't see (not LUKS/dm-crypt):
# AVALON_BACKUP_FLAGS=--i-know-dest-is-encrypted
```

The destination must be a mounted volume of its own: `backup.sh` refuses one on the same filesystem as `~/.t3`, or on `/`, which is what an unmounted mountpoint looks like. The encryption override doesn't skip that check.

Each run first removes copies older than 14 days, so a volume that filled up makes its own room, but always keeps the newest copy `restore.sh` would accept, with every file it names. If no copy passes, it removes none and says so in the journal. It refuses a destination whose newest copy is another company's (another `environment-id`), so give each host a folder of its own. The backup leaves out logs, caches, the `statev2.sqlite.failed-*` databases rolled-back updates left, and the `statev2.sqlite.after-move-*` ones `--undo-move` set aside.

#### To another server

`backup.sh` can also send the copy to another server over SFTP. [restic](https://restic.net/) encrypts it on the host first, so that server never sees what it holds, and only what changed since the last night travels.

1. On the other server, make an account that can do nothing but SFTP into one folder (`ForceCommand internal-sftp`, `ChrootDirectory`, no forwarding, no password), with a key made on the Avalon Flow host as `avalon`. The top of a `ChrootDirectory` must belong to root, so make a folder inside it that the account can write to (here `/repo`). Give each host its own account, folder and password: copies are counted per folder, so two hosts in one would push out each other's. Name it in `~avalon/.ssh/config` (here `backup-server`) and accept its host key by hand once.
2. Install `restic` on the host, then as `avalon`:

   ```bash
   (umask 077 && openssl rand -base64 32 >~/.config/avalon/backup-password)
   restic -r sftp:backup-server:/repo --password-file ~/.config/avalon/backup-password init
   echo 'AVALON_BACKUP_DEST=sftp:backup-server:/repo' >~/.config/avalon/backup.env
   ```

3. **Keep a second copy of `backup-password` away from this host.** If the host is lost and that is the only copy, nobody can open the backups.

Each run makes the copy in `~/.cache/avalon-backup` first, so the disk needs room for one more `userdata`, then sends it, keeps the newest copy of each of the last 14 days that have one, and reads a fourteenth of everything stored back to check it. A copy `restore.sh` would refuse is sent under the tag `avalon-refused`, and the run fails. The host's key can also delete what is there: for a copy a broken-into host can't remove, snapshot the folder on the other server.

The unit skips the backup until `backup.env` exists. Until then `health.sh` fails with `nightly backups are OFF` and `fleet-health.sh` shows `backup=off`. To run it by hand, use `systemctl --user start avalon-backup`. **Back up now** in **Settings → Avalon Flow's computer** checks for the unit and starts the same service. The server waits in the background for up to two hours. If the service is still running then, it can finish later without another check by that request.

The server tries to notify the owner of a recorded failure after a manual request. It also checks for a missing or more than 36-hour-old successful backup. Neither check guarantees a notice for every failure. A missing unit can stop the request before it records anything. A skipped run or a failed status write can leave an old result in place even if `systemctl` reports success.

**Verify the run.** Check `journalctl --user -u avalon-backup` and `~/.t3/userdata/avalon-backup-status.json`. Look for a new `ranAt` for this run, `ok: true` and a matching `lastGoodAt` (times are Unix milliseconds). If the record is missing or stale, treat the run as unverified. Check the destination and test a [restore](restore.md) before relying on it. The nightly script checks the stored files and memory blobs named by the SQLite snapshot against their hashes before replacing a backup. It doesn't verify every legacy attachment or test a restore.

### Test the newest nightly backup

As `avalon`, run `~/t3code/ops/avalon/host/restore-drill.sh` while the server is running. It checks the newest dated copy on the configured backup volume or the latest `avalon-nightly` snapshot on the other server. Local pre-update snapshots never count. The database must be at most two days old. Use `--max-days 7` to test an older copy.

Allow space in the host's temporary folder for a private database copy plus 1 GiB. For SFTP, allow additional space for the entire nightly backup. The drill removes its temporary files on exit.

The drill compares the backup with `files.txt` (including secrets and attachments), checks the host's `environment-id`, checks for `service.env` when the host has one, and verifies the hashes of every file and memory blob the snapshot references in `userdata/kin/blobs/`. The manifest records file sizes and the presence of `service.env`. It cannot verify that credentials still work.

Integrity and foreign key checks run on the private database copy. Its migration history must match the start of the live history, up to the running build's two migration heads. The totals compare ordinary tables (`-` means absent). Each live count is a separate read-only SQLite query so it sees committed WAL data without holding a snapshot across the whole scan. Totals can change during the drill.

On failure, check the backup mount or the connection to the other server, and `journalctl --user -u avalon-backup`. Preserve a damaged or incompatible backup for diagnosis, make a fresh backup and rerun the drill. For a full recovery, follow [restore.md](restore.md).

### Continuous WAL replication (Litestream)

For near-zero RPO on `statev2.sqlite` between nightly backups, install [Litestream](https://litestream.io/) **0.5+** and enable `avalon-litestream.service`. Keep nightly `backup.sh` running alongside it: Litestream replicates only `statev2.sqlite`, not file or memory blobs, attachments, `secrets/`, recipes, or `service.env`.

1. Install a **Litestream 0.5+** binary system-wide (from the official GitHub release; older 0.3 distro packages use a different config schema).
2. As root, create `/etc/avalon-litestream` readable by `avalon` and populate the config and credentials (edit the database path in `litestream.yml` if `avalon`'s home is not `/home/avalon`):

   ```bash
   sudo install -d -m 0750 -o root -g avalon /etc/avalon-litestream
   sudo install -m 0640 -o root -g avalon /root/avalon-ops/ops/avalon/host/litestream.yml.example /etc/avalon-litestream/litestream.yml
   ```

   Create `/etc/avalon-litestream/litestream.env` (`0640 root:avalon`) pointing at an encrypted S3-compatible or Cloudflare R2 bucket:

   ```bash
   AVALON_LITESTREAM_BUCKET=<bucket-name>
   AVALON_LITESTREAM_ENDPOINT=<https://<account-id>.r2.cloudflarestorage.com>
   AVALON_LITESTREAM_PATH=avalon-flow/statev2.sqlite
   AWS_ACCESS_KEY_ID=<access-key-id>
   AWS_SECRET_ACCESS_KEY=<secret-access-key>
   ```

3. Re-run `sudo /root/avalon-ops/ops/avalon/host/setup.sh`. When `litestream`, `/etc/avalon-litestream/litestream.yml`, and `/etc/avalon-litestream/litestream.env` are all present, setup enables and restarts `avalon-litestream.service` (without them, setup prints an optional checklist hint and continues). Check replication logs in an avalon shell with `journalctl --user -u avalon-litestream -n 50 --no-pager`.
4. **Maintenance note:** Litestream holds an active read transaction on `statev2.sqlite`. Always stop `avalon-litestream` alongside `avalon-server` before running `t3 doctor --compact`, `avalon chats clear-all --apply`, or swapping database files (see [restore.md](restore.md#point-in-time-restore-litestream)), then start both again.

## Clearing every chat

To start the chats over, `avalon chats clear-all` empties every chat in the company for good: messages, cards, files sent only in chats, waiting items, open questions and suggestions, queued chat work, sends still waiting on their Confirm (each keeps who, when and to whom; what the agent drafted is blanked), and old task discussion. Every agent starts a new conversation. Group and task chats go too, unless something that stays will post to one (a live mail rule, a schedule or routine, a bill still to read, a reminder, an open ping or a GitHub delivery still to run); that one is kept empty and named. Direct chats, two people's own chats and the Team room stay, empty. A reminder or follow-up settled on its card (Done, cancelled, started) keeps that outcome on its own row before the card goes, so it is not shown as due or run again; the dry run counts these under "finished reminders and follow-ups keep their outcome". Reminders and follow-ups still to come stay and run at their time, posting a new card then. Bills, money, records, documents, Files, schedules, connections, people, agents, settings, the audit log and memory stay, and a file a row that stays still names keeps its bytes and opens for exactly the people it opened for before.

The agents' old conversations are not deleted: they stay in T3's tables, and their Claude and Codex transcripts stay in the providers' session folders on disk. Nothing in Avalon Flow reads them again. Their attachments do not stay: a file sent in a chat that only an old conversation still names goes like any other chat file, and opening that conversation in T3's thread view on the host shows it as a missing picture. The dry run says how many go for that reason. This is a fresh start, not a privacy wipe.

It runs only with the server stopped, and needs a backup it can check: a plain copy of the state folder, made while the server is stopped, in a folder of its own. Not the nightly backup's folder (`backup.sh` replaces and prunes it), not `~/avalon-update-backups`, not `/tmp`, `~/.cache/avalon-tmp` or `$TMPDIR`, and not inside `~/.t3`. The copy needs free space about the size of `~/.t3/userdata`. `cp -a` may keep the hard links Files makes between an attachment and its restore copy; links inside the copy are fine, and a copy made without them works too. A copy linked to the live files, or to anything outside it, is refused.

```bash
systemctl --user stop avalon-server
avalon chats clear-all --backup ~/avalon-clear-all-backup        # reports what would go, changes nothing
mkdir -m 700 ~/avalon-clear-all-backup && cp -a ~/.t3/userdata ~/avalon-clear-all-backup/
avalon chats clear-all --backup ~/avalon-clear-all-backup --apply
systemctl --user start avalon-server
```

The dry run works on a private copy of the database, made beside the backup folder (it prints its path and size first) and removed when it ends; if the dry run is stopped, the next run removes it and says so. It removes only a folder the dry run marked as its own and that holds nothing but the copy, so a folder you named `avalon-clear-all-dry-run-…` yourself is left alone. It says whether the backup matches. The backup, like that copy, holds every chat until you delete it. `--apply` refuses while mail confirmed in a chat is still going out (start the server, let it finish, and stop it again). It refuses a backup in one of the folders above, or one whose database or attachments link back into the state folder, and, when there is anything to clear, one that doesn't open, fails its integrity check, or doesn't hold the same rows in every table, each attachment as a plain file of its own (not a link, and no other name on disk) at the same path and size, and each file it will delete with the same content. The database part is one transaction, committed only after those checks pass.

After the commit it finishes: it deletes every attachment that no row in the database names, or that only an agent's old conversation names (each only once its copy in the backup is checked again, by content, just before), rewrites the database with `VACUUM` so deleted words don't stay in it (it needs free space about the database's size), rebuilds message search and checks integrity. Each of these reads the database as it is, so if the run stops or fails anywhere after the commit, run the same `--apply` command again: it finds nothing to clear and finishes the rest. `avalon chats clear-all --sweep-files --backup <folder>` shows the file part alone, and with `--apply` does only that part.

To undo, restore that copy as [restore.md](restore.md#undoing-avalon-chats-clear-all) says. Delete `~/avalon-clear-all-backup` once the cleared company looks right.

## Storage

Avalon Flow's temporary files live on the main disk in `~/.cache/avalon-tmp`, not in `/tmp`, which on many hosts is a small part of memory with a per-user limit. `setup.sh` and `update.sh` create the folder and set `TMPDIR` to it in `~/.config/avalon/avalon-server.env`, so the server, its agents and `update.sh`'s own build all use it. For another folder, set `TMPDIR=<absolute path>` in `~/.t3/service.env`: the next `update.sh` or `setup.sh` copies it into `avalon-server.env`, which the unit reads last, and the restart applies it.

Every hour `avalon-temp-clean.timer` runs `clean-temp.sh`. It removes avalon's own top-level files and folders in `/tmp` and in Avalon Flow's temp folder that nothing inside has changed for 24 hours, or for 2 hours while that disk, or avalon's quota on it, has less than 20% left (an entry holding a git checkout up to two levels down always gets the full 24 hours, since an agent may have unpushed work in it). It never removes what a running avalon process is working in, has open or listens on (it looks again right before removing each entry), anything another user owns, or anything outside those two folders, with one exception: of the `statev2.sqlite.failed-<sha>` databases that rolled-back updates left in `~/.t3/userdata`, it keeps only the newest. The server runs the same script when an owner taps Free up space now (the same rules) and once per out-of-space trouble when a turn fails for space (then 2 hours counts as old whatever the free space); the timer's run and the server's take one lock, `~/.cache/avalon-clean.lock`, so they never overlap. Run it by hand with `systemctl --user start avalon-temp-clean`; `journalctl --user -u avalon-temp-clean` shows one line a run saying how many items it removed and how much space came back.

Each wake-up also checks the free space on the disks holding Avalon Flow's temp folder, `/tmp` and `~/.t3`. When one has less than 20% free, Avalon Flow runs the clean at once; if that was not enough, the log gets an `Avalon host is low on space` warning with the figures and Avalon Flow tells the owner, once a day, that Avalon Flow's computer is running low on space (not while an out-of-space notice is open). When a turn fails because the disk or quota is full, Avalon Flow runs the clean once for that trouble and tries the turn again; if it fails again, the owner gets one out-of-space notice in a chat only they read, with Free up space now and Try again, and it closes itself once there is room. Free up space now (Settings › Avalon Flow's computer, or the notice) runs the same clean and also removes Avalon Flow's old builds in `~/avalon-builds` (keeping the running one and the one before it) and old update backups in `~/avalon-update-backups` (keeping the newest three). To see what else is using the disk, run `du -sh /tmp/* ~/.cache/avalon-tmp/* 2>/dev/null | sort -h | tail`.

Outside pictures, video and audio in chat messages are fetched through Avalon Flow's server and cached in `outside-media-cache` under the state folder (`~/.t3/userdata/outside-media-cache` on a standard host), kept apart per company. Complete files up to 50 MiB are cached; larger ones stream through uncached, up to 2 GiB. The cache may use 2048 MiB by default; set `T3CODE_AVALON_OUTSIDE_MEDIA_CACHE_MB` in `~/.t3/service.env` and restart avalon-server to change it. Once it is over that, the least recently read files are removed until it is under 90%. Temporary files left by an interrupted fill are removed when the server starts.

## Operating

In an avalon shell:

- `systemctl --user status avalon-server` and `journalctl --user -u avalon-server -f`
- `systemctl --user restart avalon-server`. Running agent turns stop.
