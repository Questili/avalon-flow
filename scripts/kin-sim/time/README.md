# Scenario time and stress data

A web recipe can specify a canonical UTC `at` (for example
`2030-11-02T06:57:00.000Z`), an IANA `timeZone`, and a BCP 47 `locale`.
Zone and locale configure the Chromium context before the app loads; they do not
change the user's saved language or the company's calendar. Set the latter with
`kin.triggers.setTimeZone` when a workflow uses the company's dates.

A recipe with `at` uses an owned verify-kin simulator, not a reused host or
seed snapshot. Its server (and narrowly scoped pairing/import CLIs) uses a
wall-time anchor in its private instance directory. Browser time is installed
through Playwright before navigation. Both clocks tick at normal speed; a
`{ do: "wait", target: "browser:fast-forward", ms: … }` step moves the host and
the browser to the same logical checkpoint and advances browser timers once.
Reload or await the specific widget/stream/RPC after the step: advancing the
clock does not by itself re-fetch a row read before the jump. Motion recording
requires the original browser timing APIs, so it refuses `at` and
`browser:fast-forward` rather than reporting virtual frame times. Server sleepers
are not accelerated and a long jump is not scheduler execution evidence.
`clock` still controls only simulator wire waits. Chromium's native cookie
expiry uses wall time; a past `at` far enough to expire the new pairing cookie
cannot be used for a signed-in capture through this path.

Run captures with the normal `kin-sim capture --surface web --only …`. The
single-instance proof helper takes one scenario per invocation:

```sh
node scripts/kin-sim.ts --instance htime prove-time data.task-midnight /path/to/proofs 1440 --with-negative
node scripts/kin-sim.ts --instance htime prove-time data.scheduled-dst /path/to/proofs 1440 --with-negative
node scripts/kin-sim.ts --instance htime prove-time data.chat-pagination /path/to/proofs 390 --with-negative
```

The helper owns and cleans up only its named capture instance. Use one invocation at a time.
A blank or timed-out view, missed history cursor, or a wrong-day host record
fails rather than filling in an empty screenshot.

## Hermes contract (native runner integration is separate)

Call `withPhoneClock(metroPort, targetId, time, async (advanceTo) => …)` from
the isolated phone runner after the selected Hermes target exists and before
opening the timed route. Use the exact target ID from Metro, not the first
React Native app found. The existing Metro inspector sends
`Runtime.evaluate` on the loopback target. The patch changes `Date.now()`,
callable `Date()` and no-argument `new Date()`; explicit dates, timers and
elapsed/monotonic clocks are untouched. `advanceTo(at)` sets a new absolute
instant and checks the debugger acknowledgement. The original Date is restored
even when the capture throws. A locale/zone mismatch is an error: configure
those at launch on the device; JS cannot make the native keyboard, layout
direction or status bar use a different system locale. Capture tools should
coordinate the server milestone first, then set the Hermes epoch and wait for
the app witness. A device-run status-bar override is a separate device step
and must also be reset. A JS acknowledgement is not device proof.

## Data

`synth` produces schema-valid replies; profile names are in
[`profiles.ts`](../synth/profiles.ts). Readable text gets the long-text and
Unicode profiles; constrained timestamps, IDs, URLs and emails remain valid.
Required nullable fields are not optional fields. Amounts are safe signed
minor-unit integers, not floating-point approximations. A particular schema
may constrain a field to nonnegative or require a value; fixture data respects
that schema rather than assuming every field accepts every value.

Use `recordDomain` or `chatDomain` when a view follows multiple reads.
Do not reuse cursor values across datasets, generate different IDs for get
and list, or call a large unpaged array a pagination test. A future enum
literal is deliberately **invalid wire**: use `unknownEnum` to build the
mutation separately from synthesis, and install it through the simulator's
explicit malformed mode where supported. A codec rejecting that fixture is
the expected result, not evidence of rendered UI.
