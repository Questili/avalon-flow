# Simulator faults

Run these only on an isolated, invented-data `kin-sim` instance. These rules shape client inputs
and responses; they do not prove the real handler's writes, authorization, or revocation. Check the
real operation separately when the distinction matters.

## RPC rules

`node scripts/kin-sim.ts --instance NAME rules set FILE.json` atomically replaces the RPC rules.
The first match wins. `fail` and `replace` are checked against the JSON wire schema of **every**
matched method before installation. A stream replacement uses an array of encoded items, or a
single item; a unary replacement uses its whole encoded answer. To make a newer-host variant
the current client cannot decode, use `{"kind":"malformed","value":…}` instead of `replace`.

```json
[
  {
    "id": "work-stream-behind",
    "match": { "method": "kin.work.subscribe", "payloadContains": { "acceptRows": true } },
    "action": {
      "kind": "fail",
      "afterItems": 2,
      "itemMs": 110,
      "afterMs": 330,
      "error": {
        "_tag": "KinChatError",
        "reason": "unavailable",
        "message": "Too many changes waiting. Resume from the last received number."
      }
    },
    "times": 1
  }
]
```

- Positive `afterItems` forwards the live stream and caps its output at that many items. If it
  ends naturally first, the natural end wins. `itemMs` optionally separates items into individual
  wire chunks. After the cap, `afterMs` holds the failure, then the handler is interrupted. Without a
  positive item cap, `fail` does not invoke the handler and `afterMs` starts at the request.
- `{"kind":"bandwidth","bytesPerSecond":1024}` charges each encoded JSON RPC frame its byte
  budget, at the simulator clock scale. Release is per request and frame; this does not fragment
  TCP packets, charge WebSocket compression/headers, or emulate shared-link contention.
- `replace` and `synth` leave a subscription open for `/sim/inject` or client interrupt. Set
  `end: true` if a clean stream end is the state under test. This has no effect on unary results.
- A `synth` rule with `profile: "each-error"` cycles its method's error variants by rule hit, starting
  at zero. Add `errorIndex` to hold a particular index.
- `POST /sim/tape/play` with `{"action":"seek","t":1000}` rewinds the consumption ledger and makes
  recorded requests **at or after** 1,000 ms eligible on subsequent requests. Reconnect or re-issue
  to observe the new position; it does not rewrite in-flight replays. Tapes created without an
  explicit path go into a private directory in `TMPDIR`.

`node scripts/kin-sim.ts faults lint [scenario-id]` rejects unverified error copy, including a real
message borrowed from the wrong method or paired with a different reason. It also reports
wire-invalid authored values. It deliberately does not guess dynamic server messages: add exact
method evidence in `messages.ts` or use a real response. Schema-valid rows marked `.contract-only`
in `node scripts/kin-sim.ts faults matrix <method>` exercise the decoder; they do not assert that the live method produces that
reason or copy. The historical unsuffixed `KinChatError` row is the `unavailable` reason.

## HTTP rules and connection controls

Use `http-rules set FILE.json` or `PUT /sim/http-rules`; `http-rules clear` (or `PUT []`) resets
them. These are a separate first-match-wins ruleset. Match on a backend pathname, optionally a
method, not a hostname, signed query, or fragment. Backend routes include auth/session and
pairing, invite acceptance/app discovery, assets/attachments, Files and PDF, visual seal, OAuth,
and voice/speech. The web shell is unchanged; Vite still proxies its actual backend paths.

```json
[
  {
    "id": "invite-expired",
    "match": { "method": "POST", "path": "/api/kin/invites/accept" },
    "action": { "delayMs": 700, "status": 400 },
    "times": 1
  },
  {
    "id": "upload-cut",
    "match": { "method": "POST", "path": "/api/attachments/upload/*" },
    "action": { "truncateRequestAfterBytes": 64 },
    "times": 1
  },
  {
    "id": "download-deleted",
    "match": { "method": "GET", "path": "/api/assets/*/fixture-proof.pdf" },
    "action": { "status": 404, "body": "Not Found" }
  }
]
```

A status or body replaces the response without running its HTTP handler. A string body is UTF-8;
JSON values are serialized. `contentType` overrides the default. Delay-only rules forward the
untouched request after a wall-clock wait. `truncateResponseAfterBytes` writes a byte prefix of
the live or supplied response, then aborts the transfer without a clean end. Restrict request
truncation to an upload pathname: it observes a prefix then destroys the connection without
invoking storage. Receipts contain rule IDs and counts, not signed URLs.

- `offline <ms>` drops current sockets and refuses new socket and backend HTTP traffic with
  HTTP 503. This is a host outage, not the device's radio switching off.
- `stall <ms> [conn]` blackholes messages on the selected **existing** sockets and does not
  close them. A client heartbeat can time out and reconnect using a new, unstalled connection.
  `stall 0 [conn]` removes the stall. No missed frame is replayed by the simulator.
- `POST /sim/connection` with `{"action":"client-offline","offline":true}` (CLI:
  `client-offline true`) records desired device state in `state.clientNetwork` as
  `{offline, revision}`. The revision increases on every intent write. Do **not** infer
  that the device switched networks from this response. The runner reads the state, calls
  Playwright `browserContext.setOffline(offline)` or the phone's device network control, waits
  for the platform reachability observation, and restores online in cleanup. `online` clears the
  host faults and resets the recorded intent; it cannot undo a runner's device setting for it.
- HTTP control and RPC shaping are instance-wide. Do not share an instance across concurrent
  captures. Clear both rule sets and restore the real test client before reusing an instance.

## Proof commands

```sh
KIN_FILES_ENABLED=true KIN_VERIFY_HEADLESS=1 node scripts/kin-sim.ts --instance hfaults up
KIN_VERIFY_HEADLESS=1 node scripts/kin-sim.ts --instance hfaults prove-faults
node scripts/kin-sim.ts --instance hfaults down
node scripts/kin-sim/core/prove-packed-seam.ts
```

The browser command compares the same operation without the fault. The bundle command builds the
seam using the server's production pack configuration and executes it with a throwing global and
simulator flags; it is independent of the browser and does not launch another instance.
