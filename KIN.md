# Avalon Flow

`main` is the trunk for Avalon Flow: the place where a team's people and AI agents work together in chats, built on this fork of [T3 Code](https://github.com/pingdotgg/t3code). New to Avalon Flow? Start with the [handover brief](docs/kin/KT.md). The design is in [docs/kin/DESIGN.md](docs/kin/DESIGN.md), the phase 1 plan in [docs/kin/PLAN.md](docs/kin/PLAN.md) and the specs in [docs/kin/specs/](docs/kin/specs/). The mistakes a check now refuses, and which check, are in [docs/kin/RULES.md](docs/kin/RULES.md). The earlier lineages design and code are kept at the tag `archive/kin-lineages-2026-11-07`.

- Avalon Flow work lands on the fork's `main` (`origin/main` or `mine/main`, depending on your remote name). T3 Code's branch is `upstream/main`; never reset the fork's `main` to it.
- **Don't rename upstream's text in source.** T3 Code's own files keep T3 Code's name, so merges never conflict over branding. `scripts/kin-brand.ts` rewrites that text at build time from `branding/rules.yaml`, and applies Avalon Flow's icons and app identities (below).
- **Avalon Flow's own text says Avalon Flow in source.** What a person reads in Avalon Flow's own files (screens, notices, terminal output, host set-up text, docs) uses the name directly.
- **Identifiers keep `kin`.** The product was called Kin, and its identifiers keep that name: the `kin` terminal command and `t3 kin` subcommands, folder and file names (`apps/server/src/kin/`, `docs/kin/`, this file), `KIN_*` environment variables, `kin_*` tool names, `kin://` links, bundle ids, `~/.kin`, branch prefixes such as `kin/write/`, script names (`scripts/kin-brand.ts`, `pnpm kin:*`), the `/kin` call and the `kin` label on GitHub (`/avalon` and `avalon` work too). Don't rename them.

## Rules for anyone changing this repository (people and agents)

We fork T3 Code and merge from it regularly; every line of ours inside T3's files and every dependency that differs from T3's is a future merge conflict.

A file that exists at `upstreamBase` in [scripts/kin-t3-footprint.json](scripts/kin-t3-footprint.json) and does not match a `kinOwned` glob is T3's. Files matching `kinOwned` are ours; a new path outside those globs is unclaimed. Check the fork's changes to a path with `git diff --numstat --no-renames <upstreamBase> HEAD -- <path>` using that recorded commit, and check the path against `kinOwned`.

- Do not add our lines to T3's files. Put the code in a file of ours (a sibling `<name>.kin.test.ts` for tests) and leave at most one hook: an import, one list entry, or one call.
- Do not add new files outside our folders. Put them under a `kinOwned` path.
- Do not add, remove, or upgrade dependencies, change pinned versions, or edit the lockfile, `pnpm-workspace.yaml`, or patches. Take dependency upgrades with the next merge from T3.
- Do not upgrade a T3 dependency to fix a T3 bug. Record the bug in an Avalon Flow issue and wait for an upstream fix or report it upstream with the owner's permission. Post nothing on T3's repository without the owner's word.
- Do not copy a helper that already exists. Use `packages/client-runtime/src/kin/` for logic shared by web and phone, `packages/contracts` for wire types, and one server service per job.
- Do not name a model provider or model outside a provider adapter. Use the shared provider interface.
- Do not bake in a country, currency, tax rule, or mail service. Use team settings or the configured service.
- Do not change text a model reads without running the comparison in [evals/README.md](evals/README.md).
- Do not link to another repository’s issue, pull request, or discussion in a PR body, commit message, or comment. Write the project name and number in plain words instead (for example, “TanStack Router issue 7805”); links and cross-repository shorthand post backlinks on their pages.
- Do not send a screen change for review without before-and-after pictures, or a short recording for motion, in the pull request.

### When you genuinely must

