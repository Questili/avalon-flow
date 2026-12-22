# Running a client's Avalon Flow host

One company runs on one Linux server. This page is the operator's path through the scripts in [`ops/avalon/host/`](../../ops/avalon/host/). The [host README](../../ops/avalon/host/README.md) explains what each script does and why; this page says when to run what.

Every procedure has the same parts: when you need it, the commands, what you should see, and what to do if you don't.

## Before you start

- **An avalon shell.** Most commands run as the `avalon` user on the host. `ssh` to the host, then start [an avalon shell](../../ops/avalon/host/README.md#a-avalon-shell). The scripts (`update.sh`, `health.sh`, `restore.sh`, `restore-drill.sh`) point `systemctl` at avalon's user manager themselves, so `sudo -iu avalon ./t3code/ops/avalon/host/health.sh` works from your own shell. Write `./t3code`, not `~/t3code`: your shell would expand `~` to your own home.
- **The host CLI.** In an avalon shell, define this once. The commands below use it:

  ```bash
  t3() { AVALON_ENABLED=true node ~/avalon-current/apps/server/dist/bin.mjs "$@" --base-dir ~/.t3; }
  ```

- **A hosts file** on your own machine, outside Git: one `name ssh-target` per line. Use neutral labels such as `h01`, not company names. See [Check several hosts](../../ops/avalon/host/README.md#check-several-hosts).
- **A checked commit.** Deploy only a commit that passed the [release check](./avalon-release.md).
- **The desktop app.** People install it from the repository's releases; [Cut a desktop release](./avalon-release.md#cut-a-desktop-release) makes one and says how to open an unsigned build.
- **Client contacts.** Write down, at signing, who may ask for owner access and how you will call them back. Procedure 3 depends on it.

## 1. New host, day one

**When:** a new client signs.

**Size.** Ubuntu 24.04, amd64 or arm64; `install.sh` refuses anything else. At least 40 GB of disk: a clean install took about 12 minutes on 2 vCPUs and used 17 GB. The server needs outbound access to nodejs.org, mise.run, vite.plus, claude.ai, npm and GitHub.

Order a second volume for backups at the same time. `backup.sh` refuses a destination on the same device as `~avalon/.t3` or on `/`, and refuses one that `lsblk` doesn't show as LUKS or dm-crypt unless you set `AVALON_BACKUP_FLAGS=--i-know-dest-is-encrypted`. The backup holds the company's secrets in plain text.

### Install

Follow [Install](../../ops/avalon/host/README.md#install): fetch that approved release commit's `install.sh` to `/root/install.sh` as a root-owned mode `0700` file (or copy it over SSH from your verified local checkout at `<commit>`), then run it:

```bash
sudo curl -fsSL "https://raw.githubusercontent.com/Questili/avalon-flow/<commit>/ops/avalon/host/install.sh" -o /root/install.sh
sudo chown root:root /root/install.sh && sudo chmod 0700 /root/install.sh
sudo /root/install.sh <commit>
```

**You should see** steps 0 to 4, `setup.sh`'s checklist (deferring only `✗ backup destination set (~/.config/avalon/backup.env)` on a brand-new host), then `health.sh --bootstrap` printing `OK` for `service`, `port`, `commit`, `migrations`, `sandbox`, and `disk`, `SETUP backup` (nightly backups off), `SETUP account` (AI account not signed in yet), and `OK readiness: ready_to_pair: ...`, exiting `0`. If `install.sh` prints `Host checks failed; follow the steps above and rerun health.sh.` and exits nonzero, treat it as a real failure and fix the failing check before continuing.

**If not:** rerun the same command; it is safe to repeat and skips what is already done. `Run as root on Ubuntu 24.04.` means the wrong OS or user. `Expected a clean Avalon Flow main clone in /root/avalon-ops.` means someone changed that clone.

### Backups, before hand-over

The nightly backup is skipped while `~avalon/.config/avalon/backup.env` is missing. Nothing else stops working, so a host can run for days without one. Set it up before the owner gets access.

1. Attach, format, and mount the encrypted backup volume so `avalon` can write to it. Check the attached device name (for example `/dev/sdb` or `/dev/nvme1n1`) with `lsblk`, then as root:

   ```bash
   sudo apt-get update && sudo apt-get install -y cryptsetup
   sudo cryptsetup luksFormat /dev/<backup-disk>
   sudo cryptsetup open /dev/<backup-disk> avalon-backup
   sudo mkfs.ext4 /dev/mapper/avalon-backup
   sudo mkdir -p /mnt/backup
   sudo mount /dev/mapper/avalon-backup /mnt/backup
   sudo install -d -m 0700 -o avalon -g avalon /mnt/backup/avalon
   ```

   **After a reboot:** a LUKS volume stays locked and unmounted until you run `sudo cryptsetup open /dev/<backup-disk> avalon-backup && sudo mount /dev/mapper/avalon-backup /mnt/backup` again (unless you configure automatic unlock). If it stays unmounted, nightly backups fail safely because `/mnt/backup/avalon` does not exist until the volume is unlocked and mounted.

2. As avalon, write `~/.config/avalon/backup.env` as in [Backups](../../ops/avalon/host/README.md#backups).
3. Run the first backup and read its result:

   ```bash
   systemctl --user start avalon-backup
   journalctl --user -u avalon-backup -n 20 --no-pager
   cat ~/.t3/userdata/avalon-backup-status.json
   ~/t3code/ops/avalon/host/health.sh
   ~/t3code/ops/avalon/host/restore-drill.sh
   ```

**You should see** `Backed up /home/avalon/.t3/userdata to <dest>/avalon-<date>` in the journal, `"ok":true` with a fresh `ranAt` in the status file, `OK backup` from `health.sh`, and `nightly: integrity and foreign keys OK` from the drill.

**If not:** the journal and the status file's `error` say why. The usual ones are in [section 7](#7-something-is-wrong).

### Remote access

Give the hosted web app, phones and desktops one public HTTPS address. We don't use T3 Connect for client hosts.

1. Point a DNS A record at the server's public IPv4 address. Add an AAAA record only if this host also serves IPv6. Use a neutral name such as `h01.example.org` and a neutral host label: anyone can read the label at `/.well-known/t3/environment`. A neutral DNS name keeps the company out of DNS and certificate logs, not hidden from someone who already knows the host's address: `GET /api/avalon/invites/app` returns the company's name without signing in, by design, so the join page can name it. Each address must reach this host on port 80, even from the host itself. The script checks this with a temporary challenge file, so the public address can sit behind 1:1 NAT.
2. At the provider, allow inbound TCP **22, 80 and 443 only**. Require SSH keys, not passwords. Keep port 80 open for certificate renewal. The script changes neither the firewall nor SSH. Leave `T3CODE_LAN` and `T3CODE_HOST` unset: only nginx should face the internet.
3. From the root-owned clone, replacing the name and optional email:

   ```bash
   sudo /root/avalon-ops/ops/avalon/host/public-address.sh h01.example.org --email ops@example.org
   ```

**You should see** four `OK` lines: the public address returns this server's environment id, HTTP redirects to HTTPS, the server port stays on loopback, and the OAuth issuer stays HTTPS even with forged headers. The last check can't see the client IP without signing in. The script installs nginx and Certbot, gets a Let's Encrypt certificate, sets `AVALON_PUBLIC_URL` in `~avalon/.t3/service.env` and checks that the running server picked it up. If a restart failed, rerun the same command. Public uploads stop at 50 MB.

**If not:** check DNS and the provider rules, then `sudo nginx -t` and `sudo systemctl status certbot.timer`. Rerun the command after fixing the problem or changing the server port. The site keeps no request logs, even for proxy failures or rate limits, because URLs can contain credentials. Use `--staging` only on a test server: devices and health checks won't trust its certificate.

**Private alternative:** instead of publishing the host, install Tailscale and allow `avalon` to operate it. Join the devices to the same tailnet and use `t3 pair --tailscale` in an avalon shell.

### The first pairing link

In an avalon shell, use the public name:

```bash
t3 auth pairing create --base-url https://h01.example.org --ttl 30m
```

Look for `Issued client pairing token <id>.`, then `Token:`, **`Pair URL: https://h01.example.org/pair#token=<token>`** and `Expires at:` (UTC). Copy only the full Pair URL. It works once, for 30 minutes here or 5 minutes without `--ttl`. There is no `--role` flag. Leave out `--scope` for owner access (including `access:write`); specifying scopes replaces the defaults. Use team invitations for teammates.

**Give it safely.** Anyone who opens it first becomes an owner-level device. Call the owner on the number you wrote down at signing. While you are both on the call, send the link and wait until they have opened it. Never put it in email, a ticket or a shared chat.

**You should see**, after the owner opens it: `t3 auth pairing list` no longer shows the link, and `t3 auth session list` shows a new session whose scopes include `access:write` and whose `client:` line names their device.

**If not:** `t3 auth pairing revoke <id>` ends an unused link. Make a new one.

### The owner signs in to an AI account

In the app: **Settings → Team & agents → AI accounts**, then sign in. For Claude, the host runs Claude's own `claude auth login` and the owner pastes the whole one-time code from claude.ai into the app, including the part after `#`; no terminal is needed. Codex is listed, and signs in the same way, once the owner has turned on **Let agents use OpenAI** (under **Settings → Team & agents → Agents** on the web, or **AI accounts** or **Agents** on the phone).

**You should see** `OK account: signed in` from `health.sh`.

If the owner later turns on the agent fence (`AVALON_AGENT_FENCE=on`), fenced agents ignore that sign-in and need a token in `~/.t3/service.env`; see [Create the first lead](../../ops/avalon/host/README.md#create-the-first-lead).

### Finish

- Phone notifications: set up the keys as in [Phone notifications](../../ops/avalon/host/README.md#phone-notifications).
- Run `health.sh` once more. Exit 0, every line `OK`.
- Add the host to your hosts file. Its line in `fleet-health.sh` ends in `OK`.
- Support contact: `install.sh` writes `AVALON_SUPPORT_EMAIL=support@avalonflow.com` into `~avalon/.t3/service.env`, so **Settings → Help & guides → Support & diagnostics** shows how to reach us. It is the address the privacy policy and terms give for support, privacy and deletion requests. Pass `--support-email <address>` to `install.sh` (or set `AVALON_SUPPORT_EMAIL` for it) to use another. A rerun or an update never changes an `AVALON_SUPPORT_EMAIL` line already there, even an empty one. To change the address or add `AVALON_SUPPORT_URL` (an `https://` page), edit `service.env` and restart `avalon-server`; unset or malformed values show nothing. Neither `update.sh` nor `setup.sh` writes `service.env`, so a host installed before `install.sh` did this has no address until you add the line by hand.

## 2. Routine

### Update one host

**When:** a new commit passed the release check.

```bash
ssh <host>
sudo -iu avalon ./t3code/ops/avalon/host/update.sh <commit>
sudo -iu avalon ./t3code/ops/avalon/host/health.sh
```

The last line `update.sh` prints says what runs now. Its exit code:

| Exit | Meaning                                                                                                    | What to do                                                                                                               |
| ---- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 0    | `running <sha>, healthy: ...` or `already running <sha>.`                                                  | Run `health.sh`.                                                                                                         |
| 42   | The new build runs, but the sandbox version changed.                                                       | Do the root step in [Update](../../ops/avalon/host/README.md#update), then `health.sh`. Don't rerun `update.sh` instead. |
| 1    | Something failed. The build failed or the space check refused (old build still runs), or it `rolled back`. | Read the last lines; see [section 7](#7-something-is-wrong).                                                             |
| 1    | The last line starts `ROLLBACK STOPPED`. The server is **not running**; its data is intact.                | Don't improvise. Free disk space if that was the cause, then run the exact command the message printed.                  |

### Update many hosts

1. Run `ops/avalon/host/fleet-health.sh <hosts file> <commit>` from your clone. Fix every `FAIL` first.
2. Update one host. Check it with `health.sh` and use the app on it.
3. Update the rest one at a time.
4. Stop at the first exit other than 0, or 42 once its root step is done, and at the first failed `health.sh`. Don't move on to the next host until you know why.
5. Run `fleet-health.sh` again. Every line shows `behind=0` and ends in `OK`.

### Read fleet health

One line per host: `name reachable commit=<sha> behind=<n> migrations=<t3>/K<avalon> backup=<age> disk=<MiB free> AI=<state>`, then `OK` or `FAIL: <problem>`. Public hosts also show `HTTPS=ok` or `HTTPS=failed`. On failure, check DNS, nginx and certificate renewal: the site must answer within five seconds and its certificate must have more than 14 days left. `behind` counts commits on your named revision that the host lacks; lag alone is not a failure. `?` means unknown.

| Line ends in                        | Meaning                                                                |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `unreachable FAIL: timed out`       | No answer within 40 seconds (`--timeout 60` for more).                 |
| `unreachable FAIL: SSH failed`      | Check SSH, the host key and that the host is up.                       |
| `FAIL: nightly backups are off`     | `backup.env` is missing. Set backups up as on day one.                 |
| `FAIL: check the nightly backup`    | No backup succeeded in 36 hours. Run `health.sh` there.                |
| `FAIL: AI sign-in needed`           | The owner signs in again under Settings → Team & agents → AI accounts. |
| `FAIL: service is not stable`, etc. | Run `health.sh` on the host; its line for that check says what to do.  |

### Monthly restore drill

```bash
sudo -iu avalon ./t3code/ops/avalon/host/restore-drill.sh
```

**You should see** `Backup modified <time>`, then `nightly: integrity and foreign keys OK; migrations ...`, then a table of row totals, backup beside live.

The drill takes the newest database copy, nightly or update. If the second line starts `update:`, the nightly volume was not tested; run it again after the next nightly backup. The drill checks only the database. Once a quarter, restore a whole host onto a spare server as in [section 4](#4-restore-a-host-from-backup) and open the app on it.

**If not:** see [Test the newest database backup](../../ops/avalon/host/README.md#test-the-newest-database-backup).

## 3. The owner lost their only device

**When:** the owner has no signed-in phone or laptop left, and asks you for a way back in. An owner who kept a recovery code signs in with it themselves (see the user guide's "If you lose your devices"); this path is for when they didn't.

**Prove who is asking.** Call back the person you wrote down at signing, on the number you wrote down. Never act on the request where it arrived (email, chat, a call from a new number). If they can't be reached, wait.

1. **List the sessions.** In an avalon shell, `t3 auth session list`. The owner's devices hold `access:write` in their scopes. Teammates' sessions hold only `kin:chat`. Sessions with subject `cli` or `cli-issued-session` come from the host shell. Find the lost device by its `client:` line and `last connected`. The list doesn't name the person.
2. **Cut off the lost device first.** Otherwise a stolen device stays signed in:

   ```bash
   t3 auth session revoke <session id>
   ```

   It prints `Revoked session <id>.` for each one. On this host a revoke from the shell also blocks that device from pairing again until the owner lets it back in from Settings ([Avalon Flow's sign-in rules](../avalon/auth.md#revoking-and-blocking-a-device)). Then `t3 auth session list` no longer shows it.

3. **Let the owner back in.** Make a link as on [day one](#the-first-pairing-link) and hand it over the same way.

The AI sign-ins live on the host, not on the device, so they keep working.

## 4. Restore a host from backup

**When:** an update broke the data, or the disk or the server is gone.

**What the nightly backup holds** ([`backup.sh`](../../ops/avalon/host/backup.sh)): all of `~/.t3/userdata` and `~/.t3/service.env`. That is the database (as a consistent copy), attachments, files and memory blobs (checked against their hashes), the secret store (connection keys, the GitHub App key), settings, document recipes and the environment id. It leaves out logs, worktrees and caches the server rebuilds.

**What it does not hold:** `~/.config/avalon/` (`backup.env`, the Android push key file), the Claude and Codex sign-ins, the `gh` login, `~/.t3/worktrees` (agents' unpushed work), `/etc/avalon-litestream/`, the nginx site and certificates, and the builds and root-owned sandbox parts, which `install.sh` makes again.

### After a bad update

`update.sh` rolls back by itself when the new build isn't healthy. To go back after a build that passed but misbehaves, follow the roll-back paragraph in [Update](../../ops/avalon/host/README.md#update). If the data itself is wrong, restore it with [`restore.sh`](../../ops/avalon/host/restore.sh) (see [restore.md](../../ops/avalon/host/restore.md)).

### Onto a brand-new server

1. Do only the [install step](#install) on the new server, installing the commit the old host ran (its `commit=` in `fleet-health.sh`). Attach the backup volume, or copy the chosen `avalon-<date>` folder to a private place on it.
2. Run [`restore.sh`](../../ops/avalon/host/restore.sh) with `--replace-existing --different-company` (since `install.sh` created an empty company with its own `environment-id`, these flags move it aside into `~/.t3/before-restore-…/previous/` without deleting it; see [restore.md](../../ops/avalon/host/restore.md)):

   ```bash
   sudo -iu avalon ./t3code/ops/avalon/host/restore.sh /mnt/backup/avalon/avalon-<date> --replace-existing --different-company
   ```

   Expect `restore.sh` to print `Restore succeeded. Health says: ...` and exit `3` until steps 3–5 below are finished (`backup`, `account`, and for public hosts `public`). Remove `~/.t3/before-restore-*` once step 6 checks out.

3. Put back what the backup doesn't hold: `backup.env` (then run the first backup as on day one), the push key file, Litestream's files if used. If the restored `service.env` sets `T3CODE_PORT`, rerun `sudo /root/avalon-ops/ops/avalon/host/setup.sh`.
4. For a public host, point DNS at the new server and rerun [Remote access](#remote-access) there with the same name. The backup restores `AVALON_PUBLIC_URL`, not the proxy or certificate. For a private host, set up Tailscale again.
5. The owner signs in to an AI account again, and reconnects GitHub under **Settings → Connections → GitHub**.
6. Run `health.sh` and `restore-drill.sh`. Then the checks at the end of [restore.md](../../ops/avalon/host/restore.md): phones reconnect, recent records are there, an attachment opens.

**If the old server still runs,** stop it before you start the new one. Both would hold the same environment id.

## 5. Move a company to another server

**When:** a bigger server, another region, or another provider.

1. Agree a time with the owner. The app is unavailable from step 3 until the restore is checked.
2. Do only the [install step](#install) on the new server, at the commit the old one runs. Don't pair anyone to it.
3. On the old server, as avalon, stop it and take a last backup:

   ```bash
   systemctl --user stop avalon-server
   systemctl --user start avalon-backup
   cat ~/.t3/userdata/avalon-backup-status.json
   systemctl --user disable avalon-server
   ```

   Check that `ranAt` is new and `ok` is `true`. Disabling the unit keeps a reboot from starting the old server again.

4. Copy the new `avalon-<date>` folder to the new server. It holds secrets in plain text: copy it over SSH, into a folder only `avalon` can read.
5. Restore it on the new server from step 2 of [Onto a brand-new server](#onto-a-brand-new-server).
6. Keep the DNS record pointing to the new host after running `public-address.sh` there. Devices that used the old server's direct or Tailscale address need the new one: pair them again as on [day one](#the-first-pairing-link).
7. After a week of the new host passing `health.sh`, remove the old server as in [section 6](#6-a-client-leaves), steps 3 to 5.

## 6. A client leaves

**When:** the contract ends.

### Give them their data

The owner or a co-owner downloads **Settings → Company details → Download everything**. Its `README.txt` says what it holds. In short: clients, contacts, projects and who is on them, lists, entries, payments, comments, docs and their files, the team, company memory in full, the standing rules, social posts, who each task is with and how it repeats, entry history, earlier doc versions, the last number in each numbering series, company settings, connected services (company connections, teammates' mailbox accounts, and teammates' own services by label and host, without tokens or keys), company-mailbox mail rules and trusted billing/bank senders (with four-digit account endings), the downloader's own chat promises, Spaces with layout history, Files undo history, and the chats, files and folders the person downloading can open. `avalon-flow.jsonl` can be imported into another Avalon Flow with `avalon import`.

It is not a full backup. It leaves out credentials, sessions and full bank account details from company profile (four-digit bank alert endings appear in `mail-rules.*`); personal-mailbox mail rules, even the downloader's own; archived chats; private chats, private memory, private mail docs and other people's chat promises; personal mailbox contents; other people's Space layouts, personal bar pins and personal workflow summaries; the Files Bin; chat pins and background watches; and operational logs, queues, caches and usage counters.

Wait until the owner confirms they opened the ZIP.

### Hand over a full backup (only if the owner asks)

The legal pages promise one full backup, once, with our notification keys taken out. Do this before the wipe.

1. Copy the newest `avalon-<date>` folder from the backup destination to a private folder on your own machine over SSH.
2. In the copy's `service.env`, delete every `AVALON_APNS_*` line and the `AVALON_FCM_SERVICE_ACCOUNT_FILE` line. They belong to the Avalon Flow app, not the client. The Android key file itself is never in the backup.
3. Check the copy: `grep -E '^(AVALON_APNS_|AVALON_FCM_)' <copy>/service.env` prints nothing, and `<copy>/userdata/statev2.sqlite` is there.
4. Tell the owner what it holds before sending it: the whole database and files, including teammates' private chats and private memory, and the keys and mailbox sign-ins stored on the host, all unencrypted. Send it by a secure transfer, then delete your copy.

### Remove the company

Do not wipe the host until the owner has exported their data (**Download everything** above) and confirmed they opened the ZIP.

1. **Owner disconnects external accounts** (the host cannot end these):
   - **AI accounts:** sign out under **Settings → Team & agents → AI accounts**, and revoke any provider token stored in `~/.t3/service.env`.
   - **GitHub:** **Disconnect** under **Settings → Connections → GitHub**, revoke GitHub CLI in GitHub's Settings → Applications, and delete/uninstall any GitHub App Avalon Flow created.
   - **Mail:** remove Avalon Flow's access in each Google or Microsoft account (and delete any sign-in client created only for Avalon Flow).

2. **Dry run on the host** as `avalon`, typing the company name exactly as stored on the host:

   ```bash
   sudo -iu avalon ./t3code/ops/avalon/host/wipe-company.sh --dry-run --company "<company name>"
   ```

   **You should see** every path the wipe will remove (with file counts and byte sizes), the units it will stop, and the operator checklist with the nightly backup destination. Nothing is stopped or deleted.

3. **Run the wipe** once the dry run matches the right host:

   ```bash
   sudo -iu avalon ./t3code/ops/avalon/host/wipe-company.sh --company "<company name>" --yes-delete-this-company
   ```

   If the database is missing or unreadable, confirm the hostname instead: `--no-name-check --host "<hostname>" --yes-delete-this-company`.

   The script stops and disables the server and timers, removes the data directory contents (`userdata`, `worktrees`, `workflows`, `caches`, `service.env`), `~/avalon-update-backups`, `~/avalon-clear-all-backup`, local temp staging (`~/.cache/avalon-tmp` and any `avalon`-owned `TMPDIR` under home), and `~/.config/avalon/backup.env`, then prints a receipt (also saved in `~avalon/`, path printed) with no company content or secrets. It uses plain deletion, not secure erase: disk-level erasure is destroying the server and its volumes at the provider.

   The services stay off, including after a reboot. To reuse the host for another company, rerun root's `setup.sh` to turn them back on. A successful `restore.sh` also turns the server and the temp clean back on; nightly backups come back only if `~/.config/avalon/backup.env` is in place before the restore.

4. **Copy the receipt off the host** before destroying it: the receipt file lives in `~avalon/` and dies with the server. Keep it for the client and your records.

5. **Finish the operator checklist** printed in the receipt, in order:
   - **Destroy the server and volumes:** delete the cloud server, all attached volumes, and every provider snapshot or image. The Android push key file and `AVALON_APNS_*` keys belong to the Avalon Flow app, not the client; replace them if anyone else had shell access.
   - **Delete off-box backups** after the agreed retention: remove the backup destination listed in the receipt, any custom `AVALON_UPDATE_BACKUPS` folder, any Litestream bucket path and its access key, and any manual copy made for a move or drill.
   - **Remove DNS:** delete the DNS A/AAAA records before releasing the IP address (or remove the host from Tailscale) and remove the host from your hosts file.
   - **Confirm nothing is left:** the provider console shows no server, volume, snapshot, or image for the client; the Litestream bucket has nothing under its path; the host is gone from your hosts file and `fleet-health.sh`; no copy of an `avalon-<date>` folder is on your own machine.

## 7. Something is wrong

### Where the logs are

In an avalon shell:

| What                   | Where                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------- |
| The server             | `journalctl --user -u avalon-server -n 200 --no-pager` (`-f` to follow)             |
| The server's own trace | `~/.t3/userdata/logs/` (`server.trace.ndjson`, `provider/`, `terminals/`)           |
| Nightly backup         | `journalctl --user -u avalon-backup` and `~/.t3/userdata/avalon-backup-status.json` |
| Temp clean, Litestream | `journalctl --user -u avalon-temp-clean`, `journalctl --user -u avalon-litestream`  |
| Fenced agent runs      | as root: `journalctl -u 'avalon-agent@*'`                                           |
| An update              | the terminal only; keep its output                                                  |

### The five most likely failures

1. **`FAIL backup`.** If `~/.config/avalon/backup.env` is missing, nightly backups are off: set it up as on [day one](#backups-before-hand-over). Otherwise the status file's `error` holds `backup.sh`'s message:
   - `... the same disk as avalon's data or the root filesystem.`: the backup volume isn't mounted there.
   - `... is not on a LUKS/dm-crypt volume.`: encrypt it, or set the flag if it is encrypted another way.
   - `destination ... does not exist.`: mount it or fix `AVALON_BACKUP_DEST`.
   - `A file or memory blob in the backup is missing or damaged.`: the earlier backups are kept. Check the live store and run the backup again, as the message says.
2. **`FAIL account: owner: sign in under Settings → Team & agents → AI accounts`.** No AI account is signed in on the host. The owner signs in again.
3. **`update.sh: not enough disk space: <mount> has <n> free, and the update needs <n> there (...)`.** Nothing changed. **Free up space now** under **Settings → Avalon Flow's computer** removes old builds and update backups; see [Storage](../../ops/avalon/host/README.md#storage).
4. **`update.sh: <sha> is not healthy: ...`**, then `rolled back to <previous>`. The host runs the old build again. The reason is one of `it didn't stay up`, `it didn't answer on <url>`, or `the database is at migrations ...`. Read the server journal from that start. The failed build stays in `~/avalon-builds/<sha>` until the next good update.
5. **`sandbox version changed`** (exit 42) or **`FAIL sandbox: version or port mismatch; rerun setup.sh as root`.** Run the root step in [Update](../../ops/avalon/host/README.md#update).

If `update.sh` ends with `ROLLBACK STOPPED`, the server is down on purpose, to keep its data safe. Follow its message exactly.

## Tested company scale

Nightly CI (`.github/workflows/avalon.yml`, job `wire-scaled`) enforces two server budgets on one host:

- **25-person company** (`node apps/server/scripts/avalon-company-scale.ts`): 25 people (2 owners, 23 teammates), 40 chats (25 direct, 15 groups), 2,000 messages, 300 tasks, and 60 clients. Per-person app-open reads stay at or under 50 ms (75 ms for Needs you) and 16–64 KiB on the wire; a 25-person simultaneous message burst stays at or under 50 ms per person, 300 ms wall time, and 2 KiB per message. With 10,000 tasks and all 25 people in one room, a 5 KB message holds up an unrelated write for at most 250 ms.
- **20,000 register entries** (`AVALON_WIRE_ENTRIES=20000 node apps/server/scripts/avalon-wire-scaled.ts`): 17,600 tasks, 800 invoices, 1,600 expenses, 2,000 clients, 160 projects, and 800 docs. Hot reads across owner, co-owner, and member stay at or under 32 KiB unpaged / 64 KiB paged and 50–1,000 ms server time.
