# Inspect Avalon Flow states with kin-sim

The simulator is an isolated, seeded verify-kin host. The real app pairs and signs in normally. The simulator can change what the host sends: for example, make Tasks load slowly, close a socket after one item, or replay a chat from a tape.

From the repository root:

```sh
sim() { node scripts/kin-sim.ts --instance screen-review "$@"; }
sim up --seed lifecycle
sim panel
```

Open the panel at the printed loopback URL. Open the app on the separate web address. For seeded roles and browser steps, use `node scripts/kin-verify.ts --instance screen-review as <person> web …`.

| Command                                                                                                 | What it does                                                                    |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `up [--seed lifecycle]`                                                                                 | Start the named host and print its app and control addresses.                   |
| `down`                                                                                                  | Stop only that instance.                                                        |
| `panel`                                                                                                 | Print the control page URL.                                                     |
| `rules set <file.json>` / `rules clear`                                                                 | Replace or clear the ordered rules. The first match wins.                       |
| `tape record <new-path>` / `tape stop` / `tape load <path>`                                             | Record and load encoded RPC traffic. Choose a tape rule to replay it.           |
| `clock <scale>`                                                                                         | Change wire speed. 0 pauses; 0.1 makes gaps ten times longer.                   |
| `offline <ms>` / `online` / `drop`                                                                      | Refuse upgrades temporarily, bring them back, or close current sockets.         |
| `scenario list` / `scenario apply <id>`                                                                 | List authored scenarios or prepare one and print its route and steps.           |
| `preflight-web`                                                                                         | Check every authored web recipe for unsupported steps or missing witnesses.     |
| `coverage [run dir]`                                                                                    | Count executable author claims and four-pose proof by catalogue entry and role. |
| `capture --surface web [--only ids] [--out dir]` / `gallery <run dir> [--against <run dir>] [--sheets]` | Capture scenarios and build a gallery, or compare existing runs.                |

`state` and `methods` show the live rule state and actual method contracts. To generate the static fault checklist, run `node scripts/kin-sim/faults/generate.ts`; output goes into the ignored `.generated/kin-sim/faults/` directory. Add `--check` to check a previously generated copy.

## Add a scenario

Create `scripts/kin-sim/scenarios/<area>/<name>.ts` with a default export typed as `SimScenario`. Give it an ID, title, seeded role, route, and a settle condition. Name only the catalogue entries it actually shows in `covers`. Setup runs before fault rules; use `sim.rpc` and the scripted `sim.agentSay` to prepare invented data. To test a tape, record before opening the relevant page, then load that tape and specify the methods to replay.

## Capture the hosted web app

Use the Node version in `package.json` and Vite+. Install dependencies with `vp i`. Set
`KIN_VERIFY_CHROME` to the Linux or macOS Chromium executable if Playwright's browser is outside
its usual cache. Install Tesseract for the host-name OCR check. Put `TMPDIR` and the run directory
on a volume with room for the screenshots, measuring kits and temporary browser profiles.

From a clean source checkout, create a disposable checkout beside it. Apply the same web and
host branding scopes the live host uses. The capture runner uses the coding-free hosted variant
by default and checks the served variant and install manifest before accepting a pose.

```sh
git worktree add --detach ../kin-sim-branded HEAD
cd ../kin-sim-branded
vp i --frozen-lockfile
node scripts/kin-brand.ts --scope web --scope host --in-place
export KIN_FILES_ENABLED=true
export TMPDIR=/absolute/disposable/sim-tmp
mkdir -p "$TMPDIR"
OUT=/absolute/outside-checkout/web-run
node scripts/kin-sim.ts preflight-web
node scripts/kin-sim.ts capture --surface web --web-variant hosted --only-authored \
  --jobs 2 --min-free-gib 10 --snapshot-seed --audit-host --resume --no-gallery --out "$OUT"
node scripts/kin-sim.ts gallery "$OUT" --sheets
node scripts/kin-sim.ts coverage "$OUT"
```

Recreate the branded checkout from the new source commit when updating the runner. Use
`--web-variant full` from an unbranded checkout to capture the full development client in a
separate output directory. Files scenarios rely on the server-side `KIN_FILES_ENABLED` switch.
The Files-off recipe simulates a server that does not offer the Files RPC.

Use `--only <id,id>` and, for a pilot, `--web-poses dark-390`. Omit the pose filter to capture
both themes at 1440×900 and 390×844. On Linux check `/proc/pressure/memory` and `free -m` before
each batch. Start with two lanes and drop to one under memory pressure. The runner closes the
browser after every pose. Ctrl+C lets an in-flight pose and its host clean up. Rerun the same
command to finish a stopped run. A missing artifact is recaptured. Pass `--retry-rejected` after
fixing a witness that also appeared with the rules off.

To order a full sweep by catalogue state, add `--priority-evidence <earlier branded run dir>`.
The runner picks an owner recipe per state, preferring a recipe that passed the rule-off comparison
in that run. It then takes the two light widths for roles named in role-specific catalogue states
and finishes the remaining poses. The manifest records the tier of each attempt.

The manifest keeps the rule receipts, baseline verdict, role, variant and brand per pose. Coverage
credits four successful poses for the same scenario, role, build and recorded commit. For a
web recipe claiming multiple catalogue entries, set `webProof.sharedWitness` to explain how the
same visible witness proves those entries. Otherwise the recipe can yield pictures without
claiming four-pose coverage for each listed entry. The gallery
also shows individual poses, rule-off rejections and the headless PDF capture limit. The web focus
probe checks the first twelve Tab stops per pose for a visible focus indicator.

## Capture a phone

Use the [native capture runbook](../../scripts/kin-sim/phone/README.md) to install and pair the
development client using a bound Device-panel launcher and an isolated Metro. With the affected
Expo SDK 58 development client, run the documented `phone/metro-manifest.ts` adapter so Metro
serves JavaScript and the app paints. Start with a single device and one pose.

```sh
node scripts/kin-sim.ts capture --surface phone --only-authored --reuse-instance simphone \
  --poses light-normal --resume --out /absolute/outside-checkout/phone-run
```

Omit `--poses` to fill all four combinations of theme and text size. Run the documented
`capture phone disconnect` before shutting down the named simulator host. Web and phone
captures run as separate commands. Capture normally owns its disposable web hosts. A
`--reuse-instance` web run requires a compatible read-only scenario and the matching build
variant. The caller owns teardown for a reused host.

## Safety

Keep the control server on loopback. Use the served panel by default. To open a file, use `sim panel --file <new-path.html>`: it contains a local capability for this launch, so do not share it, and regenerate it after a restart. Use invented test data, no paid models, and never a live host or real userdata. The host advertises an invented label; set `T3CODE_ENVIRONMENT_LABEL` at launch to use a different invented label. Capture rejects hosts without a verified launch label. Native capture requires an authorized bound device launcher; `--surface web` does not drive a device. Stop the named instance when finished.
