# A turn's reply (`node scripts/avalon-model.ts reply`)

What becomes of a message to an agent: the turn that answers it, the reply, the failure lines, Stop, Try again, joins and restarts. A second, independent part checks what earlier text a turn's request may still contain ([Provider sessions](#provider-sessions)).

**Rules.**

- `NeverTwo`, `EveryMessageAnswered`: each message ends in one reply, however many bubbles, or one plain failure line, or a chart or file whose agent was asked for its line, or the person's own Stop. Never two, never silence. _Harm:_ a person waits for an answer that never comes, or gets two.
- `OnlySendsSpeak`, `AllOrNone`, `OneRing`: the agent's answer is what it sends with `avalon_send`, whoever started the turn: one group in one transaction, and it rings once. Words written outside a tool never post as the answer. They show only when a person still waits after the agent was asked to send them, under a line that says they were never sent. _Harm:_ notes, half answers and private drafts reach a chat.
- `StopPostsNothing`: after a person's Stop nothing that run wrote for their message posts. A Stop that reaches a run already completed is taken back and says nothing.
- `NoteOnlyForBrokenPromise`: after a reply, a later failure adds at most one line, and only to name what the reply promised and the turn left undone.
- `SkippedWordsPrivate`: what a turn wrote before it closed with `avalon_skip` stays in its journal, also when a question arrives that it never heard.
- `AskedBeforeSilence`, `NudgeOnce`: a turn that ends owing words, or with words it never sent, is asked for them once, never twice. `avalon_skip` ends a turn quietly only where no answer is owed.
- `PageOwedPosts`: a scheduled post sent back for its page still goes.
- `MovedOnce`, `NeverToOldAudience`: after a join, nothing written for the old audience posts, and a message moves to a fresh turn at most once.
- `DoneOnce`: a turn cut off after it changed something elsewhere (a connected service, a saved record, a worker started) is never run again; it ends and the chat hears it stopped partway. _Harm:_ the same change made twice.
- `NeverReasoning`, `NeverDiagnostic`, `RelayLands`, `LineClears`: private reasoning and provider errors never post as the reply, a relay or nudge always lands, and "Working…" always clears.
- `SessionOnlyToEntitled`: see Provider sessions.

**Bound.** Two messages from one person to one agent. Message 2 may be one that needs no answer (`Quiet`), or a trigger's event (`Triggers`). Two start attempts (four in the product), one restart or one Try again, one Stop a turn, one send, one page owed, one nudge, one join (a second once a message has moved), one access change. 7,297,942 states at the default bound. `--variants`: 53/53 caught. `--bound wide` also allows any second join, a restart and a Try again both, and three attempts; not measured here.

**Model choices.**

- `Steer` takes the message. `Hear` means the transcript confirms it. An action, answer or skip can come between them. A message still unheard at normal completion runs alone without spending a try. After an action, a turn cut off without a final read of the transcript gives nothing back. The `finish-unheard` variant closes it after earlier work instead.
- A question heard only after the turn's one send, or after a nudge the agent left unanswered, goes back to the queue for a turn of its own (`late`). The `late-dropped` variant closes it as answered.
- A batch that fails with nothing shown spends no try; each of its messages then runs alone and takes no steer (`alone`).
- `worked` is any visible work, `actedAlready` only some of it, so a turn cut off after work may go either way: back to the queue, or ended with a line.
- A final failure line is stored with the end of its messages. A line that says "trying again" is not final and is not counted.
- An interim update (`avalon_send` at `update`), a relay and a nudge are visible work and never the answer.
- Try again is the person's own act: it takes the line with it and runs that one message alone once more.
- A join that keeps the history floor leaves asks waiting and hands the stopped turn's to a fresh one: the shape of `MadeMember`.

**Left out.**

- Whether an earlier answer also addressed a follow-up the agent heard. The model tracks what each message is owed separately. In the app, a reply to the first question can still leave a second, confirmed one unanswered.
- A message kept back while the provider is down or signed out (`holdUntil`): it waits as long as the outage does, with one line saying so. Everything here assumes a provider that comes back.
- "{Agent} didn't reply." is posted before the turn's events end. A shutdown between the two puts the message back, and a fresh turn may answer under that line. Read, not reproduced.
- The hourly limit on what an agent says unasked, when a company switches work limits on: it refuses the relay or nudge to the agent, which is told so.
- The org's pause switch (events go back, or end if the turn had acted), background work giving way to a person (`giveWay`, see `turns`), trigger lanes that owe a person words, several agents in one group, a second access change, how many bubbles a group has, timing, wording.

**Covers**