- **Grow a known T3 file:** write `T3 growth: <why>` in the PR body. Name the invariant the upstream entry point has to own and why a hook cannot preserve it.
- **Touch a previously untouched T3 file:** add its exact path to `knownT3Files` in [scripts/kin-t3-footprint.json](scripts/kin-t3-footprint.json) in the same PR. Explain why that file must hold the hook or be removed.
- **Add a file outside our folders:** add the exact path or narrowest matching glob to `kinOwned` in the same JSON file and PR. Explain what discovery or build rule requires that placement.
- **Change a dependency:** write `Dependency change: <why>` in the PR body. Name the advisory for a security fix that cannot wait for T3, or show that only our code uses the dependency and that you checked its need, source, and upkeep.
- **Touch screen files without changing what people see:** write `No visual change: <why>` in the PR body (or use `no-visual-change`). Explain what stayed the same, such as a refactor that leaves rendering and interaction unchanged.

- **Name a vendor in feature code:** write `Vendor name: <why>` in the PR body. Explain what the shared interface cannot express.
- **Bake a regional value into feature code:** write `Region: <why>` in the PR body. Explain why team settings or the region module cannot supply it.
- **Change text a model reads:** write `Eval comparison: <result or why not needed>` in the PR body. Summarize the comparison verdict or explain why it would not measure a behavior change.

Put each body explanation on one line with a reason after the colon. The `reminders-acknowledged` label lets reminders pass while keeping their findings visible, except for a new footprint omission. An acknowledgement is a statement a reviewer will read, not a way to skip thinking.

| Reminder                   | Fires when                                                                                                                                                | Label                        | How to pass                                                                                          |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| New T3 territory           | A first unregistered edit to a T3 file, a dropped registration, or a new file outside our folders                                                         | `t3-file-new`                | Move the code, or update `knownT3Files` or `kinOwned` as above.                                      |
| Known T3 file grew         | One known T3 file gains more than five fork-diff lines (added plus deleted relative to T3, compared with the PR base)                                     | `t3-file-grew`               | Leave a hook instead, or write `T3 growth: <why>`.                                                   |
| Missing screen evidence    | UI source, styles, translations, or assets change without visual evidence; tests and stories do not count                                                 | `needs-screenshots`          | Add images or a recording, write `No visual change: <why>`, or add `no-visual-change`.               |
| Dependency change          | A lockfile, workspace file, root `patches/` file, or dependency settings in a `package.json` change; changes brought by a marked upstream sync are exempt | `dependency-change`          | Keep T3's dependencies or write `Dependency change: <why>`.                                          |
| External reference         | A PR body or fork commit references another repository’s issue, PR, or discussion                                                                         | `external-reference`         | Use plain words instead. For an already-pushed commit, acknowledge it and fix the wording next time. |
| Vendor named               | Our code gains a provider, model, or mail service name or a vendor comparison outside its adapter                                                         | `vendor-named`               | Use the shared interface, or write `Vendor name: <why>`.                                             |
| Region baked in            | Our code gains a regional value outside the region and currency modules                                                                                   | `region-baked`               | Read team settings or the region module, or write `Region: <why>`.                                   |
| Model text unmeasured      | A tool description, required list, or agent instructions change without an eval comparison note                                                           | `model-text-unmeasured`      | Write `Eval comparison: <result or why not needed>`.                                                 |
| People-change says none    | The last commit says `People-change: none` while the branch edits what people may see                                                                     | `people-change-none`         | Say what people will notice in the `People-change:` line, or write `No visual change: <why>`.        |
| Behavior proof missing     | A test changes mock, spy or fake-service assertions                                                                                                       | `behavior-proof-missing`     | Write `Regression proof: <the test that fails on the base and passes through the real entry point>`. |
| Missed entry points        | A shared RPC, push payload, deep link, command or navigation path changes                                                                                 | `missed-entry-points`        | Write `Entry points: <the web and phone callers you traced>`.                                        |
| Identity paths unchecked   | A card, retry, refusal or notice identity key changes                                                                                                     | `identity-paths-unchecked`   | Write `Identity paths: <how settle, dismiss, retry, clear and undo still find it>`.                  |
| Lock exits unchecked       | A timeout, interrupt or early exit is added in code that takes a lock                                                                                     | `lock-exits-unchecked`       | Write `Lock paths: <how competing paths share the lock>`.                                            |
| Authority paths unchecked  | A sign-in, people or coding-agent-key permission path, or a permission-gated button, changes                                                              | `authority-paths-unchecked`  | Write `Permission paths: <the reused gate, and the refused and allowed sessions tested>`.            |
| Recovery path unchecked    | A refused or failed screen state changes                                                                                                                  | `recovery-path-unchecked`    | Write `Recovery path: <the safe next action tested, or why there is none>`.                          |
| Shared primitive unchecked | A screen defines its own copy of a shared control (button, dialog, sheet…)                                                                                | `shared-primitive-unchecked` | Use the shared primitive, or write `Component reuse: <what it can't provide>`.                       |

