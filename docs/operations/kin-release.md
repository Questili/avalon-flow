# Releasing Avalon Flow

The code keeps the earlier name "Kin" in its identifiers (commands, file and folder names, environment variables, tool names), and this document writes them as they are.

An Avalon Flow release is a commit on `main` that runs on the host. The release check runs every Avalon Flow check we have on this Mac and compares the result with the last release, so only new findings need a decision. Deploying stays a manual step.

## Steps

1. On a clean checkout of the commit you want to ship: `KIN_RELEASE_CHECK_DIR=~/code/kin-lane-a/release-check BOMBADIL=<path to bombadil> node scripts/kin-release-check.ts --full`. Use `--quick` (under 10 minutes) for a small fix.
2. Read `summary.md` or `report.html` in the folder it prints. NEW findings block the release. STILL PRESENT ones were already there at the last release. FIXED ones are gone.
3. Deploy the commit you checked: `ssh` to the host, then `sudo -iu kin ~/t3code/ops/kin/host/update.sh <commit>`; `summary.md` ends with the line when the check passed. It builds that commit even if `main` has moved on, so a merge after the check doesn't ship unchecked. It backs up the database, switches, checks health, and rolls back by itself. A non-zero exit means the host is on the previous build again. Its last lines say why. The first deploy that brings the Avalon Flow name and its check needs the host's clone fast-forwarded first: see [Update](../../ops/kin/host/README.md#update).
4. Mark it: `node scripts/kin-release-check.ts --mark-released <commit>`, then commit `ops/kin/releases.json` to `main`.

## Publishing phone updates

Build iOS and Android locally. Expo hosts only the signed JavaScript update feed. Your first update-capable build, and any change to its native fingerprint, still needs a new install.

**Set up once.** The release lead checks that the Avalon Flow Expo project supports signed updates and that its channel points to the same-named branch (both default to `production`). On the build Mac, the lead generates a signing key and certificate outside any checkout. Run this from `apps/mobile` with dependencies installed, using fresh private directories:

```sh
umask 077
./node_modules/.bin/expo-updates codesigning:generate \
  --key-output-directory "$HOME/.config/kin-build/phone-update/keys" \
  --certificate-output-directory "$HOME/.config/kin-build/phone-update/cert" \
  --certificate-validity-duration-years 10 --certificate-common-name "Avalon Flow"
```

Keep `KIN_EAS_PROJECT_ID` and the absolute `KIN_UPDATES_CODE_SIGNING_CERT` path in the Mac's local build environment. The build embeds the certificate, not the key. In the publishing shell, also set `KIN_UPDATES_PRIVATE_KEY` to the private key's path outside Git and load `EXPO_TOKEN` from the Mac's private credential store. Do not commit these settings or copy the private key into build folders. Leave `T3CODE_MOBILE_UPDATES_ENABLED` unset or set it to `1`. If using a non-default `KIN_UPDATES_CHANNEL`, export it in both shells before building or publishing. Changing the channel or certificate requires another phone build.

After branding and before the local native build, run these commands from the branded copy’s `apps/mobile`. Expo’s native config plugin needs a path relative to that directory. The publisher prepares the same path automatically.

```sh
cp "$KIN_UPDATES_CODE_SIGNING_CERT" phone-update-certificate.cer
export KIN_UPDATES_CODE_SIGNING_CERT=phone-update-certificate.cer
```

Copy only the public certificate. If the local build archives its inputs (as with `eas build --local`), make sure this file is included in the archive. Use the same channel in the build profile if the local wrapper sets one. Use a fresh publishing shell with the original absolute certificate path.

**Publish.** Use a clean checkout at the full commit you intend to publish and the same native app settings as the installed local build (including the Apple team, Expo owner, and any version or platform overrides used to build it). Record each installed build’s runtime fingerprint from its native build output. Compare and publish one platform at a time:

```sh
KIN_LAST_BUILD_FINGERPRINT="$IOS_BUILD_FINGERPRINT" ops/kin/phone-update/publish.sh "$(git rev-parse HEAD)" --platform ios --print-only
```

Use the Android fingerprint and `--platform android` for Android. After checking the channel, project and fingerprint, drop `--print-only` to publish. Without `--platform`, the script targets both platforms; without a build fingerprint, it cannot confirm that either installed build can take the update.

**Confirm or roll back.** On a phone with the matching build, open the app online and give it time to download. Close it fully and reopen it. Under **This phone → About**, compare **Running update** with the first eight characters of that platform's update ID in Expo (not the update group ID). **Built-in** means it is running the bundle shipped with the install. To roll back, run the same publisher from a clean checkout of the previous good compatible commit. If that commit predates the publisher, republish the previous signed update group from the branded mobile project with `npx --yes eas-cli@25.3.0 update:republish` (read only, not run). Verify the new update ID on a phone again.

## The release check

| Stage        | Runs                                                                                                | Mode  |
| ------------ | --------------------------------------------------------------------------------------------------- | ----- |
| `static`     | `vp run check:changed <last release>`, including the Avalon Flow rules in `docs/kin/RULES.md`       | quick |
| `models`     | `node scripts/kin-model.ts`, skipping models `static`'s `check:changed` already ran                 | quick |
| `properties` | the `*.property.test.ts` files beside Avalon Flow's pure rules                                      | quick |
| `lifecycle`  | every verify-kin lifecycle script (`run-all.sh --list`), shared across parallel instances           | quick |
| `migrate`    | the last release's company database, started on this build, then `doctor` and two lifecycle scripts | full  |
| `ui-fuzz`    | Bombadil as owner, co-owner, lead and member, 2 minutes each (`--fuzz-time`)                        | full  |
| `lookbook`   | the [look book](kin-lookbook.md) captured and compared with the owner's accepted set                | full  |

- Every failure becomes a finding with a fingerprint built from the stage, check, step, role and normalised message, so the same failure matches across runs. `findings.json` holds them.
- By default a run is compared with the last release in `ops/kin/releases.json`. `--against <commit|findings.json>` picks another. A finding that is not in the baseline is NEW.
- The exit is non-zero on any finding from a deterministic stage, and on a NEW fuzz finding. A deterministic failure stops the later stages unless you pass `--keep-going`. `--only <stage,…>` runs a subset.
- `lookbook` makes each changed, new, missing or uncaptured screen a finding, so a release with a screen the owner hasn't seen fails until he accepts the set (`kin-lookbook accept`). It compares with `~/.kin-lookbook/accepted` (or `$KIN_LOOKBOOK_ACCEPTED`) and skips, saying so, on a machine that has none.
- No model is called. Provider CLIs are stubbed on `PATH` for every stage, and the fuzz runner fails if any agent turn produced a token.
- `lifecycle` splits the scripts across `--lifecycle-workers N` instances (default: a third of the cores, at most 4), each taking the next script left. A script that needs another's state lives in that script, so order across workers doesn't matter.
- A `--full` run keeps `<dir>/<commit>/fixture`, the first lifecycle instance's company after its share of the scripts (all of them with `--lifecycle-workers 1`). The next release's `migrate` stage starts the new build on a copy of it. If the last release has no fixture, `migrate` is skipped and says so. Fuzz traces are deleted after summarising, unless you pass `--keep-traces`.

## What update.sh does on the host

Only after the build passes does it stop `kin-server` and take a `sqlite3 .backup` of `~/.t3/userdata/statev2.sqlite` into `~/kin-update-backups` (or `$KIN_UPDATE_BACKUPS`). It keeps the 10 newest (3 while the nightly backup last succeeded within 36 hours) and never touches files it didn't name. It refuses to start when a disk it writes to lacks room for that copy, twice the database and 1 GiB to spare. Then it switches `~/kin-current` and starts the server. The build is healthy when the service is up with no restarts, the server answers on its port, and the database's T3 and Avalon Flow migrations have reached the build's highest. If any of those fails, it switches back to the previous build. If the failed build had already migrated the database, it also restores the backup. The migrated copy stays beside it as `statev2.sqlite.failed-<sha>`. The restore copies the backup beside the database and checks it before renaming it into place. If that fails, it starts nothing: `kin-server` stays stopped with its data intact, and the last line names the backup, where the migrated copy is, and the command that finishes the restore. A failure after the stop but before the new build starts puts back the previous env file, units and link and starts the previous build. It keeps the 3 newest builds, about 7 GB each. `scripts/kin-update.test.ts` runs these paths against a fake host.

A host backup, this one or the nightly one, holds everything, every person's own mail cards and the connection keys included, and is for the operator only.

## Running it on a second machine

A full check takes over an hour on a laptop. A faster machine you can reach over ssh can run it instead. This is optional: when that machine is off, asleep, busy with another run, or can't fetch the commit, the check runs on this one, and the result is the same either way.

1. On the second machine: a clone of this repo with `vp i`, Java 21, `fd`, `rg` and `lsof` on `PATH`, Chromium for Playwright (`node <playwright-core>/cli.js install --with-deps chromium` from `scripts/`), and Bombadil with `BOMBADIL` pointing at it. Run it as a normal user: as root, the server tests that expect a permission error fail, so `static` reports findings this machine wouldn't. `KIN_VERIFY_HEADLESS=1` keeps browser windows off its screen.
2. Give it a command that sets that environment and runs `bash <clone>/scripts/kin-release-remote.sh "$@"`.
3. Here, set `KIN_RELEASE_REMOTE` to the ssh host (an alias in your `~/.ssh/config`) and `KIN_RELEASE_REMOTE_COMMAND` to that command. The commit must be pushed. Pass `--here` to run locally anyway.

The findings, summary and (on `--full`) the new fixture come back into the usual folder here, with the full output in `remote.log`. A `--full` run sends the last release's fixture there first, so `migrate` checks the same thing on either machine. No credentials go to the second machine: no stage needs one.

## Pictures on the host

Avalon Flow draws each picture in a browser held in a user systemd scope (1 GB of memory, 256 tasks) where the host has one. A host without a user scope, such as a container, draws without it and relies on the container's own memory limit.
