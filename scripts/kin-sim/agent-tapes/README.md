# Agent tapes

Agent tapes save what the isolated host actually sent over the chat RPC. Opening
a tape or running a scenario never calls a model. The simulator itself keeps its
no-model guard; only the separate, operator-invoked recorder can spend.

The checked-in `hosted/` tapes use Particle-1. The older `examples/` tapes are
labelled `offline-fixture`, not hosted output.

## Record

Recording is a paid operation. Use it only with approval for the signed-in
account and a single scratch directory for the entire recording batch.

```sh
export KIN_VERIFY_HEADLESS=1
sim() { node scripts/kin-sim.ts --instance agent-rec "$@"; }
out="$TMPDIR/agent-tapes"
sim agent-tapes benchmark "$out"                  # ten comparable prompts
sim agent-tapes collect "$out"                    # collect the 43 core prompts
sim agent-tapes spend "$out"                      # include failed reservations
sim up --seed lifecycle
sim agent-tapes record agent-rec "$out"           # this step spends nothing
sim agent-tapes verify-wire agent-rec "$out"       # two actual WebSocket replays per tape
sim down
```

The only allowed hosted model is `openrouter/particle-ai/particle-1`. The
recorder starts a private loopback OpenCode server and drives it with the
installed signed-in OpenCode CLI, using a new empty directory, denied native
tool permissions, no project config, no sharing, no warm-up or compaction, and
one allowed model step. The private sandbox configuration is not the user's
credentials or config; their normal authentication data stays in place.

A durable ledger reserves each generation before invoking the CLI. It limits a
batch to 200 generations with at most two attempts per prompt and role. The
first failure stops the batch; a fresh invocation reuses successes. Do not
change the scratch directory to reset a budget. Use `collect "$out" id,id` to
select specific prompts. The eight additional stress IDs appear in `list`;
collect and record them explicitly.

The benchmark records native text arrival time, the realized output token
count and the cost OpenCode reports. The token rate over the first-to-last text
window is null for a single text event; end-to-end tokens/s is separate. These
are observed CLI/server-stream timings, not provider-internal token latency.
Saved generations are keyed by prompt and role. A model never sees the
simulator DB, credentials, or products of proposed tool calls.

The model may propose a tool by writing a compact `@kin-tools` line. It does
not execute tools in OpenCode. The local ACP bridge then executes only
fixture-safe proposals via the real Avalon Flow MCP endpoint, letting product
permissions and tool validation decide the outcome. Wrong/unsafe calls remain
in metadata, malformed directives stay in the text, and no second paid
generation is used to smooth over errors. The bridge gives the final text
segment a short fixed hold so the product's writing state can be sampled;
provider timings are recorded separately. Particle-1 accepts text and image
input but returns text, not generated images. An allowed chart proposal can
still produce a real product chart.

## Replay and reference a tape

Use a clean branded instance for browser proofs so a recorded answer is not
already live in the base chat:

```sh
node scripts/kin-sim.ts --instance agent-view up --seed lifecycle
node scripts/kin-sim.ts agent-tapes web-batch agent-view "$out" "$TMPDIR/agent-art"
node scripts/kin-sim.ts --instance agent-view down
```

The batch takes 1× and 0.1× mid/final poses and inspects real chat events. For
selected poses it uses the capture runner's differential witness and records
Chromium reply-arrival motion packets, anchored to the incoming durable
message rather than a click. A mismatch remains a failure in the output
ledger. Photos require the default invented host label and OCR. The real chat
shows activity, then posts completed text, rather than publishing tokens.
Legacy fixtures can still be exercised with `offline-proof`.

An ordinary owner-web scenario can use the helper. It fills the existing
`SimScenario.tape` field relative to the declaring module, opens the captured
chat and sets rules for its readonly replay. Viewers, native routes, and
actions require their own proof; neither captured agent IDs nor card IDs
necessarily exist in a new fixture. Any true card mutation must be separately
seeded. Additional fault rules can shape tap states without reconfirming a card.

```ts
import { hostedScenario } from "../../agent-tapes/scenario.ts";

export default hostedScenario(import.meta.url, "launch-choice", {
  id: "chat-messages.choice-open",
  title: "Question card with choices left open",
  covers: ["web.kin-chat.card.choice.open"],
  witness: "button:Keep Friday",
});
```

Add a prompt in `prompts.ts` with invented fixture data and an observable
expectation. Preserve an unmet expectation as evidence; do not rewrite a model
miss into a scripted success.
