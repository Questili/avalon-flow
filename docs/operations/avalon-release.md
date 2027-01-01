# Releasing Avalon Flow

An Avalon Flow release is a commit on `main` that runs on the host. Deploying stays a manual step.

## Steps

1. Verify the commit on a clean checkout and review CI results.
2. Before deploying the host, check `AVALON_REQUIRED_PHONE_LEVEL` in `apps/server/src/avalon/appRequirement.ts` against what is currently running on the host. If the commit raises it, verify a phone build carrying that level (`AVALON_APP_LEVEL` in `packages/client-runtime/src/avalon/avalonAppLevel.ts`) is already published and installable before running `update.sh` (see [Minimum phone app](../../ops/avalon/host/README.md#minimum-phone-app)); otherwise older phones will be turned away as soon as the host restarts.
3. (The first release with Spaces is deployed [its own way](#the-release-that-moves-the-lists-into-spaces).) Deploy the commit you checked: `ssh` to the host, then `sudo -iu avalon ./t3code/ops/avalon/host/update.sh <commit>`. It builds that commit even if `main` has moved on, so a merge after the check doesn't ship unchecked. It backs up the database, switches, checks health, and rolls back by itself. A non-zero exit means the host is on the previous build again. Its last lines say why. The first deploy that brings the Avalon Flow name and its check needs the host's clone fast-forwarded first: see [Update](../../ops/avalon/host/README.md#update).

## The release that moves the lists into Spaces

Only builds up to `LAST_TO_MOVE` in `update.sh` can move the lists. A later one refuses on a host that still has them, and names that commit: deploy it as below first, then the later one.

A build with Spaces doesn't show the old lists, so a plain `update.sh <commit>` refuses while a host still has lists to move. Two runs replace step 3 of that one deploy. On a host that still runs under the name Kin they are the two runs of [`adopt-kin-host.sh`](../../ops/avalon/host/README.md#a-host-from-before-the-rename) as root, which give it today's names in the same stop. Everywhere else, as `avalon`:

1. `update.sh <commit> --rehearse`, at any time. It builds the commit and tries the whole move on a copy, beside the running server. The owner reads the list it prints. What is under "Do these first" is done in the version they use today, and then it is rehearsed again. When it passes, it ends with the next command, with a code that stands for that list, and with how long the server will be away, reckoned from how long the rehearsal took.
2. `update.sh <commit> --agreed <code>`, when nobody minds that long without the server. It stops the server, takes a copy, moves everything in one transaction with every check run again, and starts the new build. More work done since the rehearsal is fine. A new kind of difference is refused, and then rehearse again. If the move or the new build fails, today's build starts again on the untouched lists. If the run itself is cut off, run the same command again.

Add `--person <id>` to both when it says it can't tell who the owner is.

The way back is `update.sh --undo-move`. It puts back the lists, the settings and the build from right before the move, starts that build and says so. Everything written after the move is only in the database it moves aside, `statev2.sqlite.after-move-<sha>` (with `-2`, `-3` and so on when that name is taken: it never replaces one). Whoever signed in since signs in again. If it is cut off, run it again. Moving again later starts with a new rehearsal. It needs the earlier build, which later updates remove from `~/avalon-builds`, so decide within the next update or two. The copy itself is never pruned.

## Cut a desktop release

The desktop app is built by GitHub and attached to a draft release on this repository. Product links to the desktop app open the download page at `https://app.avalonflow.app/download` (`ops/avalon/hosted-app/download/`), whose buttons download each file from the latest published release (`releases/latest/download/<file>`). The files carry no version in their names (`Avalon-Flow-mac-arm64.dmg`, `Avalon-Flow-mac-x64.dmg`, `Avalon-Flow-windows-x64.exe`, `Avalon-Flow-linux-x64.AppImage`) so those links keep working from one release to the next: renaming them breaks the page's buttons. Keep the first-open steps below and on the page the same.

1. Set `branding/version.json` on `main` to the version you are releasing, if it isn't already.
2. Actions → **Avalon Flow desktop release** → **Run workflow** on `main`, with that version (for example `1.0.0`). It checks the branding, then builds macOS (Apple silicon and Intel), Windows x64 and Linux x64 (AppImage) from the same branded copy a local build uses.
3. Open the draft release `v<version>`. Check it holds four installers and `SHA256SUMS`. The Intel Mac build is retried once; if it still fails, the draft is made without it and its notes say "No Intel Mac build in this release", while a failed Linux, Windows or Apple silicon build makes no draft. The download page currently omits the Intel Mac link; when an Intel build is attached to a release, restore the link in `ops/avalon/hosted-app/download/index.html` and its test row in `ops/avalon/hosted-app/app-links.test.ts`. Install at least the build for your own computer, then **Publish release**. Publishing creates the tag. To start over, delete the draft and run the workflow again.

The builds are unsigned, and the app doesn't update itself, since macOS only applies updates to signed apps. People download each new version from the download page and install it over the old one; their data stays. Signing and updates need signing certificates, update manifests on the release, and removing the updater guard in `scripts/lib/avalonBrandGuards.ts`.

What people see the first time they open an unsigned build:

- **macOS:** open the disk image and drag Avalon Flow to Applications. Opening it says Apple could not verify it and offers only **Done** and **Move to Trash**. Click **Done**, open **System Settings → Privacy & Security**, scroll to **Security**, click **Open Anyway** (shown for about an hour after the attempt), enter your login password, then **Open Anyway** again. Later opens work normally.
- **Windows:** the installer shows "Windows protected your PC". Click **More info**, then **Run anyway**. If the browser warns that the file isn't commonly downloaded, choose **Keep** (in Edge, **…** → **Keep** → **Show more** → **Keep anyway**).
- **Linux:** make the AppImage executable (`chmod +x Avalon-Flow-linux-x64.AppImage`) and run it. Ubuntu 24.04 needs `sudo apt install libfuse2t64` first.

## Publishing phone updates

iOS and Android builds stay local. Our update feed serves static files from our domain; the installed app verifies each manifest against the certificate baked into that build. The feed itself does not use an Expo account or token, but the phone release needs Avalon Flow's Expo project ID. Set `AVALON_EAS_PROJECT_ID` and run `node scripts/avalon-brand.ts --check --mobile` before preparing a release. The production configuration refuses to build without it. A local debug build can leave it unset by setting `APP_VARIANT=development`; remote updates are then disabled. The first update-capable build, a feed URL, channel or certificate change, or a different native fingerprint still needs a new phone install.

### Set up once

The release lead generates the key pair and certificate outside any checkout. Run this from an installed `apps/mobile`, using fresh private directories:

```sh
umask 077
./node_modules/.bin/expo-updates codesigning:generate \
  --key-output-directory "$HOME/.config/avalon-build/phone-update/keys" \
  --certificate-output-directory "$HOME/.config/avalon-build/phone-update/cert" \
  --certificate-validity-duration-years 10 --certificate-common-name "Avalon Flow"
```

Create a dedicated Vercel project in the hosted-app scope and attach the update domain. It must serve public files without a Vercel login. Add the DNS records Vercel gives you and wait for HTTPS to work. Keep these settings in the build Mac's local configuration, not in Git:

- Both shells: `AVALON_UPDATES_URL` (the HTTPS URL ending in `/manifest`), `AVALON_UPDATES_CODE_SIGNING_CERT` (absolute path to the public certificate), and optional `AVALON_UPDATES_CHANNEL` (default `production`). Leave `T3CODE_MOBILE_UPDATES_ENABLED` unset or set it to `1`. The privacy policy says the phone app sends no crash reports, and a production build holds to it: it stops, naming the setting, if any mobile trace setting is set (`EXPO_PUBLIC_OTLP_TRACES_URL`, `_DATASET` or `_TOKEN`, or the same under `T3CODE_MOBILE_OTLP_TRACES_`), and it points crash reports at an address that never resolves even when `T3CODE_RELAY_URL` is set, since that setting is also the phone's T3 Connect relay. Development and preview builds keep both.
- Publishing only: `AVALON_UPDATES_PRIVATE_KEY` (path outside Git) and `AVALON_UPDATES_VERCEL_PROJECT` (the dedicated feed project's name). Keep the key out of build directories and the native build shell. Vercel deploy never needs the key.

Before running the local native build, go to the branded copy's `apps/mobile` and stage the public certificate. Expo's native plugin needs a project-relative path:

```sh
cp "$AVALON_UPDATES_CODE_SIGNING_CERT" phone-update-certificate.cer
export AVALON_UPDATES_CODE_SIGNING_CERT=phone-update-certificate.cer
```

If your local build archives its inputs, make sure it includes the copied certificate. If the wrapper sets a build-profile channel, match it. Use the same native settings in build and publish, including any Apple team, Expo project, production version, or platform overrides the build uses. Record each installed build's runtime fingerprint and open a fresh publishing shell with the original absolute certificate path.

### Build and publish

Use a clean checkout of the release commit. Compare one platform at a time with the installed build. Start with iOS, for example:

```sh
sha=$(git rev-parse HEAD)
AVALON_LAST_BUILD_FINGERPRINT="$IOS_BUILD_FINGERPRINT" ops/avalon/phone-update/publish.sh "$sha" --platform ios --print-only
AVALON_LAST_BUILD_FINGERPRINT="$IOS_BUILD_FINGERPRINT" ops/avalon/phone-update/publish.sh "$sha" --platform ios --build-only --first
ops/avalon/phone-update/publish.sh --deploy "$FEED_DIR"
```

`FEED_DIR` is the path printed after **Prebuilt output**. Check the channel and fingerprint before building; inspect `$FEED_DIR/.vercel/output/static/index.json` for the update ID before deploying. `--build-only` exports, signs and stages the files; it does not deploy. Supplying no platform exports both, but cannot compare two installed fingerprints in one run.

Use `--first` only on an empty feed. For Android, substitute its fingerprint and `--platform android`. For Android after the first publish, and for every later publish, replace `--first` with `--previous "$LAST_FEED_DIR"` (the latest deployed prebuilt directory) or `--previous "${AVALON_UPDATES_URL%/manifest}"` (the live feed origin). Save the latest deployed directory and publish one at a time: deploying from an older snapshot can undo another release. The feed keeps each channel, runtime and platform's latest manifest as well as previously served assets, so older installs and downloads still have their files.

### Three traps the first builds hit

- **The Android build can embed the wrong fingerprint.** Gradle computes it midway through the build, when the update library's own plugin folder already holds build files, so it differs from the value a clean checkout gives, and no update would ever match. Compute it before Gradle and pin it: `export EXPO_UPDATES_FINGERPRINT_OVERRIDE=$(./node_modules/.bin/expo-updates runtimeversion:resolve --platform android --workflow managed | tail -1 | jq -r .runtimeVersion)`. Afterwards `unzip -p "$APK" assets/fingerprint` must print the same value.
- **The app version is part of the fingerprint.** A build profile that sets `T3CODE_MOBILE_VERSION` (the TestFlight profile does) changes it, so publish with the same value set. For an iOS archive, `unzip -p "$IPA" 'Payload/*.app/EXUpdates.bundle/fingerprint'` is the value to pass as `AVALON_LAST_BUILD_FINGERPRINT`.
- **Publish after the build, not before.** The app only takes an update newer than the bundle it shipped with. An update signed before a build was made is ignored by that build, with "no update available" and no error.

### Confirm or roll back

Open the app online on a phone with the matching build, let it download the update, then fully close and reopen it. In **This phone → About → Running update**, compare the displayed first eight characters with that platform's update ID in the deployed `index.json`. **Built-in** means the app is running the bundle shipped in the install.

After the first deploy, also ask the feed for a native version it does not have. It must answer an empty 204, not a 404 (the app logs a 404 as an error at every launch):

```sh
curl -i -H 'expo-protocol-version: 1' -H 'expo-platform: ios' -H 'expo-channel-name: production' \
  -H 'expo-runtime-version: none' "$AVALON_UPDATES_URL"
```

To switch off over-the-air updates for one installed build, publish a signed rollback-to-embedded directive. Use the latest deployed **local** prebuilt directory (not an HTTPS origin), the affected build's exact channel and runtime, and the same certificate and key as that build. It does not export an app or recompute the installed runtime:

```sh
AVALON_UPDATES_CHANNEL=production ops/avalon/phone-update/publish.sh "$(git rev-parse HEAD)" \
  --build-only --previous "$LAST_FEED_DIR" --platform ios \
  --rollback-to-embedded "$IOS_BUILD_FINGERPRINT"
ops/avalon/phone-update/publish.sh --deploy "$FEED_DIR"
```

Set `FEED_DIR` to the new **Prebuilt output**, not `LAST_FEED_DIR`. Check that the expected row in its `index.json` says `"directive": "rollBackToEmbedded"` before deploying. Only the selected channel, runtime and platform stop receiving the current update. For Android, repeat with the Android fingerprint and `--platform android`, using the newly deployed output as `--previous`. Open a matching phone online and let it check, then fully close and reopen it. Confirm **This phone → About → Running update** shows **Built-in**. Phones that cannot reach the feed or check for updates do not switch immediately. To resume updates, publish a good update with this rollback directory as `--previous`.

To roll back to earlier code rather than the installed bundle, check out the earlier good commit with the same native fingerprint and use the same build and deploy steps, passing the **current** feed to `--previous`. This signs a new update ID with a new timestamp and the old code. Re-deploying an older directory is not a rollback for a phone that already downloaded the bad update; the app prefers the newer timestamp. Confirm the new rollback ID on the phone.

**Expo-hosted alternative.** Expo's [code signing documentation](https://docs.expo.dev/eas-update/code-signing/) requires a paid Production or Enterprise plan. With `AVALON_UPDATES_URL` unset in the native build, set `AVALON_EAS_PROJECT_ID` and the signing certificate instead. Set up the Expo channel to point to the same-named branch. Publish with `--feed expo`, an exported `EXPO_TOKEN`, and the same certificate and key checks. Run with `--print-only` first; removing that flag publishes through EAS rather than staging a Vercel directory.

## What update.sh does on the host

Only after the build passes does it stop `avalon-server` and take a `sqlite3 .backup` of `~/.t3/userdata/statev2.sqlite` into `~/avalon-update-backups` (or `$AVALON_UPDATE_BACKUPS`). It keeps the 10 newest (3 while the nightly backup last succeeded within 36 hours) and never touches files it didn't name. It refuses to start when a disk it writes to lacks room for that copy, twice the database and 1 GiB to spare. Then it switches `~/avalon-current` and starts the server. The build is healthy when the service is up with no restarts, the server answers on its port, and the database's T3 and Avalon Flow migrations have reached the build's highest. If any of those fails, it switches back to the previous build. If the failed build had already migrated the database, it also restores the backup. The migrated copy stays beside it as `statev2.sqlite.failed-<sha>`. The restore copies the backup beside the database and checks it before renaming it into place. If that fails, it starts nothing: `avalon-server` stays stopped with its data intact, and the last line names the backup, where the migrated copy is, and the command that finishes the restore. A failure after the stop but before the new build starts puts back the previous env file, units and link and starts the previous build. It keeps the 3 newest builds, about 7 GB each. `scripts/avalon-update.test.ts` runs these paths against a fake host.

A host backup, this one or the nightly one, holds everything, every person's own mail cards and the connection keys included, and is for the operator only.

## Agent work limits

Discretionary caps on agent work (daily unit budgets, per-day/per-hour/per-turn quotas and cooldowns) are off by default. Spend recording, access checks, person-tapped approvals, and failure handling (retry ceilings, delivery fallbacks, and automatic pauses after repeated failures) stay on either way. To turn discretionary limits back on for a host, set `AVALON_AGENT_WORK_LIMITS=true` in the server's environment (for example `~/.t3/service.env`) and restart `avalon-server`.

## Security checks in CI

`.github/workflows/avalon-security.yml` runs three non-required checks on GitHub's hosted runners (cancelling superseded PR runs while scanning every push to `main`). On a draft pull request only **Secret scan** runs; the other two start when it is marked ready. On every pull request and push to `main`, **Secret scan** runs a checksum-verified `gitleaks` binary (`ops/avalon/security/gitleaks.toml`) over the commits being added and fails if a credential matches, with matched values redacted from logs. On pull requests and pushes that change a lockfile, package manifest, or the allowlist — as well as on a weekly schedule and on manual dispatch — **Dependency vulnerabilities** runs `vp pm audit` at high and critical severity against `pnpm-lock.yaml` and `npm audit` against `ops/avalon/agent/package-lock.json`, writes the full list to the job summary, lists version-pinned non-exposed advisories from `ops/avalon/security/audit-assessed.json` under their own heading without failing, and fails only on unassessed findings that reach the production dependencies of `apps/server` (including its runtime workspace packages) or `ops/avalon/agent`. On pull requests, pushes to `main`, the weekly schedule, and manual dispatch, **CodeQL** runs GitHub's default security query suite over scoped JavaScript/TypeScript runtime paths (`apps/server/src`, `apps/web/src`, `apps/desktop/src`, `infra/relay/src`, `ops/avalon`, and `packages/`, excluding `.repos/`, build output, generated files, and tests) and `.github/` workflows, uploading alerts to the repository's Security tab without blocking merges on pre-existing findings.

When **Secret scan** fails, assume the credential is already exposed because this repository is public: revoke or rotate it at the provider first, before editing git history. Only after the old key is dead, remove it from the branch commits (or drop the commit and rewrite the unmerged PR branch) and re-run the check. If a test fixture with an invented key trips a rule, add a narrow, rule-scoped entry with a one-line reason to `ops/avalon/security/gitleaks.toml`.
