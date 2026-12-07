# Phone measuring kit

Use the bound launcher returned by T3 Code's `device_open`. Open the development client against the isolated verify instance's Metro and pair it to that instance before measuring. For `kin-verify`, the instance selector comes **before** the command: `node scripts/kin-verify.ts --instance kitphone up`. The kit never opens, pairs, or changes device settings on its own.

```sh
export KIN_SIM_AGENT_DEVICE=/absolute/path/to/the/bound/agent-device
export KIN_SIM_METRO_PORT=8081 # read the actual port in verify/metro.log
node scripts/kin-sim/kit/phone/measure.ts --out /tmp/phone-shot
node scripts/kin-sim/kit/phone/measure.ts motion --do "press @e12" --hide-touches --out /tmp/phone-motion
```

Take a fresh `snapshot -i` for the action ref. Use `--kind keyboard-open` or `--kind keyboard-close` to time the bottom region as well as the whole screen, and `--kind scroll` for vertical displacement measurements. `--target` selects a Metro target by its `/json/list` id if several are attached. Use a new output directory for each recording. The analyzer also accepts additional video-relative times:

```sh
python3 -B scripts/kin-sim/kit/phone/motion.py video.mp4 /tmp/phone-analysis --extra-events events.json
```

`events.json` is an array of objects such as `{"kind":"back","tMs":1240}`. Include `--telemetry video.gesture-telemetry.json` for other, timed taps. `--metadata recording.json` supplies viewport and keyboard region when reprocessing an existing recording. Without telemetry or an externally timed event, the CLI labels host-dispatch and runner-uptime alignment as estimates, not input latency.

Screen output is `shot.png`, `tree.json` (raw dev React/Fabric evidence), `ax.json`, `kit.json` and `annotated.png`. The shared `kit.json` uses viewport points and `[x, y, width, height]` boxes. The underlying `phone-measurement.json` uses `[left, top, right, bottom]` for its original Fabric geometry. Red outlines call out geometry or contrast to check, green outlines show modeled hit rectangles or AX boundaries, and orange marks the harder-to-reach top third.

A Fabric hit rectangle applies declared hit slop and parent clipping. It does not prove dispatch through UIKit gesture recognizers or overlapping siblings. AX-only controls expose their visible rectangle, not their native hit area. Native tab/header text may have no style data, and text wrapping, opacity compositing, contrast on heterogeneous backgrounds, and stacked fill findings are candidates for review, not pixel-accurate diagnoses. The raw tree retains mounted hosts even when native stacking excludes them from the visible census. Use captures with invented data only; the raw evidence can contain visible chat text.

The review in `kit.json` lists rows, type scale, feedback, and action groups along with the per-check severity counts. The type scale comes from `apps/mobile/src/lib/typography.ts`; off-scale checks use unscaled sizes. Native baselines and cap height are estimates. Press feedback is read from the rendered React component props and known source, not measured as input latency. A native-only AX target or a recording without component source reports unknown feedback, not no feedback. A ripple counts as press feedback only on Android. The kit does not invoke target handlers.

Reanalyse an existing invented-data capture without a device:

```sh
mkdir -p /tmp/phone-analysis
python3 -B scripts/kin-sim/kit/phone/targets.py /tmp/recorded/tree.json /tmp/recorded/ax.json /tmp/recorded/shot.png /tmp/phone-analysis
node --input-type=module -e 'import {readFileSync} from "node:fs"; import {phoneReviewKit} from "./scripts/kin-sim/kit/phone/measure.ts"; console.log(JSON.stringify(phoneReviewKit(JSON.parse(readFileSync(process.argv[1], "utf8"))), null, 2))' /tmp/phone-analysis/phone-measurement.json > /tmp/phone-analysis/kit.json
```

Motion output adds `video.mp4`, `recording.json`, `motion.json`, a timeline and per-action filmstrips. The analyzer uses encoded frame timestamps: use raw recording for clean frames, but check the measured rate rather than assuming the simulator delivered 60 fps. Repeated frames are not evidence of an app frame drop without a render trace. Scroll matching reports its sample coverage.

Run the CLI tests with `vp test run scripts/kin-sim/kit/phone/measure.test.ts`. Run the pure screen and motion tests with `python3 -B scripts/kin-sim/kit/phone/analysis_checks.py`. The analyzer needs system Python with Pillow and NumPy, and FFmpeg/ffprobe for recordings. No app or workspace dependencies change.

