# Read a motion packet

Use an invented, disposable host and one headless browser at a time. Motion
leaves animations on; it does not replace the reduced-motion still pose.

```sh
export KIN_VERIFY_HEADLESS=1
export T3CODE_ENVIRONMENT_LABEL="Ambermill Studio test host"
node scripts/kin-sim.ts --instance w5motion up --seed lifecycle
node scripts/kin-sim.ts --instance w5motion motion-review \
  --only all --width 390 --out "$TMPDIR/motion-390"
node scripts/kin-sim.ts --instance w5motion down
```

Repeat with a fresh lifecycle seed and `--width 1440`; the send and mark-done
interactions make real writes to the fixture. Use comma-separated mark IDs in
place of `all` for a smaller run. `ledger.json` distinguishes successful packets
from attempts and the command exits nonzero if any mark failed. The review
refuses a missing, stock, or non-Kin-only web build receipt. Both web poses use
the owner and light theme. Motion marks do not advance static catalogue coverage.

## First response, press feedback, and easing

Start with the mark's **index.html**. It shows the named interaction, ordered
sampled frames, separate press crops, movement plot (if available), visible
onset and settle windows, and links to raw measurements and provenance.

- **Quick input:** A trusted browser release anchors tap onset. The press
  screenshot is taken in a different context, after replaying the same prefix,
  and never delays that release. `timeline.json` gives the raw interval and
  the interval after subtracting synchronous listener work. Both come from
  the preceding and first changed compositor samples. A gap over 50 ms is
  too coarse for a latency estimate; unrelated paint can also change pixels.
- **Held input:** `press.json` records a trusted down on the named control
  and the screenshot bracket before any release or cancel. Compare the
  same-area before, held, and after-cancel crops. No change above the threshold
  means no _visible change in that crop during this probe_, not no feedback
  of any kind. Escape, vibration, and long-press actions aren't covered by
  this short probe.
- **Curve:** Renderer animation frames sample new finite Web Animations
  targets' geometry, opacity and transform. A curve needs five moving
  intervals and no moving interval over 34 ms. It is not a physical display
  trace. Missing/too-coarse does not mean instant or smooth. See
  `transition-curve.json` for all candidate tracks and `frame-trace.json` for
  Chromium's separate presentation-related trace events and clock alignment.
- **Scroll:** 390 px sends a touch drag and requires observed movement after
  release; 1440 px sends paced wheel impulses and makes no momentum claim.
  Both require at least 15 moving renderer samples. `scroll.json` records
  offsets, bounds, velocities and release. DOM offsets do not measure OS
  rubber-banding or a device's physical feel.

`frame-diffs-1.png` draws changed regions on selected frames; it doesn't
identify the cause. Inspect `before-late-change.jpg` and `late-change.jpg`
when present. The AX snapshot is tree order, not actual Tab traversal or
VoiceOver speech. The browser witness proves the recipe's declared result
and expected rule hits, not a differential witness for every state.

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
