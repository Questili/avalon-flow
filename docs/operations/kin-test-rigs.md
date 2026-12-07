# Which test rig for which question

Avalon Flow has several rigs. Each answers one question the others cannot. Before adding another, find the row it would duplicate; if there is one, extend that rig instead.

| Question                                                                                | Rig                                                                                                                          | Guide                                                 |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Does this change work for each role, end to end, without paying for a model?            | Test instance (`scripts/kin-verify.ts`): a private, seeded Avalon Flow with a scripted agent                                 | `.agents/skills/verify-kin/SKILL.md`                  |
| What does every screen look like in every state, and is that picture proven?            | Simulator (`scripts/kin-sim.ts`): shapes the test instance's answers, captures web, phone and desktop, measures the pictures | [kin-sim.md](kin-sim.md)                              |
| Can someone who has never seen the app get a real job done, and where do they struggle? | First-time worker rig (inside the simulator)                                                                                 | [kin-sim.md](kin-sim.md)                              |
| Did this bug fix change the behaviour it claims to? (fails before, passes after)        | T3 scenarios (`vp run scenarios:prove`)                                                                                      | [15_testing.md](../internals/15_testing.md#scenarios) |
| Did the main screens change between two commits?                                        | Lookbook (`scripts/kin-lookbook.ts`)                                                                                         | [kin-lookbook.md](kin-lookbook.md)                    |
| Is the riskiest logic correct in every ordering?                                        | Flow models (TLA+)                                                                                                           | `.agents/skills/verify-kin-models/SKILL.md`           |
| Do real models behave with our instructions and tool descriptions?                      | Evals (`evals/`)                                                                                                             | `evals/README.md`                                     |
| What happened in a real conversation that went wrong?                                   | Replay, on a sealed copy that never leaves the machine                                                                       | [kin-replay.md](kin-replay.md)                        |
| Why did the live host reply, stay silent or block something?                            | Developer panel (a shipped feature, owner only)                                                                              | in the app: Settings                                  |

## Rules that keep the count down

- New rigs run on the test instance and write into the simulator's gallery. No second seeded world, no second gallery.
- Invented data only, everywhere except Replay and the Developer panel, which read real data and never export it.
- The Lookbook is the one known overlap: the simulator's capture is built on it and covers more. Fold it into the simulator when the simulator merges to `main`.