- `apps/server/src/avalon/reply/AvalonReplyBridge.ts` (`send`, `update`, `skip`, `complete`, `failed`)
- `apps/server/src/avalon/reply/replyLane.ts` (whose turn it is, and whether it owes an answer)
- `apps/server/src/avalon/reply/turnVoice.ts` (the one follow-up a turn gets, and the line for words never sent)
- `apps/server/src/avalon/reply/classify.ts` (what a turn wrote and never sent)
- `apps/server/src/avalon/reply/promises.ts` (a card the reply named)
- `apps/server/src/avalon/lead/WakeupRunner.ts` (`wait`, `finishWakeup`, `cleanup`, `recoverOrg`)
- `apps/server/src/avalon/lead/AvalonEventQueue.ts` (claim, steer, finish, release, requeue, Try again)
- `apps/server/src/avalon/lead/AvalonStop.ts` (a person's Stop, and one that came too late)
- `apps/server/src/avalon/lead/typedRetry.ts` ("try again" in words)
- `apps/server/src/avalon/lead/LevelGate.ts` (`postReply`)
- `apps/server/src/avalon/lead/ChatSharing.ts` (joins)
- `apps/server/src/avalon/lead/Audience.ts` (`abortChatTurns`)
- `apps/server/src/avalon/lead/sessionCarry.ts` (whether a session goes on)
- `apps/server/src/avalon/lead/sessionAudience.ts` (who a session was for)
- `apps/server/src/avalon/lead/Handoff.ts` (relays)
- `apps/server/src/avalon/floor/AvalonFloor.ts` (`admitToPerson`)
- `apps/server/src/avalon/chat/AvalonGroups.ts` (`shareWith`)
- `apps/server/src/avalon/people/AvalonPeople.ts` (`setAccess`)
- `apps/server/src/avalon/pulse/nudge.ts` (nudges)

Confirmed on 2026-12-25 against `4e7143e3ba8` with the fixes of `fix/avalon-models-true-again`, by reading these files against every action. Read again at `19305ec7fdb`: a name typed by hand counting as a mention, and a doc's cards refreshing when it is made private, move no reply, line, Stop or delivery step. Read again on 2026-12-25 for a quiet morning's one line, which goes without a page when the runner and the bridge both find nothing to tell: `PageOwed` is a choice beside `LeadSends`, so that send is a path the model already takes. Read again on 2026-12-26 for a scheduled takeaway that repeats its page: it goes back once and then posts, the same `PageOwed` step for a second reason. Updated against `124aa4f1aad`: a silent skip drops held text even in groups, is refused after Stop and survives recovery. The agent can still hear and answer a later question. Read again on 2026-12-31 for a send or question held back once for words the turn hadn't read: nothing posts and no message changes hands, so it is no step here; sent again it is `LeadSends`, and a turn that then says nothing gets the nudge that unsent text gets. Read again on 2026-12-31 for the removal of routines, company quiet hours and requests nothing sends: a pause still stops the same turns, and no reply, line or Stop step changes. Read again on 2026-12-31 for saved promises in the week's figures: `settleDelivery` reads them before its transaction and only the figures' words grow, so the stopped check, the one group and the one ring stay as they are. Rewritten on 2026-12-31 for one rule for every turn (`feat/reply-by-tool`): only `avalon_send` speaks, so the held text, notes, repeats and the two voices are gone from the model as from the code.

## Provider sessions

A provider session remembers earlier prompts, tool results and the agent's own words. A fresh start has none of it; a carry sends the new request with the earlier text still there. Each piece of text has a kind, the chat it came from and the audience entitled to it.

**Rule.** `SessionOnlyToEntitled` checks, at each request, the transcript it continues: it must come from the same chat, have been built for the same readers, view, roles, visibility, seat and tools, and not have been aborted. Outside text stays in the session of the chat whose turn read it. A turn that carries another chat's text, or a hand-off's answer, starts fresh and never replaces an owner chat's clean session.

**Settings.** `PerChat = TRUE` is the product's per-chat carry; `FALSE` the older owner-only one. `OutsideEndsCarry = FALSE` is the product; `TRUE` is the host's old rule (`avalonSessionOutsideEndsCarry`), which the variants `carry-after-outside` and `compact-marked` turn on.

**Bound.** One agent, three requests across the owner's chat, two rooms with the same readers, a co-owner's chat, a private group, the Team room and a confined chat. One join, one demotion, one widening. The two parts of the model share no state: what was delivered does not decide what a session may hold.

**Where the code decides.** `lead/sessionCarry.ts` (`carryFacts`, `decideCarry`), `lead/sessionAudience.ts` (`sessionAudience`, `ownerSessionAudience`, `ownerSessionWake`, `singleChatWake`), and `lead/WakeupRunner.ts`, which checks the audience again right before it sends. An outside turn may run on a copy of the chat's own session (`owner-fork`); the copy is admitted by the same decision, and what it says never returns to the original, so it is a carry here.

**Not modelled.** More reasons to start fresh (model, instructions, a changed standing briefing, size, a missed change, a foreign run, `endsCarry`); provider ids, clocks and token counts; whether a fresh prompt or a provider's own compaction is built correctly. Outside text being marked as such is assumed.
