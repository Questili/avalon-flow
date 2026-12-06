# Read a motion packet

Use an invented, disposable host. Run one browser or one bound phone session at
a time. A motion pose leaves animations enabled; it does not replace the
reduced-motion still pose.

```sh
node scripts/kin-sim.ts --instance hmotion up --seed lifecycle
node scripts/kin-sim.ts --instance hmotion motion-review \
  --only review.motion.open-chat,review.motion.open-task-form,review.motion.scroll-chat \
  --out "$TMPDIR/motion-proof"
node scripts/kin-sim.ts --instance hmotion down
```

Add `--width 1440` for the wide pose. For other role/theme/size combinations use
the regular capture command with the explicit IDs from `scenarios.ts`. Printing
`scenario list` also shows the motion flags. A motion mark does not advance static
catalogue coverage. Motion is inspected for the listed action, not inferred
from a reduced-motion screenshot.

## First response, transition and reading order

Start in an action's `narration.txt`, then read `timeline.json` and compare
`before.jpg`, `touch-down.jpg` (if sampled), `first-response.jpg` and
`settled.jpg`. `target-frames-*.png` shows the original-pixel crop;
`frame-diffs-*.png` lays out **every observed sample** through 500 ms at its own
timestamp. Red boxes bound each changed region; they don't identify what changed.
Past that window, inspect `before-late-change.jpg` and `late-change.jpg`.
`provenance.json` describes the build, role, witness and pose. A target-region
change is a candidate for feedback, not proof of a pressed state; check the crop.

Web timing begins with the trusted renderer event. The listener's measured
cost is reported and subtracted from the sample-end estimate; the observed
interval is bounded by the preceding and first changed screencast samples.
Wide intervals give no scalar latency. The explicit held picture is taken
before release, with its own timestamp window and measured screenshot cost,
and is excluded from onset timings. Use it to inspect states, not to judge
ordinary down-to-up duration. A visual gap is not a dropped frame. Chromium's
frame trace uses a separate clock bracket; `frame-trace.json` retains event
ranges, dropped-frame signals and long trace spans. This is not a physical
display-present trace or proof that every event belongs to the foreground UI.

`scroll.json` records web scroll offsets, velocities, pauses with resumed
movement and excursions beyond DOM bounds. A bound return is not proof of
physical overscroll. `a11y-walk.txt` is the observed tree order before the action
and after recording, not a VoiceOver transcript or a keyboard traversal.

## Phone

Follow [the native launch and pair instructions](../phone/README.md) from a
dedicated device session returned by `device_open`. Make sure the phone's
Reduce Motion setting is **off** using that bound launcher. With the isolated
`simphone` host already paired:

```sh
node scripts/kin-sim.ts --instance simphone capture --surface phone \
  --reuse-instance simphone --poses light-normal \
  --only chat-messages.phone-message-actions,review.motion.pull-refresh \
  --out "$TMPDIR/motion-phone"
```

For one chosen action after opening its starting screen via the bound launcher,
run `snapshot` through the same launcher and use its actual element reference:

```sh
node scripts/kin-sim/kit/phone/measure.ts motion \
  --out "$TMPDIR/motion-one" --do "press @e4" \
  --tail-ms 2000 --hide-touches --metro-port "$KIN_SIM_METRO_PORT"
```

The phone replay uses actual decoded video PTS. Host dispatch or a legacy
gesture-telemetry offset scopes a video segment, **not** calibrated touch
latency. `unknown, recorder gap` means the frames bracketing the touch or first
change were sampled too sparsely to establish onset. For a proven same-recording
clock alignment, `KIN_SIM_MOTION_CALIBRATION` can point at a JSON sidecar with
`refVideoMs` (PTS relative to decoded frame 0), `refDeviceUptimeMs` (same device
monotonic tick), measured `overheadMs`, and `errorMs`. Use a real recorder
clock pair from that take and the command's native `gestureStartUptimeMs`, or
supply native stamps as `--extra-events` and the sidecar as `--calibration` to
`motion.py` for offline analysis. A host clock, another recording or a tap aimed
at a moving pixel is not a clock pair. If a device or recorder doesn't export a
pair, leave the first latency unknown. A verified release stamp
(`upDeviceUptimeMs`) also enables locating an encoded down frame. Without it,
don't infer one from the first changed frame.

The action folder contains readable frame-diff pages and AX order (if a
snapshot was captured), as well as left and right estimated thumb zones per
exported pose. White boxes on the settled overlay are native snapshot targets,
not hit-test proof. Video-derived scroll translation is an estimate; native
overscroll, native presentation stalls, haptic and audio timing are not
claimed. Shut down and remove only your own fixture connection using the native
instructions. Audit every retained shot and all text before sharing.