## Design runs and paired poses

Each complete measurement includes a `design` object. The offline run command accepts a
directory of nested web `kit.json` and/or phone `phone-measurement.json` files. It visits every
pose, reports frequencies by surface/theme/scale and screen, and keeps palette, radius, elevation,
type, icon size/weight, and spacing inventories distinct. A legacy kit is included as a partial
census, not as evidence that the newer checks found nothing. Use a new output directory:

```sh
node scripts/kin-sim/kit/web/design-run.ts /tmp/recorded-run --out /tmp/design-report --plan /tmp/pairs.json
```

The optional plan names verified poses relative to the run directory. Use the same screen,
data, role, viewport, scroll position, and app build for each comparison. It does not verify
scenario witnesses on your behalf.

```json
{
  "theme": [
    { "id": "inbox", "before": "inbox/phone-light-normal", "after": "inbox/phone-dark-normal" }
  ],
  "skeleton": [
    {
      "id": "inbox",
      "before": "loading/phone-light-normal",
      "after": "inbox/phone-light-normal",
      "regions": [{ "before": "loading-avatar-0", "after": "ready-avatar-0" }]
    }
  ],
  "ladders": [{ "id": "inbox", "surface": "phone", "poses": { "L": "inbox/phone-light-normal" } }]
}
```

Use the exact region keys from each capture, not the example keys above. Skeleton comparisons
require explicit region correspondence. Add `--overlays` to save the loading/ready pixel overlay
(red dashed loading outline, green ready outline) after a local-host OCR check. Keep evidence from
the same witnessed state; absence of a key is not proof that a view vanished. Only explicit
expected-key absence is reported as a review candidate, not as a fact.

For the iOS ladder, capture every on-device text category in the operating system's text settings:
`XS, S, M, L, XL, XXL, XXXL, AX1, AX2, AX3, AX4, AX5`. Measure the same witnessed screen after
each change, restore the device's original setting, and map each capture in the plan. Measured
`fontScale` must increase; a missing, repeated, or incomparable step does not complete the ladder.
This is a capture protocol, not an OS-setting driver. On web, capture seven root-text-size steps
from 100% to 200% with `node scripts/kin-sim/kit/web/design-ladder.ts tasks --instance design
--out /tmp/web-ladder --expect Tasks`. The web driver writes its own `ladder-plan.json`.
CSS text size is not browser page zoom.

Read `measured-fact` (inventory counts, boxes, numeric differences) separately from
`review-candidate` (meaning, quality, collisions, poor contrast or a bad layout). Fabric controls
are modeled and AX-only rectangles are not hit tests; native character lines are estimates for
simple plain text, not observed glyph layout. Native sheet-local boxes without a corroborated AX
offset are explicitly unavailable for absolute comparisons. No keyboard frame means avoidance was
not verified. Palette comparison uses the bundled default-theme reference; SF Symbol strokes,
arbitrary custom colour themes, and native elevation references are not claimed. Phone press and
long-press feedback is **inferred from source, not observed**.

## Reviewer output and calibration

Pass `--overlays` to save one numbered picture for each pose with a screenshot. The Markdown
`design-review.md` links the pictures, lists up to ten findings per pose in reading order, and
shows the scale census and where to find the outliers. The JSON keeps every candidate, including
comparisons and opt-in heuristics. Use `--all-checks` for a calibration pass; it does not remove
the ten-finding limit from the reviewer view. A check is shown by default on a surface only
after at least ten judged product flags and at least 70% useful. A blank reviewer list is not a
pass. No observed flags, unknown accuracy, and opt-in checks are distinct.

Web elevation compares painted shadow geometry in the stylesheet's scale, not the browser's
colour serialization or focus rings. Padding and actual layout gaps are distinct; a verified
control border can explain a padding seam. The focus walk inspects at most 32 Tab stops and
samples up to six of them for a visible indicator (up to twelve pictures); unsampled indicators
are unknown. This is not a keyboard accessibility certification.

The offline phone analysis compares with the checked-out typography and default theme sources.
It excludes structurally recognizable avatar initials from text-size and alignment judgments.
It only estimates contrast when the raster contains ink consistent with the decoded foreground
near the recorded frame; a lack of corroboration means unknown. Clipping at an ordinary scroll
viewport does not indicate a text-size layout break. Archived simulator poses do not prove
native hit dispatch, font layout, keyboard behavior, or a complete dynamic-type ladder.
