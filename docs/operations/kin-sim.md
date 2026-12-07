# Inspect Avalon Flow states with kin-sim

The simulator is an isolated, seeded verify-kin host for first-time-worker runs and targeted audits. The real app pairs, signs in and reads from the host normally. Use the simulator to hold a loading state, return a declared failure, replay a chat, or build a world much larger than the seed. The full screen-state census lives on branch `mine/feat/kin-sim`; bring any archived scenario back with `git checkout mine/feat/kin-sim -- scripts/kin-sim/scenarios/<path>`.

From the repository root:

```sh
sim() { node scripts/kin-sim.ts --instance screen-review "$@"; }
sim up --seed lifecycle
sim panel
# When finished:
sim down
```

The default web build is Avalon Flow with the web and host brand scopes and `VITE_KIN_WEB_ONLY=1`. Set `KIN_SIM_BRAND_CACHE` to an absolute disposable cache directory on Linux. Startup uses that cache and verifies the compiled web assets before serving them. There is no fallback to stock T3 Code. Use `up --unbranded` only for a stock control. The panel uses the loopback control address; the app uses its separate web address. For an interactive seeded role, see [verify-kin](../../.agents/skills/verify-kin/SKILL.md).

## Shape a response

| Command                                                                     | What it does                                                                                                                                 |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `rules set <file.json>` / `rules clear`                                     | Replace or clear the ordered RPC rules. First match wins. Use `methods` to see error contracts, and `faults matrix <method>` for examples.   |
| `http-rules set <file.json>` / `http-rules clear`                           | Shape matching HTTP paths independently of RPCs.                                                                                             |
| `offline <ms>` / `online` / `drop [conn]` / `stall <ms> [conn]`             | Refuse new sockets, restore upgrades, close a socket, or leave it open without traffic.                                                      |
| `client-offline true\|false`                                                | Record device-network intent separately from a healthy or failed host. Intent alone is not a device-offline test.                            |
| `tape record <new-path>` / `tape stop` / `tape load <path>` / `tape unload` | Record and load encoded wire traffic. Enable a tape rule to replay it.                                                                       |
| `clock <scale>`                                                             | Change wire speed. Zero pauses; 0.1 makes gaps ten times longer. This is not the calendar clock.                                             |
| `scenario list` / `scenario apply <id>`                                     | List recipes, or prepare one and print its route and steps. This does not drive the client.                                                  |
| `faults lint [id]`                                                          | Flag fail and replace rules that lack server-copy or contract evidence. A valid wire shape alone does not prove the real handler returns it. |

For a Files-specific recipe, launch the isolated host with `KIN_FILES_ENABLED=true` when the scenario needs the Files surface. Leave it unset to inspect the default-off state.

Rules can delay, hang, pace, replace, synthesize or replay a response. Streams can fail after a number of items or be paced by bytes. Use an explicit malformed-response rule to probe decoder recovery; do not pass malformed data as an ordinary declared error. See the [fault checklist](../../scripts/kin-sim/faults/README.md) and `state` for hit counts.

## Capture and count proof

```sh
node scripts/kin-sim.ts capture --surface web --only <id,id> --jobs 1 --audit-host --out /absolute/new/run
node scripts/kin-sim.ts coverage /absolute/new/run
node scripts/kin-sim.ts gallery /absolute/new/run --against /absolute/previous/run --sheets
```

Web capture defaults to light and dark at 390 and 1440 CSS pixels. Use `--web-poses light-1440` for a quick check; it cannot prove a four-pose state. Owned hosts are disposable; `--snapshot-seed` can share baseline seed data between owned hosts but not for custom instants or zones. A clone starts its clock at the stopped seed’s capture instant, so new turns cannot be dated before seeded chat history. `--reuse-instance <name>` is for a clean, read-only web lane you own. It refuses missing or stock brand receipts unless you explicitly pair `up --unbranded` with `capture --unbranded`. The hosted build sets `VITE_KIN_WEB_ONLY=1`. The owned browser starts on the fixture calendar and advances at real speed so app deadlines still fire. `--unbranded` enables the full client for diagnosis. Give that run a separate output directory. Only hosted branded pictures can contribute proof. Stop a reused host yourself.

All branded web proofs require the intended witness in the viewport and any expected rule hits. The manifest records the proof kind and the control verdicts under `witnessControls`.

