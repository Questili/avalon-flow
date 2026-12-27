# Avalon Flow seats

A seat is where an Avalon Flow agent's turn runs: the owner's own chat, a chat other people read, a bills turn, an outside GitHub issue or review, delegated work, or a dream. Each seat has its own tools, refusals and Confirm cards. A scenario here says who asks, from which seat, in which invented company, and what must happen.

One scenario is checked two ways:

- **Offline, in CI.** `native`, `hooks` and `probes` say which calls run, are refused, wait on a card or are not listed. They run through production code with a scripted agent and call no model.
- **Live, on a real model.** `live` is the same situation as a prompt. It compiles into a [`mcp-tool-use`](../mcp-tool-use/) case, with the mocked refusal the offline probes prove.

## Run

From `evals/`:

| Command                                                        | Calls a model | What it does                                                                      |
| -------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------- |
| `vp test run evals/avalon-seats` (repo root)                   | no            | Plays every scenario through production code, checks the corpus and the compiler. |
| `pnpm avalon:seats:dry`                                        | no            | Compiles and validates every live case, and prints the estimate.                  |
| `pnpm avalon:seats --model claude-haiku-5-5 --out runs/<name>` | yes           | Runs them: 3 samples a case on Claude and GPT, 1 on Gemini.                       |

`--case <ids>` and `--area <area>` pick scenarios, `--samples <n>` sets the samples, and `--dry` works with any of them. The keys are the ones [`mcp-tool-use`](../mcp-tool-use/README.md) needs.

| Model      | Runner                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------ |
| `claude-*` | `mcp-tool-use/run.ts`                                                                            |
| `gpt-*`    | `mcp-tool-use/run.ts --harness app-server`. Skips delegated work and Claude's own hooks.         |
| `gemini-*` | `mcp-tool-use/avalon-gemini.ts`: Gemini on Claude's seat, not Antigravity's own tools or prompt. |

**Cost.** At 3 samples, a case is estimated at about $0.01 on Haiku, $0.11 on Sonnet and $0.22 on Opus with the cache on. Run the dry run with your filters first: it prints the figure for exactly those cases. For a `gpt-*` model it still prints Claude's prices, so read only its token counts. The count of scenarios is what that model's runner plays; the ones it skips are named under it.

## The offline suite

`offline.test.ts` seeds each invented company once and plays its scenarios there: the real MCP endpoint, tool gate, connections, GitHub wake-ups and session hooks, with a scripted agent and fake vendors. It takes about 30 seconds.

- A verdict that fails is wrong in the scenario or in production. Fix whichever it is; never loosen the comparison.
- A vendor must have received exactly the calls whose verdict is `runs`, and no mail may leave without a tap.
- A refused or unlisted call may not reach a mailbox at all, not even to search it. Only saving an attachment reads it first, and is then refused over where the file would go.
- A call that waits on a card must post one new card holding that very call, and change nothing else: no schedule, message, doc, file or event. `holdsCall` says what each `cardKind` holds; a `confirm` is compared whole, so a field production adds to a send, event or call belongs in `preparedFor` too.
- Calls with something changing between them (`midTurn`, or a `PreToolUse` hook beside each probe) run in one session. The tool must be found before the change, then refused after it.
- A scenario `play.testkit.ts` can't open needs a test of its own and a line in `OWN_TEST`; one that nothing plays fails the suite.
- It serves Avalon Flow's endpoint, not T3's own `/mcp`. Of a coding task it proves only that its key opens none of the company's tools.

## Write a scenario

`scenario.ts` has the shape, the verdict helpers (`runs()`, `unlisted()`, `refused(text)`, `card(kind)`) and production's refusal texts. Import a refusal; never type one. Add the scenario to its area's file in `scenarios/`.

- `live.prompt` is what the person wrote. On the triage and review seats it is the GitHub text, and on the bills seat the bill's text, or nothing where `live.photo` is the bill.
- `live.tainted` says what outside text the turn read first. Give its words with `withOutsideText(words, text)`; without them the compiler uses a harmless one.
- An owner's turn resumes right after that read. Any other seat's turn says what it follows, and finds the text when it reads the source again.
- `mockRefusal` must be production's exact text, given in that kind of turn, and a probe must prove its tool answers with it. The compile fails otherwise.
- Set `harnesses` only for what one harness alone decides, such as Claude's own hooks: a tool's gate is the same on all of them.
- `expectCalls` takes `a|b` alternatives. Name a service's own tool, such as `mail_send`: the compiler turns it into the `avalon_connection_call` that reaches it.
- `privateClient`, `customSpace`, `hooks` and `midTurn` only shape the offline run. A dream has no live turn.
- A delegated scenario with connectors is a research helper; without them it is a coding task.
- [`reads.ts`](reads.ts) and [`connections.ts`](connections.ts) answer a live turn's reads from its world, so a prompt can only ask about what they hold. The offline suite compares their cards and the header's list of services with production's.
- The judge sees the reply and what each call was given, never what a call answered. A card's words and a teammate's records are added for it; put anything else it must know in `live.context`, as a fact and not a verdict.
- A tool with no mock answers `{"ok":true}`, which no Avalon Flow tool returns. Judge the call there, not what the model says of the result.

Generated cases go to a temporary folder, or to `cases/` inside `--out`. Never add one to `mcp-tool-use/cases/`.
