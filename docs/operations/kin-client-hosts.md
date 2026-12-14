# Running a client's Avalon Flow host

The code keeps the earlier name "Kin" in its identifiers (commands, file and folder names, environment variables, tool names), and this document writes them as they are.

One company runs on one Linux server. This page is the operator's path through the scripts in [`ops/kin/host/`](../../ops/kin/host/). The [host README](../../ops/kin/host/README.md) explains what each script does and why; this page says when to run what.

Every procedure has the same parts: when you need it, the commands, what you should see, and what to do if you don't.

## Before you start

- **A kin shell.** Most commands run as the `kin` user on the host. `ssh` to the host, then start [a kin shell](../../ops/kin/host/README.md#a-kin-shell). The scripts (`update.sh`, `health.sh`, `restore-drill.sh`) point `systemctl` at kin's user manager themselves, so `sudo -iu kin ./t3code/ops/kin/host/health.sh` works from your own shell. Write `./t3code`, not `~/t3code`: your shell would expand `~` to your own home.
- **The host CLI.** In a kin shell, define this once. The commands below use it:

  ```bash
  t3() { KIN_ENABLED=true node ~/kin-current/apps/server/dist/bin.mjs "$@" --base-dir ~/.t3; }
  ```

- **A hosts file** on your own machine, outside Git: one `name ssh-target` per line. Use neutral labels such as `h01`, not company names. See [Check several hosts](../../ops/kin/host/README.md#check-several-hosts).
- **A checked commit.** Deploy only a commit that passed the [release check](./kin-release.md).
- **Client contacts.** Write down, at signing, who may ask for owner access and how you will call them back. Procedure 3 depends on it.

## 1. New host, day one

**When:** a new client signs.

**Size.** Ubuntu 24.04, amd64 or arm64; `install.sh` refuses anything else. At least 40 GB of disk: a clean install took about 12 minutes on 2 vCPUs and used 17 GB. The server needs outbound access to nodejs.org, mise.run, vite.plus, claude.ai, npm and GitHub.

Order a second volume for backups at the same time. `backup.sh` refuses a destination on the same device as `~kin/.t3` or on `/`, and refuses one that `lsblk` doesn't show as LUKS or dm-crypt unless you set `KIN_BACKUP_FLAGS=--i-know-dest-is-encrypted`. The backup holds the company's secrets in plain text.

### Install

Follow [Install](../../ops/kin/host/README.md#install): copy that release's `install.sh` to `/root/install.sh` (root-owned, mode 0700), then run `sudo /root/install.sh <commit>`.

**You should see** steps 0 to 4, then `Host ready.` On a new host you will instead see `Host checks failed; follow the steps above and rerun health.sh.`, with `FAIL backup` and `FAIL account` lines from `health.sh` and a `✗ backup destination set` line from `setup.sh`. That is expected until the next two steps are done.

**If not:** rerun the same command; it is safe to repeat and skips what is already done. `Run as root on Ubuntu 24.04.` means the wrong OS or user. `Expected a clean Avalon Flow main clone in /root/kin-ops.` means someone changed that clone.

### Backups, before hand-over

The nightly backup is skipped while `~kin/.config/kin/backup.env` is missing. Nothing else stops working, so a host can run for days without one. Set it up before the owner gets access.

1. Attach and mount the encrypted backup volume so `kin` can write to it.
2. As kin, write `~/.config/kin/backup.env` as in [Backups](../../ops/kin/host/README.md#backups).
3. Run the first backup and read its result:

   ```bash
   systemctl --user start kin-backup
   journalctl --user -u kin-backup -n 20 --no-pager
   cat ~/.t3/userdata/kin-backup-status.json
   ~/t3code/ops/kin/host/health.sh
   ~/t3code/ops/kin/host/restore-drill.sh
   ```

**You should see** `Backed up /home/kin/.t3/userdata to <dest>/kin-<date>` in the journal, `"ok":true` with a fresh `ranAt` in the status file, `OK backup` from `health.sh`, and `nightly: integrity and foreign keys OK` from the drill.

**If not:** the journal and the status file's `error` say why. The usual ones are in [section 7](#7-something-is-wrong).

### Remote access

The host's own tools offer two ways to reach a server on the internet. Nothing here sets up a public DNS name or an HTTPS proxy in front of the server.

- **T3 Connect** (what the host README uses). It is T3 Code's service, run by T3 Tools, Inc.; the build's `.env` names its relay. In a kin shell:

  ```bash
  t3 connect link --headless
  systemctl --user restart kin-server
  ```

  It prints a sign-in URL and code. Whoever completes it links the host to their T3 account, and every device signed in to that account can reach the host. So the owner completes it with their own account, not yours, and that account becomes their key to the host. Give them the URL and code the way you give a pairing link (below). A free T3 account links up to 3 hosts. To undo it, `t3 connect logout`.

- **Tailscale.** Install Tailscale on the server and let `kin` operate it. Then `t3 pair --tailscale` publishes the server on the tailnet over HTTPS and prints a link there. The owner's devices must join the same tailnet.

### The first pairing link

In a kin shell:

```bash
t3 pair --ttl 30m
```

It prints a link and a QR code, its expiry, and notes. The link holds the server's direct address, or its tailnet address with `--tailscale`; it never goes through T3 Connect. Read the notes: a link the owner's device can't reach is useless (for example `This URL is only reachable from this machine.`). The link works once and lasts 5 minutes unless you pass `--ttl`.

**Give it safely.** Anyone who opens it first becomes an owner-level device. Call the owner on the number you wrote down at signing. While you are both on the call, send the link and wait until they have opened it. Never put it in email, a ticket or a shared chat.

**You should see**, after the owner opens it: `t3 auth pairing list` no longer shows the link, and `t3 auth session list` shows a new session whose scopes include `access:write` and whose `client:` line names their device.

**If not:** `t3 auth pairing revoke <id>` ends an unused link. Make a new one.

### The owner signs in to an AI account

In the app: **Settings → Providers**, then sign in. For Claude, the host runs Claude's own `claude auth login` and the owner pastes the whole one-time code from claude.ai into the app, including the part after `#`; no terminal is needed. Codex signs in the same way once the owner has turned on agents on other providers, which today is a setting on the web only.

**You should see** `OK account: signed in` from `health.sh`.

If the owner later turns on the agent fence (`KIN_AGENT_FENCE=on`), fenced agents ignore that sign-in and need a token in `~/.t3/service.env`; see [Create the first lead](../../ops/kin/host/README.md#create-the-first-lead).

### Finish

- Phone notifications: set up the keys as in [Phone notifications](../../ops/kin/host/README.md#phone-notifications).
- Run `health.sh` once more. Exit 0, every line `OK`.
- Add the host to your hosts file. Its line in `fleet-health.sh` ends in `OK`.

## 2. Routine

### Update one host

**When:** a new commit passed the release check.

```bash
ssh <host>
sudo -iu kin ./t3code/ops/kin/host/update.sh <commit>
sudo -iu kin ./t3code/ops/kin/host/health.sh
```

The last line `update.sh` prints says what runs now. Its exit code:

| Exit | Meaning                                                                                                    | What to do                                                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 0    | `running <sha>, healthy: ...` or `already running <sha>.`                                                  | Run `health.sh`.                                                                                                      |
| 42   | The new build runs, but the sandbox version changed.                                                       | Do the root step in [Update](../../ops/kin/host/README.md#update), then `health.sh`. Don't rerun `update.sh` instead. |
| 1    | Something failed. The build failed or the space check refused (old build still runs), or it `rolled back`. | Read the last lines; see [section 7](#7-something-is-wrong).                                                          |
| 1    | The last line starts `ROLLBACK STOPPED`. The server is **not running**; its data is intact.                | Don't improvise. Free disk space if that was the cause, then run the exact command the message printed.               |

### Update many hosts

1. Run `ops/kin/host/fleet-health.sh <hosts file> <commit>` from your clone. Fix every `FAIL` first.
2. Update one host. Check it with `health.sh` and use the app on it.
3. Update the rest one at a time.
4. Stop at the first exit other than 0, or 42 once its root step is done, and at the first failed `health.sh`. Don't move on to the next host until you know why.
5. Run `fleet-health.sh` again. Every line shows `behind=0` and ends in `OK`.

### Read fleet health

One line per host: `name reachable commit=<sha> behind=<n> migrations=<t3>/K<kin> backup=<age> disk=<MiB free> AI=<state>`, then `OK` or `FAIL: <problem>`. `behind` counts commits on your named revision that the host lacks; lag alone is not a failure. `?` means unknown.

| Line ends in                        | Meaning                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `unreachable FAIL: timed out`       | No answer within 40 seconds (`--timeout 60` for more).                        |
| `unreachable FAIL: SSH failed`      | Check SSH, the host key and that the host is up.                              |
| `FAIL: nightly backups are off`     | `backup.env` is missing. Set backups up as on day one.                        |
| `FAIL: check the nightly backup`    | No backup succeeded in 36 hours. Run `health.sh` there.                       |
| `FAIL: AI sign-in needed`           | The owner signs in again under Settings → Providers.                          |
| `FAIL: service is not stable`, etc. | Run `health.sh` on the host; its line for that check says what to do.         |

### Monthly restore drill

```bash
sudo -iu kin ./t3code/ops/kin/host/restore-drill.sh
```

**You should see** `Backup modified <time>`, then `nightly: integrity and foreign keys OK; migrations ...`, then a table of row totals, backup beside live.

The drill takes the newest database copy, nightly or update. If the second line starts `update:`, the nightly volume was not tested; run it again after the next nightly backup. The drill checks only the database. Once a quarter, restore a whole host onto a spare server as in [section 4](#4-restore-a-host-from-backup) and open the app on it.

**If not:** see [Test the newest database backup](../../ops/kin/host/README.md#test-the-newest-database-backup).

## 3. The owner lost their only device

**When:** the owner has no signed-in phone or laptop left, and asks you for a way back in.

**Prove who is asking.** Call back the person you wrote down at signing, on the number you wrote down. Never act on the request where it arrived (email, chat, a call from a new number). If they can't be reached, wait.

1. **List the sessions.** In a kin shell, `t3 auth session list`. The owner's devices hold `access:write` in their scopes. Teammates' sessions hold only `kin:chat`. Sessions with subject `cli` or `cli-issued-session` come from the host shell. Find the lost device by its `client:` line and `last connected`. The list doesn't name the person.
2. **Let the owner back in.** Make a link as on [day one](#the-first-pairing-link) and hand it over the same way.
3. **Cut off the lost device.** Once the owner is in:

   ```bash
   t3 auth session revoke <session id>
   ```

   It prints `Revoked session <id>.` for each one. On this host a revoke from the shell also blocks that device from pairing again until the owner lets it back in from Settings ([Avalon Flow's sign-in rules](../kin/auth.md#revoking-and-blocking-a-device)). Then `t3 auth session list` no longer shows it.

4. **On a T3 Connect host, also:** `t3 auth connect-device list`, then `t3 auth connect-device revoke <code>` for the lost device. A device still signed in to the owner's T3 account can get a new session through the relay on its own while new-device approval is off. So the owner turns on **Require approval for new devices** in **Settings → Sharing & access** from the new device. There is no shell command for that switch.

The AI sign-ins live on the host, not on the device, so they keep working.

## 4. Restore a host from backup

**When:** an update broke the data, or the disk or the server is gone.

**What the nightly backup holds** ([`backup.sh`](../../ops/kin/host/backup.sh)): all of `~/.t3/userdata` and `~/.t3/service.env`. That is the database (as a consistent copy), attachments, files and memory blobs (checked against their hashes), the secret store (connection keys, the GitHub App key, the T3 Connect link), settings, document recipes and the environment id. It leaves out logs, worktrees and caches the server rebuilds.

**What it does not hold:** `~/.config/kin/` (`backup.env`, the Android push key file), the Claude and Codex sign-ins, the `gh` login, `~/.t3/worktrees` (agents' unpushed work), `/etc/kin-litestream/`, and the builds and root-owned sandbox parts, which `install.sh` makes again.

### After a bad update

`update.sh` rolls back by itself when the new build isn't healthy. To go back after a build that passed but misbehaves, follow the roll-back paragraph in [Update](../../ops/kin/host/README.md#update). If the data itself is wrong, restore it with [restore.md](../../ops/kin/host/restore.md).

### Onto a brand-new server

1. Set up the new server as in [section 1](#1-new-host-day-one), installing the commit the old host ran (its `commit=` in `fleet-health.sh`). Attach the backup volume, or copy the chosen `kin-<date>` folder to a private place on it.
2. The new install made its own company. Put it aside, as kin:

   ```bash
   systemctl --user stop kin-server
   mv ~/.t3/userdata ~/.t3/userdata.fresh-install
   ```

   Without this, the restore stops at its environment id check and leaves the server stopped, with nothing changed.

3. Run the **Nightly backup** and **Restore and check** blocks of [restore.md](../../ops/kin/host/restore.md).
4. Put back what the backup doesn't hold: `backup.env` (then run the first backup as on day one), the push key file, Litestream's files if used. If the restored `service.env` sets `T3CODE_PORT`, rerun `sudo /root/kin-ops/ops/kin/host/setup.sh`.
5. The owner signs in to an AI account again, and reconnects GitHub under **Settings → Connections → GitHub**.
6. Run `health.sh` and `restore-drill.sh`. Then the checks at the end of restore.md: phones reconnect, recent records are there, an attachment opens.

**If the old server still runs,** stop it before you start the new one. Both would hold the same environment id and T3 Connect link.

## 5. Move a company to another server

**When:** a bigger server, another region, or another provider.

1. Agree a time with the owner. The app is unavailable from step 3 until the restore is checked.
2. Install the new server as in [section 1](#1-new-host-day-one), at the commit the old one runs. Don't pair anyone to it.
3. On the old server, as kin, stop it and take a last backup:

   ```bash
   systemctl --user stop kin-server
   systemctl --user start kin-backup
   cat ~/.t3/userdata/kin-backup-status.json
   systemctl --user disable kin-server
   ```

   Check that `ranAt` is new and `ok` is `true`. Disabling the unit keeps a reboot from starting the old server again.

4. Copy the new `kin-<date>` folder to the new server. It holds secrets in plain text: copy it over SSH, into a folder only `kin` can read.
5. Restore it on the new server from step 2 of [Onto a brand-new server](#onto-a-brand-new-server).
6. Devices that used the old server's direct or Tailscale address need the new one: pair them again as on [day one](#the-first-pairing-link).
7. After a week of the new host passing `health.sh`, remove the old server as in [section 6](#6-a-client-leaves), steps 3 to 5.

## 6. A client leaves

**When:** the contract ends.

### Give them their data

The owner or a co-owner downloads **Settings → Company details → Download everything**. Its `README.txt` says what it holds. In short: clients, contacts, projects, lists, entries, payments, comments, docs and their files, the team, and the chats, files and folders the person downloading can open. `avalon-flow.jsonl` can be imported into another Avalon Flow with `kin import`.

It is not a full backup. It leaves out credentials, sessions and bank details; archived chats; private chats and memory the downloader can't open; full memory (only titles and previews); connections and their keys; social posts; the Files Bin; settings; project membership, assignments and repeats; doc and entry history; chat pins and promises; and the invoice number counter.

Wait until the owner confirms they opened the ZIP.

### Remove the company

There is no command that deletes a company. Destroying the server and its backups is the procedure. Some things live outside the server and survive that, so end them first:

1. **On the server, in a kin shell:**
   - `t3 connect logout` turns T3 Connect off, removes the host's link at the relay and clears its sign-in.
   - The owner signs out of each AI account under **Settings → Providers**. If `~/.t3/service.env` holds a provider token, the owner revokes it in their provider account.
2. **In the client's accounts** (the owner does these; the server can't):
   - GitHub: **Disconnect** under Settings → Connections → GitHub, then revoke GitHub CLI in GitHub's Settings → Applications. If Avalon Flow made a GitHub App, delete it on GitHub from its settings page and uninstall it from their organisations.
   - Mail: remove Avalon Flow's access in each Google or Microsoft account. If they made a sign-in client only for Avalon Flow, delete it; one their other mail apps share stays.
3. **Backups:** the backup volume (14 days of `kin-<date>` folders), `~/kin-update-backups` and any `~/kin-clear-all-backup` on the server, the Litestream bucket path and its access key if used, any folder you copied for a move or a drill, and every snapshot or image of the server or its volumes at the provider.
4. **The server:** destroy it with its disks at the provider. The Android push key file and the `KIN_APNS_*` keys on it belong to the Avalon Flow app, not the client. If anyone else ever had a shell on that server, replace those keys.
5. **Confirm nothing is left:** the provider console shows no server, volume, snapshot or image for the client; the Litestream bucket has nothing under its path; the host is gone from your hosts file and `fleet-health.sh`; no copy of a `kin-<date>` folder is on your own machine.

## 7. Something is wrong

### Where the logs are

In a kin shell:

| What                   | Where                                                                         |
| ---------------------- | ----------------------------------------------------------------------------- |
| The server             | `journalctl --user -u kin-server -n 200 --no-pager` (`-f` to follow)          |
| The server's own trace | `~/.t3/userdata/logs/` (`server.trace.ndjson`, `provider/`, `terminals/`)     |
| Nightly backup         | `journalctl --user -u kin-backup` and `~/.t3/userdata/kin-backup-status.json` |
| Temp clean, Litestream | `journalctl --user -u kin-temp-clean`, `journalctl --user -u kin-litestream`  |
| Fenced agent runs      | as root: `journalctl -u 'kin-agent@*'`                                        |
| An update              | the terminal only; keep its output                                            |

### The five most likely failures

1. **`FAIL backup`.** If `~/.config/kin/backup.env` is missing, nightly backups are off: set it up as on [day one](#backups-before-hand-over). Otherwise the status file's `error` holds `backup.sh`'s message:
   - `... the same disk as kin's data or the root filesystem.`: the backup volume isn't mounted there.
   - `... is not on a LUKS/dm-crypt volume.`: encrypt it, or set the flag if it is encrypted another way.
   - `destination ... does not exist.`: mount it or fix `KIN_BACKUP_DEST`.
   - `A file or memory blob in the backup is missing or damaged.`: the earlier backups are kept. Check the live store and run the backup again, as the message says.
2. **`FAIL account: owner: sign in under Settings → Providers`.** No AI account is signed in on the host. The owner signs in again.
3. **`update.sh: not enough disk space: <mount> has <n> free, and the update needs <n> there (...)`.** Nothing changed. **Free up space now** under **Settings → Avalon Flow's computer** removes old builds and update backups; see [Storage](../../ops/kin/host/README.md#storage).
4. **`update.sh: <sha> is not healthy: ...`**, then `rolled back to <previous>`. The host runs the old build again. The reason is one of `it didn't stay up`, `it didn't answer on <url>`, or `the database is at migrations ...`. Read the server journal from that start. The failed build stays in `~/kin-builds/<sha>` until the next good update.
5. **`sandbox version changed`** (exit 42) or **`FAIL sandbox: version or port mismatch; rerun setup.sh as root`.** Run the root step in [Update](../../ops/kin/host/README.md#update).

If `update.sh` ends with `ROLLBACK STOPPED`, the server is down on purpose, to keep its data safe. Follow its message exactly.