- **Differential:** A shaped recipe still needs the witness rejected on the base route and on the recipe replayed with shaping disabled. The base runs before setup, rules and steps. A Kin chat whose ID comes from setup uses the Chats inbox as the base (`baseScreen: "chats-inbox"`), not as a fallback for a failed route. If there is nothing to replay, the base also serves as rules-off. Mutating controls and captures use independently seeded hosts.
- **Interaction-only:** If the recipe does not use shaping, the runner opens the route after setup and checks the witness without doing the steps. It must reject the witness. Rules-off is recorded as `not-applicable` with a reason. A wait, check or scroll that merely locates the witness does not turn a route into an interaction. Setup that touches simulator controls and recipes with shaping hooks stay differential.
- **Ordinary state:** Author `webStateProof: { kind: "ordinary-state" }` for a state produced by the route or its live fixture data. The picture and kit are **shown**, not proven. To prove it, add `contrast: { route, ready }` for the same screen with other seeded data, or `contrast: { setup, ready }` to prepare contrasting live data on a separate fixture host. Setup can return a route or route values; it must not use simulator shaping. Use a positive `ready` anchor that identifies the contrasting screen or record, not the app shell. The same witness must be rejected there. If it still passes, the pose stays **shown** and the manifest flags the witness as non-specific. An inconclusive contrast is **unproven**.

A final passive scroll to the witness is part of sampling it, not a prerequisite for checking whether it exists. If a bounded locator or scroll wait expires, or the element detaches while sampling, the runner takes a fresh observation and records the reason on the control. If the fresh observation still cannot be evaluated, the pose stays unproven. The stock control uses the build receipt, not a second build.

To order a full web sweep, pass `--only-authored --snapshot-seed --audit-host --no-gallery --resume --priority-evidence <older-run>`. The queue takes four owner poses per catalogue state, then two light widths for authored role-specific views, then the remaining poses. Prior accepted recipes guide ordering. Proof uses captures from the named current run. On Linux, read `/proc/pressure/memory` and `free -m` before starting concurrent lanes. The disk guard defaults to 15 GiB free. Set a different floor with `--min-free-gib`, with a minimum of 10 GiB. The 390 px pose uses touch and a coarse pointer. Capture walks at most twelve Tab stops and compares focus-indicator pixels at up to six visible stops. It can miss later indicators and traps.

The kit walks Tab order last. A document that navigates while it is walked fails the capture as stale, with one exception: on a device-offline recipe, a reload that lands on the browser's own `chrome-error://chromewebdata/` is kept, because that page is then the state under test. Any other destination fails, offline or not, and a finding with no element still reaches `kit.json` under the label "Page".

`faults.chat-device-offline-nav-reload` records a product bug: offline, giving a sidebar or back link keyboard focus preloads its route chunk, and the failed preload makes the app reload onto the browser's no-internet page. Its picture is that page, not the app. Chrome Headless Shell draws it blank, so the recipe reports **unavailable** with the default browser (an unavailable pose is listed in the manifest but does not fail the run); set `KIN_VERIFY_CHROME` to a full Chrome or Chromium with `KIN_VERIFY_HEADLESS=1` and leave no browser running for that role. When the app is fixed the recipe must stop navigating, and its witness must become the chat that survived.

Each accepted or shown pose has `shot.png` and `kit.json`. The latter includes the measured design input and `designChecks`: single-screen findings, scale usage, outliers and control density. These are review candidates, not product verdicts. For cross-theme, skeleton, and text-scale comparisons, run `node scripts/kin-sim/kit/web/design-run.ts <run> --out <new-dir> --plan <json>`. A run at two widths is not a text-scale ladder. `--resume` resumes only compatible, measured web receipts; older captures don't acquire proof by being resumed.

The CLI and gallery report the same units: catalogue ID × permitted role, separated by product and surface.

- **Catalogued:** the ID is in the current inventory for that role and surface. The inventory is derived on demand into `node_modules/.cache/kin-sim/catalogue/` (content-hashed by source inputs); `node scripts/kin-sim/catalogue/generate.ts --stats` reports the inventory without writing.
- **Authored:** at least one declaration for that role and surface names the ID or an equivalent alias. Excluded and unknown IDs do not count. A phone declaration with only manual directions or an invalid native route does not count unless it has a native route override.
- **Executable:** at least one applicable recipe passes its runner's preflight, including both web width variants or the native route/witness plan. This does not promise a route, callback or witness will succeed at runtime.
- **Shown:** a measured branded web picture with a passing ordinary-state witness but no rejecting contrast. The catalogue counts an unambiguous state and role with at least one shown pose; if all four poses prove it in the same run, it counts only as proven. The gallery also labels individual shown pictures.
- **Proven:** in the named run only, the same scenario, role and build have all four accepted poses, screenshots and measured kits. Web also requires the appropriate control receipts above. Desktop requires its own differential, brand and host-name audit receipts. Branded iPhone requires an installed-app identity match, branded Metro provenance, a host-name audit and a native witness receipt for every pose; it does not run the web-style base comparison. One witness cannot credit multiple unrelated state IDs. Legacy, partial, stock, inconclusive and failed captures do not count. No named run means zero proven. Android does not count toward proof.