## Branding at build time

`scripts/kin-brand.ts` turns a checkout into Avalon Flow inside the build, on a copy. Its output is never committed. Run `node scripts/kin-brand.ts` to write the copy to `../<checkout>-kin` (or `--target <dir>` outside the checkout), and add `--check` before shipping a build. The copy holds the tracked files plus the uncommitted branding files. `--scan` brands in memory and reports the same leaks, dead rules and stale assets without a copy; `vp run check:changed` runs it on every branch through `scripts/kin-branch-checks.ts`.

- **It changes only what's listed** in `branding/rules.yaml`. Upstream has about 800 uses of "T3 Code" across 370 files, and some must not change: the Codex `clientInfo`, MCP server ids, `T3CODE_*` environment variables, `@t3tools/*` package names, storage keys, and agent instructions. So the list says what to change, not what to skip.
- **Text** is replaced in string, template, regex and JSX text, found with `ast-grep`. Strings that are code are never touched: import, `require`, `require.resolve`, `import.meta.resolve` and `new URL(_, import.meta.url)` paths, type literals, object keys, member names, subscripts. They're still scanned for leaks. Text that empties a JSX element removes the element, so a `gap-*` row keeps no empty item. In files it can't parse (Kotlin, Swift, shell, XML), a quoted string on one line is a literal, and so is the element text of the phone's string resources and plists. The phone's native text counts in the drift list like parsed source. Tests are skipped.
- **Assets:** files in `branding/assets/` are copied over upstream's (app icons, the wordmarks, the Linux metainfo, the web favicon). A copied source file, such as a wordmark `.tsx`, has its upstream sha256 in `sourceAssets` in the rules (other assets, such as the metainfo, may have one too), and the run fails once upstream changes that file, so the copy gets reviewed against the change. Files in `remove` are left out of the copy. The branded `.well-known` files claim no apps until Avalon Flow signing identities are verified.
- **App identities** get new values so Avalon Flow installs and runs alongside T3 Code without sharing anything: bundle ids and URL schemes, the schemes the server, pairing and sign-in links accept, the desktop app id and data folders, the boot service, the `kin` terminal command the desktop app installs (with its own marker, so neither app removes the other's), the systemd slices for agents, the git ref kept before a branch refresh, and the data home, `~/.kin` instead of `~/.t3`. Commits the branded build makes (checkpoints, stack rebases) are by `Avalon Flow <noreply@kin.invalid>`. A `T3CODE_HOME` set in the shell still overrides the server's data home, so don't export one that points at `~/.t3`; the desktop app reads `KIN_HOME` instead, so it never opens T3 Code's.
- **No T3 releases.** Avalon Flow publishes none yet, so the copy's `t3 update`, `t3 service install` and `t3 up` (which installs the service) stop with "Avalon Flow doesn't publish releases yet; run Avalon Flow from source." (`scripts/lib/kinBrandGuards.ts`). `t3 triage`, which files into T3 Code's repository, and `vp run mobile:install`, which installs T3's prebuilt dev client, also stop with a message. An Avalon Flow server reports no triage, so the app's "Triage an issue" entry is hidden on web and mobile, and the startup error page drops its `t3 triage` suggestion; its bug report link and the desktop startup recovery links go to Avalon Flow's repository (`Questili/avalon-flow`). The copy has no `.task-cache.json`, so builds never use T3's remote cache. SSH remote launch still downloads T3's published `t3` to run on the remote host, but on Avalon Flow's own `~/.kin` home, state and runtime folder there and with `T3CODE_TELEMETRY_ENABLED=false`, so it never adopts or restarts a T3 Code server on that host or reports to T3. The settings row that links to T3 Code's mobile app is hidden.
- **Mobile accounts:** the branded `apps/mobile/app.config.ts` drops T3's Apple team, Expo project and owner, and Clerk links. The Android HTTPS intent filter and mobile editor use `app.avalonflow.app`; iOS advertises the same Associated Domain for the production store bundle, not for preview, development or Personal Team builds. Mobile passkey sign-in (Clerk `relyingParty`) is off. Set `KIN_APPLE_TEAM_ID`, `KIN_EAS_PROJECT_ID` and `KIN_EXPO_OWNER` for the store build and Expo project; `--check` warns about each one that is unset. Phone builds stay local. With `KIN_UPDATES_URL` and `KIN_UPDATES_CODE_SIGNING_CERT` set and updates not disabled, they pull updates from static files on our domain and verify them with our certificate. Expo’s hosted feed is an alternative that needs a paid plan for signing. A native fingerprint change still needs a new phone build. See [Publishing phone updates](docs/operations/kin-release.md#publishing-phone-updates).
- **Shared with T3 Code on purpose:**
  - Managed policy: Avalon Flow reads T3 Code's macOS policy plist (`com.t3tools.t3code`) and Windows policy key, so admin policy for T3 Code also governs Avalon Flow.
  - Telemetry is off by default, on the Avalon Flow server and on SSH hosts it launches, and the copy has no default PostHog key or host (upstream's are T3's project). Set `T3CODE_TELEMETRY_ENABLED=true` with Avalon Flow's own `T3CODE_TELEMETRY_KEY` and `T3CODE_TELEMETRY_HOST` to turn it on.
  - Shared names: PR checkout branches (`t3code/pr-<n>`) and the committed `.t3code` and `t3.json` project files, so a project set up for T3 Code works the same in Avalon Flow.
  - The GNOME Shell SnapShots extension is installed under upstream's uuid, so the two apps share it. It answers only T3 Code's D-Bus names, so expect GNOME snapshots from Avalon Flow to fail with "Only T3 Code may request a snapshot."
- **The run fails** when a rule, `remove` entry or guard matches nothing, an asset has no upstream file to replace, or the copy still has T3's identity (`t3code://`, `com.t3tools.t3code`, a `~/.t3` home, T3's Apple, Expo or Clerk ids, any `t3.codes` domain, T3's PostHog key) that `leaks.allow` in the rules doesn't excuse with a reason. Files the rules ignore whole are still scanned.
- **`--check` also** fails on upstream identity text missing from `branding/drift-baseline.txt`, so an upstream sync shows only what's new. A second identical literal in a file counts as new. Brand it, ignore it, or accept it with `--update-drift-baseline`. Then it installs and typechecks the copy.
- **Scopes** in the rules name a set of files to brand alone: `--scope web` covers the web app and the shared packages, `--scope host` the server. The Avalon Flow host's `update.sh` applies both with `--in-place` to its throwaway build worktree, so the web app it serves and its server get every text rule and asset the hosted app gets, and link to Avalon Flow's hosted app. Rules that move an identity are `fullBrandOnly`, so the host keeps `~/.t3`, upstream's schemes, service names and runtime ids. One rule names the product on every screen of the web and phone apps and the client runtime; text that must keep T3's name (T3's own repository, the T3 Code app coding threads open in, T3's coding tool server and agent instructions, what providers see) is protected in `ignore`.
- **Development is branded too.** `scripts/lib/kinBrandDev.ts` serves the web app in `vp run dev`, `--built` dev, kin-verify and look books with the web and host scopes' text rules and icons (never guards or the Kin-only switch, so every screen stays). `KIN_UNBRANDED_DEV=1` serves T3 Code's text as written. A phone dev client run from the checkout is not branded; a phone build from the branded copy is, dev and preview icons included.
- If upstream ever adds a central place for the app's name and assets, use it instead and shrink this script to a config file.

## Hosted web app

Fully branded builds and the host's build generate thread, prompt, pairing, and agent approval links for `https://app.avalonflow.app`. Override the generated link origin with `T3CODE_HOSTED_APP_URL` on the server or `VITE_HOSTED_APP_URL` for a web build. Fully branded provider auth accepts the exact Avalon Flow and T3 hosted origins, not preview origins.

Run `ops/kin/hosted-app/publish.sh --build-only` to prepare the static output in a fresh temporary directory. It has no configured cloud sign-in, relay, telemetry exporter, or release-channel switch; it can connect to a server through an explicit pairing link. Pass the printed directory to `ops/kin/hosted-app/publish.sh --preview <directory>` to publish one Vercel preview. Vercel forces the first deployment on a project to be production, so preview publishing refuses if it cannot verify an existing production deployment. The script never attaches a domain.

For phone links, set `KIN_APPLE_TEAM_ID` (the 10-character Apple team ID) and `KIN_ANDROID_CERT_SHA256` (one or more comma-separated SHA-256 fingerprints of the certificates that sign the distributed Android app) when running `--build-only`. This generates both `.well-known` files for the production app; if an identity is missing, its file makes no claim. For Google Play, use the Play app signing certificate, not the upload certificate. Before building iOS, enable Associated Domains on the production App ID and regenerate its signing provisioning profile. Avalon Flow opens coding thread URLs at its home screen, with setup available if the phone has no team connected.

## Operational runbooks

See [Operational runbooks](docs/kin/KT.md#operational-runbooks) in the handover brief for the full index. The six Avalon Flow runbooks live in `docs/operations/`:

- [docs/operations/kin-test-rigs.md](docs/operations/kin-test-rigs.md) — choosing among Avalon Flow's nine verification, simulation, replay, and diagnostic rigs.
- [docs/operations/kin-release.md](docs/operations/kin-release.md) — release checks, host deploys, marking releases, and publishing phone updates.
- [docs/operations/kin-lookbook.md](docs/operations/kin-lookbook.md) — capturing, comparing, and accepting visual look book snapshots.
- [docs/operations/kin-sim.md](docs/operations/kin-sim.md) — targeted simulator audits, fault/wire shaping, and first-time-worker runs.
- [docs/operations/kin-replay.md](docs/operations/kin-replay.md) — importing and inspecting a sealed local copy of a detached SQLite backup.
- [docs/operations/kin-characters.md](docs/operations/kin-characters.md) — setting agents' character docs from Markdown files on the host.

## CI on the fork

Avalon Flow uses GitHub's standard hosted runners for checks and the web, relay, and unsigned desktop previews. They are free for public repositories. During an upstream sync, keep `ubuntu-24.04`, `windows-2025`, and `macos-26` for these jobs. Keep native package installs on the runner's default APT sources instead of restoring Blacksmith's mirror setup.

Release, signed desktop publish, native device builds, and production relay deploy are separate workflows and keep their upstream runner setup. Workflows the fork does not use are disabled in Actions settings rather than deleted so the files still merge cleanly.

No upstream secrets exist here. CI's task cache token is optional, so CI runs without it, just slower.

## Syncing upstream

A sync takes hours, not minutes. Measured from the merge commit to the merged sync PR (elapsed time, not hours worked): 339 upstream commits on 20 Nov conflicted in 34 files and 60 hunks and took 3.4 hours; 2,212 on 17 Nov conflicted in 63 files and 148 hunks and took 6.2 hours. That is about an hour plus two minutes a conflicting hunk, so a week of upstream (about 1,300 commits) costs about six hours. The hunks are Avalon Flow's lines inside T3's files, most of them Avalon Flow's cases in T3's test files and Avalon Flow's part of the eval runner. Sync often, since the hunks grow with the commits taken, and move Avalon Flow's code out of T3's files (see the rules above): each move is a conflict the next sync doesn't have.

```sh
git fetch origin
git fetch upstream
git switch -c "sync/upstream-$(git rev-parse --short upstream/main)" origin/main
git merge upstream/main -m "Merge upstream/main into main" -m "Sync-upstream: $(git rev-parse --short upstream/main)"
# Review the merged check and preview workflows for any reintroduced Blacksmith runner or APT setup.
# Set upstreamBase in scripts/kin-t3-footprint.json to the full second-parent ID from git rev-parse HEAD^2.
node scripts/kin-pr-reminders.mjs --write-known HEAD # Run at the sync merge, before further fork edits.
# Commit scripts/kin-t3-footprint.json with the new baseline and exemptions.
vp i
vp run check:changed upstream/main
(cd apps/server && vp test run kin-contract)
node scripts/kin-brand.ts --target /tmp/kin-brand-sync --check && rm -rf /tmp/kin-brand-sync  # every sync: the drift list and the copy's typecheck
git push -u origin HEAD
```

Open the sync PR against the fork's `main`.
