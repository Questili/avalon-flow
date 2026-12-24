---
name: verify-avalon-models
description: Model-check Avalon's riskiest flows (the send card, a turn's reply, several people asking one agent at once, the loose check-in, changing who a person is, an agent's open question, GitHub events, a catalogue action on an ask) with TLA+ and draw them as statecharts the owner can read. Use when changing the code a model covers, when a model or property test fails, or when asked for a chart of one of these flows.
---

# Verify Avalon's models

Eleven small TLA+ models live in `verification/avalon/<name>/`. Each has a `README.md` with its rules, bound, what it leaves out, and the files it covers. A passing model shows that the design holds, not that the code follows it: product proof is a test or a `verify-avalon` scenario.

| Model           | Run it when you change                                                                                                                                                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send`          | `connections/ConnectionsService.ts` asks and sends, `connections/Sending.ts`, `work/cardAnswers.ts`, start-up resume in `layer.ts`                                                                                                                                                      |
| `reply`         | `reply/AvalonReplyBridge.ts`, `lead/WakeupRunner.ts` finish and cleanup, `lead/AvalonEventQueue.ts` claim, steer and requeue, `floor/AvalonFloor.ts`, relays and nudges                                                                                                                 |
| `turns`         | `lead/AvalonEventQueue.ts` `turnRoomSql`, claim, steer, `giveWay` and requeue, `lead/WakeupRunner.ts` recovery: several people asking one agent at once                                                                                                                                 |
| `checkin`       | `scheduledTasks/Schedule.ts` or `ScheduledTaskService.ts` timing, `pulse/checkIn*.ts`, `pulse/told.ts`, `pulse/leftForCheckIn.ts`, `handler/kinds/checkIn.ts`, `pulse/AvalonPulse.ts` holds, `triggers/avalonSchedules.ts`, `triggers/quietHold.ts`, `quietHours.ts`, `heldDelivery.ts` |
| `people`        | `people/AvalonPeople.ts`, `AvalonAccess.ts`, `personNamed.ts`, `pulse/senses/work.ts`, `work/teamView.ts`, `lead/Audience.ts`, `lead/ChatSharing.ts`                                                                                                                                    |
| `questions`     | `questions/openQuestions.ts`, `questions/rules.ts`, `widgets/choiceCard.ts` expiry, `work/cardAnswers.ts`, `avalon_ask` and `avalon_ask_close` in `lead/mcp/handlers.ts`, `triggers/deferralFlow.ts` sweep                                                                              |
| `github-events` | `github/GitHubWatch.ts` looks and `handle`, `github/githubTriggers.ts`, `github/agentMark.ts`, `github/ghSign.ts`                                                                                                                                                                       |
| `ask`           | `questions/AvalonAsks.ts`, `questions/openQuestions.ts`, `widgets/cardPlans.ts` and `widgets/cardActions.ts` catalogue actions, expiry and delivery                                                                                                                                     |

Paths are under `apps/server/src` and `apps/server/src/avalon`. `MODEL_COVERS` in `scripts/avalon-model.ts` lists the same files; `vp run check:changed` runs a model when one of them, its folder or the runner changes, and skips it with "skipped: Java not found" when no Java is installed.

## Run

```sh
node scripts/avalon-model.ts <name>              # every rule; exit 1 if one breaks
node scripts/avalon-model.ts <name> --variants   # each deliberately broken variant must be caught
node scripts/avalon-model.ts <name> --chart /path/outside/the/repo.md
```

The script downloads TLC 1.7.4 once into `~/.cache/avalon-model` (`AVALON_MODEL_CACHE` overrides it) and checks its SHA-256. It needs Java 11 or later, and falls back to `mise exec java@temurin-21`. Each model runs in under a minute; `money` is the slowest, about 45 s. A view may draw several charts (`charts`), each a lens on the same graph, when one would carry more than about 20 arrows. Never commit the jar or a chart.

## Read a counterexample

A broken rule prints numbered steps in the owner's words: the shortest path from a calm start to the break. Read it as a bug report. Find the action in the `.tla` file; its comment names the code it stands for. Then check that the code really allows that path. If it does, it is a product bug: fix it in the product, with a test that fails first. If the model allows something the code never does, the model is wrong: fix the model and say why in the commit.

Every rule holds today. Any broken rule is new: treat it as a regression.

## Keep a model true

When a covered file changes, first read the action that stands for it, then make the model do what the code now does. Run the model and `--variants`. Update the README's covered files, `MODEL_COVERS`, and the commit it was confirmed at. A new behaviour that can go wrong gets a rule and a broken variant that the rule catches.

Never weaken, narrow or drop a rule to make a run pass. A rule only changes when the owner changes what the product promises. Say so in the commit.

## Property tests

The pure rules beside the models are property-tested with Effect's `Arbitrary` through `it.prop` / `it.effect.prop` from `@effect/vitest`, in `*.property.test.ts` files next to each rule (`work/teamView`, `work/recordRows`, `work/nameMatch`, `pulse/checkIn`). Run them with `vp test run <file>` from `apps/server`. A falsified property prints a shrunk input and a `Replay` token: pass the token as `{ arbitrary: { replay } }` to reproduce it.