The gallery's picture browser and historical counts are separate from proof. Role declarations come from the current catalogue, not from this command testing server permissions. A fixture only proves the state that was rendered, not that production naturally returns the shaped response.

## First-time worker

Use the real app and an invented, isolated seed. The boss checks that each job's starting condition is true, then gives the worker the goal in plain language. Give the worker **only** the sandboxed `hands box` prompt and a read-only picture viewer scoped to the PNGs it returns. Do not give it terminal tools, the checkout, session-file access, the simulator controls, or the sibling `truth/` directory. `hands box` runs the restricted prompt inside an OS sandbox (`sandbox-exec` on macOS, `bwrap` on Linux) that blocks repo/truth/DB reads, writes, and arbitrary exec; real isolation of a model worker still depends on the worker harness restricting its own tools to `hands box` and worker PNGs.

From the repository root, the boss starts a named simulator and a new session under an existing disposable directory. The browser is always headless.

```sh
hands() { node scripts/kin-sim/newcomer/hands.ts "$@"; }
boss() { node scripts/kin-sim/newcomer/boss.ts "$@"; }
run=/absolute/disposable/new-session
node scripts/kin-sim.ts up --instance newcomer
hands start --instance newcomer --as owner --session "$run" --surface web --temperament hurried --glance
boss premise --session "$run" --id profile --check "The seeded owner is signed in and can open Settings." --ok
boss task-begin --session "$run" --id profile --attempt 1 --goal "Find where you can change your profile." --best 2
hands box --session "$run"
```

The starter defaults to the web surface, 1440 × 900 in light mode, and a host-only address (`--hide-path`). A boss can opt out with `--show-path`; leave it off for a first-time worker. The seeded roles are `owner`, `co-owner`, `lead` and `teammate`. Stop a session before upgrading the script.

| Inside the restricted prompt                                                    | What it does                                                                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `look`, `look-closer <x> <y>`                                                   | Returns a picture, or a counted full-resolution crop up to 480 × 320.                                  |
| `click <x> <y>`, `double-click <x> <y>`, `right-click <x> <y>`, `hover <x> <y>` | Uses viewport coordinates.                                                                             |
| `type "<text>"`, `key "<combo>"`                                                | Sends text or a key to the focused control.                                                            |
| `scroll <x> <y> <deltaY>`, `back`, `forward`, `wait <ms>`                       | Scrolls, moves through history, or deliberately waits up to 15 seconds.                                |
| `reload`, `open-app`                                                            | Reloads this address or returns to the first signed-in app address. Both count as restarts.            |
| `note add "<line>"`, `note drop <n>`, `note list`                               | Keeps up to 15 notes of up to 160 characters in `notes.md`. Pick a note to drop before adding another. |
| `say "<text>"`, `done "<why>"`, `give-up "<why>"`, `resumed`                    | Records a remark, a verdict, or that you have returned to your job after an interruption.              |

App actions require `--expect "<what I think will happen>"` and return an automatic look. `look-closer` counts against the action budget without needing an expectation. Use straight quotes for text containing spaces. There is no selector, page inspection, arbitrary URL input, tab switching, or download command. `help` and `exit` are prompt controls, not worker actions.

### Phone

Use a dedicated simulator or emulator with **Avalon Flow Dev**, no real saved hosts, and managed branded Metro from the [iPhone](../../scripts/kin-sim/phone/ios.md) or [Android](../../scripts/kin-sim/phone/android.md) setup. Install Tesseract for the local host-name check. In the Device panel, open the authorized device. Set `KIN_SIM_AGENT_DEVICE` to a JSON array with the returned absolute launcher followed by the exact `targetArgs`; the starter checks the pinned device and runs the bound launcher without repeating its flags.

```sh
hands start --surface phone --device "<device name>" --platform ios \
  --instance newcomer --as owner --session "$run" --temperament hurried --glance
hands box --session "$run"
```

