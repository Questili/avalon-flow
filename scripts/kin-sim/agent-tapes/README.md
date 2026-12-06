# Agent tapes

A recording saves what the host actually sent over the chat RPC, not a script that
asks a model to make the same answer again. Replays never call a model. This
directory changes neither the application nor the simulator's tape format.

**Current limitation:** Avalon Flow's agent model allowlist excludes the native
OpenCode driver. The external recorder uses the OpenCode Zen streaming endpoints,
with an explicit free model and public access only. The initial live probe was
refused before generation and asked for a subscription. No hosted generations or
benchmark measurements are included. The offline proof uses explicitly authored
inputs, not model output. Do not retry a payment refusal through a paid account
or another endpoint.

## Run the offline proof

From the checkout, use Node as selected by this repo's Vite+ setup:

```sh
node scripts/kin-sim/agent-tapes/cli.ts list
node scripts/kin-sim/agent-tapes/cli.ts offline-proof agent-proof ~/tmp/tapes ~/tmp/art
```

Use a new instance name and an empty tape directory. This starts and stops its
own isolated lifecycle simulator and headless Chromium. It records five authored
turns, compares the entire captured chat stream and the final accessibility tree
at 1× and 0.1×, and saves mid-turn and final pictures. On this checkout the live
chat shows **Writing a reply** while the agent sends text chunks; the chat stream
does not receive partial text. The mid-turn proof captures the real writing
state, not an injected draft. The checker starts both speeds with the same
browser storage and follows the latest message if a New messages button is shown.

## Record a hosted turn, once free access is available

```sh
node scripts/kin-sim/agent-tapes/cli.ts benchmark ~/tmp/agent-tapes
node scripts/kin-sim.ts --instance agent-rec up --seed lifecycle
node scripts/kin-sim/agent-tapes/cli.ts record agent-rec opencode/seaglass-alpha-free ~/tmp/agent-tapes one-line,launch-choice
KIN_VERIFY_HEADLESS=1 node scripts/kin-sim/agent-tapes/cli.ts verify agent-rec ~/tmp/agent-tapes/launch-choice.ndjson ~/tmp/art 390
node scripts/kin-sim.ts --instance agent-rec down
```

Stop the instance even if a command fails. The commands accept only
`opencode/seaglass-alpha-free`, `opencode/subq-savant-1.4-free`, and
`opencode/tinsel-alpha-free`. There is no automatic default or fallback. The
benchmark runs the same ten prompts, reports first visible text, elapsed time,
provider-reported output tokens, and tokens per second over the first-to-last
output window. A tool-only response has no time to first **text**; when no token
usage or nonzero output window is reported, throughput is null. Benchmark
outputs include calls and finish reason for manual grading. A rate-limited
model gets no more benchmark requests; billing, cost or subscription responses
stop the entire run. No credentials are needed or read.

A successful answer is cached by model, prompt and role under `generations/`.
Use the same output directory for benchmarking and recording to reuse shared
prompts without another model call. There is exactly one hosted request for a
single-agent prompt, or one per role in a two-agent prompt. Tools do **not**
trigger follow-up model requests. The replay bridge uses verify-kin's scripted
ACP agent to issue allowlisted MCP calls to the real isolated server and release
the recorded text chunks. An unsupported tool, unparseable argument, or
non-fixture mail draft is retained in the header as rejected and not executed.
A valid fixture call can still fail on the actual MCP endpoint. Send/confirm
prompts stage cards only. No model gets the fixture's database, the real host's
agent instructions, or the result of a tool call.

Inspect a tape's first line for the model, prompt, recording date, chat ID,
measured generation and rejected calls. The outcomes and concurrent-writers
fields distinguish requested shapes from what the host actually did. In
particular, requesting concurrent replies does not bypass the host's floor.
Review the invented-data contents before sharing any new tape.

## Add a prompt or reference a tape

Add a unique row to `prompts.ts` using fictional fixture data and an observable
expectation. The mode is `direct`, `group`, `interrupt` (stop at the first writing
state), or `overlap` (send the second mentioned turn once the first is writing).
An unmet expectation is useful evidence; don't replace it with a scripted
success. Append to the benchmark only if all three models will be compared on
the same set.

A scenario uses the regular `SimScenario.tape` field. Resolve the tape relative
to the **scenario module**, read the captured `agentTape.chatId` from the header,
and open that chat for the recorded role:

```ts
{
  // id, title and covers supplied by the scenario
  as: "owner",
  tape: "../../agent-tapes/examples/one-line.ndjson",
  rules: playbackRules(capturedChatId),
  open: { web: capturedChatId },
  settle: { text: "The proof is ready." },
}
```

Import `playbackRules` from this directory's `record.ts`. Only the captured
owner's chat-list, chat and member requests are taped. The read-mark write is
acknowledged without mutating live state. Other requests still use the isolated
fixture. Capture the conversation as the same person and use its captured chat
ID, not the ID of a newly seeded direct chat. Tapes are wire snapshots: a changed
contract or seeded environment may require a new recording. Browser reloads
start new subscriptions; reload the tape for each pass to reset the core match
cursor. The core clock, seek, and socket controls work without a model.
