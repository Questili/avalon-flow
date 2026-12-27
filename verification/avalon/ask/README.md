# One ask and the catalogue tap (`node scripts/avalon-model.ts ask`)

One card a person answers (`AvalonAsks`), what its button runs, and what the agent that asked is told. It replaces the questions model, which stays frozen beside it.

**Rules.**

- `OneRecord`: one request makes one ask record and one card, however often the agent's call is retried (found by its request key whatever the ask's state); a newer ask from the same agent about the same record closes the older one in the same transaction only when both are addressed to the same recipient. _Harm:_ two cards for one question, or two live cards that each act on the same thing.
- `AtMostOneRun`: a catalogue entry runs at most once per ask, under every order of the person's two devices, another person's tap, expiry, withdrawal, replacement, a restart and the record changing. _Harm:_ a bill recorded or mail sent twice.
- `ExactlyOneOutcome`: every ending but a dismissal is written once for the asker, in the ending's own transaction (for a confirmed mail, the transaction in which its send settles), and the asker's turn takes it exactly once, also across a restart; no other agent is told instead. A card Avalon asks for itself tells no agent. _Harm:_ an agent that never learns the answer, learns it twice, or the wrong agent acting on it.
- `WhoMayAnswer`: a personal ask is answered only by its person, never removed, and a protected one only while that person decides it. An ask addressed to the owner level is answered by whoever is owner level, or, for the books, by a member holding that handover (never company mail), and the outcome records who. Both are read from the live role table at the tap; words and reactions decide nothing protected. Nobody who may not answer an ask reads its content, by id or through the asking chat's line. _Harm:_ a demoted or removed person, or a teammate in the group, moving money; a private question read by the group.
- `StaleRunsNothing`: `check` compares the sealed plan with the record now; if it changed since `prepare`, nothing runs. A tap on a card the host has since redrawn is refused. _Harm:_ a tap acting on what the card no longer shows.
- `NoAutoForMoneyOrMail`: running out of time runs nothing. _Harm:_ money or mail moved because nobody answered.
- `OldPhoneWords`: words wake the asker and settle nothing; the asker's `close` with an answer works only on a non-protected ask whose person wrote to it, and runs no entry. _Harm:_ a typed yes moving money.
- `ToldLaterOnce`: the card posts at once; only the ring waits for quiet hours, rings at most once, and its row survives a restart. _Harm:_ lost or doubled rings.
- `CorrectionOnce`: one bill is recorded at most once when a newer copy takes its place, when it is dropped by hand and when it arrives again by another road. _Harm:_ one bill counted twice.
- `DismissedStaysQuiet`: what a person dismissed, the same agent does not ask them again for seven days. _Harm:_ the card they closed coming straight back.
- `AlwaysEnds`, `OutcomeArrives`, `PromisedDefaultHonoured` (liveness, weak fairness on the clock, the host starting again, the sweep, a send settling and the outbox): every open ask ends, at the latest by expiry seven days after its due day; every ending that has an agent to tell reaches it; a default promised by the old questions is still taken. _Harm:_ asks open forever, answers that never come back.

**Bound.** Two asks, by Finance or by Avalon itself (the first to Meera, a co-owner, or to the owner level, from the team chat in quiet hours; the second to anyone, from their own chat), each plain, with a protected entry (a duplicate bill's Keep new, or a company mail's Confirm) or with an ordinary one (a Space change); or a legacy question with a promised default instead of the first. Two devices, three people, the clock to expiry, and one trouble: a restart, a role change (demoted, promoted, removed, or handed the books), a record edit, or the same bill arriving again. 630,372 states; all thirteen rules in 158 s. `--variants`: 37/37 caught in 68 s. `--bound wide` (two troubles, a second asker) was not run on this version.

**Model choices.**

- An ask is asked at day 0, due at day 1 and expires at day 2 (seven days scaled to one tick). Past its expiry it takes no answer, whether or not the sweep has been by.
- A refused tap (wrong person, wrong role, closed ask, old revision) is no step: it changes nothing.
- An answer can write two outbox rows, one to the chat that asked and one to the person's own chat, each deduped by its own key. The model counts them as one telling; see 1 below.
- `prepare` is the revision sealed on the card (`shown`); every entry's `run` moves the revision its own `check` reads, so a second run of one plan is always stale. Dropping only the open-ask check therefore breaks nothing; `rerun-same-revision` drops both.
- Removal ends a person's open personal asks through a hook that may run after the role write; the tap check refuses them before it does. A demotion ends nothing: the button refuses. An owner-level ask is never ended by one person leaving.
- Withdrawn and replaced endings are written like any other; whether they start a turn (`lead/passiveAsk.ts`) is a cost choice the model does not read.

**Left out.** The due-day reminder (one row with its own key); the about record closing, the asker retired, a connection removed (each one more `moot`, the shape of `MootGone`); blocks, layout and wording; the cap of open asks per person; a mail's own send record (the `send` model); a pass that ends every due ask of a company in one transaction, so one unreadable card would hold up the rest.

**Still open, for the owner.** The model is confirmed except where these say otherwise.

1. A plain question asked from a group and answered in the person's own chat starts a turn of the same agent in both chats (`AvalonAsks` `outbox`), and nothing says which should act. The model's one telling does not show this.
2. A turn that read outside text replaces only the asks it can see, its own chat's, so two cards about one record can be open at once. That is tested behaviour and narrower than `OneRecord`'s words; the model's asks do not read outside text.
3. `PromisedDefaultHonoured` and `TakeDefault` describe code that is gone: `settleDue` takes no default and no question makes such a promise now. The rule holds in the model and says nothing about the product. A host updated from a version that did make them would not take one. Drop the rule, or keep the promise: the owner's call.

**Covers**

- `apps/server/src/avalon/questions/AvalonAsks.ts` (the ask record and its life)
- `apps/server/src/avalon/questions/openQuestions.ts` (its settle path)
- `apps/server/src/avalon/questions/dismissed.ts` (a dismissal the asker reads later)
- `apps/server/src/avalon/questions/answerFromWords.ts` (words written to an ask)
- `apps/server/src/avalon/widgets/cardPlans.ts` (sealed plans)
- `apps/server/src/avalon/widgets/actionCatalogue.ts` (each entry's check)
- `apps/server/src/avalon/widgets/cardActions.ts` (the runs)
- `apps/server/src/avalon/work/cardAnswers.ts` (the tap's entry)
- `apps/server/src/avalon/lead/cardTapDeliveries.ts` (a tap that waits on the agent)
- `apps/server/src/avalon/connections/ConnectionsService.ts` (`sendAsk` and `interruptedSends`: a confirmed mail's settle and telling)

A duplicate bill's Keep new is `answerDuplicate` in `bills/bills.ts`: read, but not listed, since most of that file is not about asks.

Recipient scoping models the intended replacement rule; the server query at the commit below did not yet check the recipient.

Confirmed on 2026-12-25 against `4e7143e3ba8` with the send fix of `fix/avalon-models-true-again`, by reading every covered file against every action.