On phone, `click` and `tap` are the same; use `long-press x y`, `swipe x1 y1 x2 y2`, and `scroll x y deltaY` for gestures. The returned `width` and `height` are **points** on iPhone and **dp** on Android, not hardware pixels. Web-only double-click, right-click, hover and forward are unavailable. `key Enter` (or `Return`) and `key Delete` work on the focused editor. The worker dismisses the keyboard using visible controls or gestures; the tool never dismisses it for them. `back` swipes from the left edge on iPhone (use the visible Close/Back control if that screen doesn't respond) and sends system Back on Android. `home-and-return` backgrounds and reopens the app; `open-app` and `reload` relaunch it. All three count as restarts.

The phone reports its fixture address, not a route for every screen. Mark recovery with `resumed`. Only the boss can run `boss open-notification --session "$run" "<native deep link>"` to open a route under this fixture's `kin-dev://kin/<environment>/<org>/` and record the interruption. It does not deliver a system push or expose the link to the worker.

A phone samples after the device command returns, then about 100 ms plus each capture round trip, with extra time when the recorder checks accessibility. The private journal records achieved `sampleIntervalsMs`; first-change time is an upper bound from host dispatch, not touch-to-pixel latency. Changes that finish before the first sample can be missed. The phone journal uses accessibility geometry (not a measured touch hit test) and flags a visible target below 44 logical units on either side. Accessibility output never goes to the worker. Phone pictures are checked for the Mac or Linux machine name before publication; browser-only console/HTTP diagnostics are unavailable on the phone.

### Temperament

- **Calm** (default) leaves every constraint off.
- **Hurried** announces an unchanged screen after 3 seconds on web and 8 seconds on phone. After that announcement, the worker can wait, repeat the same action, or do something else. The next accepted command records that choice.
- **Distracted** uses reduced pictures and retains only the newest three worker pictures.
- Override settings individually: `--glance` / `--no-glance`, `--announce-waits <ms>`, `--job-clock <seconds>`, `--job-actions <n>`, `--recent-screens <n>`. Zero turns a numeric constraint off. The limits start with each attempt. The prompt reports what remains and refuses all worker commands except `done` or `give-up` when either limit runs out. Explicit waits are not interrupted by the announcement timer.

A glance downsamples and softens the whole image to about one third of the viewport dimensions. `width` and `height` in the output are the input coordinate space; use their ratio to the reported `imageWidth` and `imageHeight` to map a point in a glance. A closer picture reports its `origin`; add it to the crop's pixel coordinates. Pruning never deletes the boss's pictures.

### Boss evidence

Pass `--session "$run"` to each command. Use `premise --id <id> --check "<text>" --ok|--bad` after checking the seed. Missing premises produce a warning at `task-begin`. Record hints with `hint --level 1|2|3 --text "<text>"` (screen, area, control). Close each attempt with `task-end --id <id> --result done|gave-up|wrong`; retry that ID with a new `--attempt` number. `mark-start --seq <n>` marks the first relevant counted action in an attempt, including after it ends. The job's cost of crossing counts actions after the previous job ended and strictly before that action; a missing mark is not a zero.

Simulate an interruption separately on the isolated instance, then use `boss interrupt --text "<what arrived>"`. The next worker command prints the interruption before its normal output. The boss command itself does not change the app. The summary measures from delivery until the worker returns to the address it left or says `resumed`.

- Worker-side `journal.jsonl` records settings on the first row, commands, expectations, picture paths, visible addresses, sequence, and wall time.
- Boss-only `truth/<session-name>.jsonl` joins by sequence and adds full addresses and pictures, pointer target and hit area, pixel differences, first-change and settling times, console/request errors, and simulator rule hits. A swallowed click landed on a control but did not change the address, control state, or more than 0.5% of pixels outside a 40 px pointer radius. The timing and change comparison omit the pointer marker and suppress outline and Tailwind focus rings; original pictures retain the focus decoration. Short flashes between samples can be missed, and background changes can count. Back after a level-2 or level-3 hint in the same attempt is a hinted back, not a reversal.

Optionally run `boss audit-worker --transcript <file> --session "$run"` on the worker's actual tool transcript. It reads Claude Code JSONL assistant `message.content` blocks of type `tool_use`, or flat rows with `name` and `input`. It accepts a normalized `hands` tool with `input.line` from the restricted prompt, a standalone `Bash` command of the form `hands … --session <absolute session dir>` without shell operators or expansion, and `Read` / `ViewImage` with `input.file_path` naming a worker PNG directly inside the session. It flags other calls rather than assuming an unknown wrapper is safe. It cannot reconstruct unlogged actions or detect a transcript that omitted calls; compare the checked count with the source harness.

After withdrawing worker access, stop the session and generate the summaries and sheets. For phone, disconnect only the seeded host using the capture runbook **before** stopping hands so sign-out can see the active fixture connection. Summary files in the session contain boss-only diagnostics. Sheets go into `truth/`, one per attempt unless split into numbered parts to stay under 6,000 px. The summary counts impatient repeats when the same pointer action returns to the same coordinates within 10 seconds in the same attempt. It reports what changed, not whether the outcome satisfied the expectation.

```sh
hands stop --session "$run"
boss summary --session "$run"
boss sheet --session "$run" --task profile
node scripts/kin-sim.ts down --instance newcomer
```

Restore the phone's appearance and text size using the same bound launcher, then close your Device panel session. The app can stay installed.

## Other capture lanes

- **Time and data:** a recipe can set a UTC instant, IANA time zone and locale. Run `prove-time … --with-negative` for an existing clock proof. The server/browser clock is distinct from wire speed; native time capture still refuses until the Hermes adapter is wired. See [time and stress data](../../scripts/kin-sim/time/README.md).
- **Roles:** `node scripts/kin-sim/roles/cli.ts coverage --details` lists derived and original recipe candidates. A role candidate is not a runtime permission proof. Review unavailable reasons and avoid inferring a lead or teammate view from an owner capture.
- **Desktop:** `capture --surface desktop --plan` lists recipes and unavailable states. Use the [hidden Linux runner](#capture-desktop-on-linux) to exercise Avalon Flow’s teammate shell.
- **Phone:** use a separately authorized bound device and its own [capture setup](../../scripts/kin-sim/phone/README.md). The four poses use light and dark with normal and largest text. `--poses light-normal,dark-largest` limits a diagnostic run to those poses. Use the Metro manifest adapter described in the phone setup when the Expo dev client needs it. Use the [branded iPhone development client](../../scripts/kin-sim/phone/ios.md) for proof. Metro identifies the JavaScript bundle, not the installed app. The development client is not the signed store binary.
- **Motion and brand:** use [motion review](../../scripts/kin-sim/review/README.md) for interaction packets and [brand sweep](../../scripts/kin-sim/brand/README.md) for targeted build checks. Neither adds four-pose proof to a catalogue entry.

## Capture desktop on Linux

Install Xvfb, xauth, xwininfo, ImageMagick, Tesseract, Python 3, libXtst, and the [Electron runtime libraries](00_development.md#linux-appimage-prerequisites). Put the build cache and disposable profiles under the same dedicated directory outside the checkout. Use its absolute path.

```sh
scratch=/absolute/disposable/desktop-data
mkdir -p "$scratch"
export KIN_SIM_BRAND_CACHE="$scratch/brand-cache"

node scripts/kin-sim.ts --instance desktop-review up
node scripts/kin-sim/brand/copy.ts desktop > "$scratch/desktop-build.json"
desktop_copy=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1])).root' "$scratch/desktop-build.json")
(cd "$desktop_copy/apps/desktop" && node scripts/build-preview-annotation-css.mjs && vp pack)

node scripts/kin-sim.ts --instance desktop-review capture --surface desktop \
  --execute-on-isolated-desktop --scratch "$scratch" --brand-copy "$desktop_copy" \
  --audit-host --out /absolute/new/desktop-run
node scripts/kin-sim.ts coverage /absolute/new/desktop-run
node scripts/kin-sim.ts --instance desktop-review down
```

The runner uses an authenticated private Xvfb display, software drawing and one disposable Electron process at a time. It records **unavailable** when the display tooling is missing. It never uses the active desktop. The shell and the simulator’s served web build must have matching brand inputs. Start a clean lifecycle simulator with the default test host label.

Each recipe runs in light and dark at 1440 × 900 and at the shell’s 420 × 520 minimum. The runner compares the witness with a fresh base profile before applying scenario setup and actions. It audits every retained image and uses the same measurement kit as web captures. `shot.png` shows the native window and any modal extending past its edges. `renderer.png` is the input to the web kit. Kit findings describe the renderer, so review menus, titlebar controls and system dialogs in the native shot. Use `--only <id,id>` and `--pose light-420` to diagnose a recipe.

## Add a scenario safely

Add a default `SimScenario` under `scripts/kin-sim/scenarios/<area>/` with an ID, seeded role, route and settle condition. Use the shared route and locator vocabulary; dedicated setup callbacks can seed invented data but shouldn't replace the witness. Prefer one precise state claim. Run the real client with and without the shaping or action before relying on the pictures.

Never use a real host, real userdata or a paid model. The panel file, if exported, contains a launch-local capability; do not share it. Use the invented default host label and `--audit-host` before keeping pictures. Write elsewhere than the checkout and live data folders. Stop only your named simulator.
