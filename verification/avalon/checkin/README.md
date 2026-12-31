# Check-ins, facts told once, and lines left for them (`node scripts/avalon-model.ts checkin`)

The owner's loose morning check-in over two days: when it comes, what it tells, and what becomes of a line someone left for it. One unprompted post to a person in their quiet hours is checked beside it.

**Rules.**

- `OncePerDay`, `NeverBeforeWindow`, `InsideWindow`: a day's check-in comes at most once, never before its window, at a minute inside the window, or at once when Avalon Flow only noticed the slot after its window closed.
- `FiresWhenUp`, `NoBackdatedCatchUp`, `StaysMoved`: its slot runs if Avalon Flow is up at any time in the window. A slot that opened before the schedule was saved is never caught up. A moved check-in stays moved.
- `FactNeverAbsent`: an open fact the owner hasn't been told, or a line left for the check-in, is given to that day's check-in, also when an earlier check-in had it and never went.
- `WaitsUntilRead`: no check-in comes while the owner hasn't read the last one; its news waits.
- `InHandWaits`, `HandleKeepsTask`: a fact someone has in hand is told by no check-in until it is open again, and its task stays in view.
- `ToldOnce`, `OmissionsReleased`: a fact is told at most once until it changes. One the check-in's posts left out can be offered again, also when the turn was stopped or cut off.
- `HeldDeliveredOnce`, `HeldNeverLost`, `HeldComesWhenDue`: a line left for the check-in reaches the owner exactly once, told there or posted by itself a day later, and never waits on a check-in that can't go any more.
- `QuietIsSilent`: quiet hours, on each person's own clock, mute the alert only; the message posts at once.

**Harm guarded.** The morning check-in comes twice, early or not at all, repeats itself, or leaves something out for good; a line left for it is told and sent, or lost; a night message wakes someone.

**Bound.** Two days in five-minute ticks, one outage, one 15-minute clock change, one move, one fact, one post or left line. 641,186 states, 13 s; `--variants`: 21/21 caught in 14 s; `--bound wide` (three days, two clock changes): 7,045,727 states, 70 s. The chart is drawn on one day without clock changes.

**Model choices.**

- `Ended` marks a check-in that ran or whose place a later one took; its day is never queued again.
- `Over`: a check-in belongs to the day its minute falls on. One still waiting when that day ends goes nowhere, and nothing it was given stays set aside for it.
- A failed turn is a "silent" one: its event ends `failed` and frees all it was given. The failure is told in the owner's chat (`tellMissedCheckIns`).
- `stopped` is any ending that leaves the event done and unsettled: a Stop, a restart, or a failure after it posted. `Settle` is the sweep that follows (`settleStranded`).
- Taking a fact in hand, or its clearing, deletes its told rows, so it is news when it is open again.
- The clock never changes in the seconds between something falling due and Avalon Flow acting on it.

**Left out.**

- Several check-ins: the morning and weekly briefs folding into each other, catch-up sending only the latest, the evening's own day end, a next check-in ending the wait earlier than the day does, a teammate's own check-in, and another agent's check-in telling what a dead one held (`untold`, tested in `told.test.ts`).
- The wait on a conversation still going, a paused or busy agent, the budget, Run now, turning a check-in off, the owner's hours on a catch-up, and daylight saving.
- Which fact a post names, late bands and other reasons a fact counts as changed, the cap of 200, a fact taken in hand by the check-in's own turn, and three failed check-ins in a row keeping a fact back.
- A turn that used `avalon_send` and then failed before its answer: the next check-in may tell the same again, and the owner is told it stopped partway.
- Outside mail lines, declined nudges, urgent relays, and lines whose reader left or may no longer be reached.
- The two minutes a phone waits while its person is at a computer (`push/computerHold.ts`). The ring is decided again when they end, so quiet hours that began meanwhile still silence it (tested in `AvalonPushSender.test.ts`).

**Confirmed** on 2026-12-25 against `4e7143e3ba8` with the check-in fix of `fix/avalon-models-true-again`, by reading these files against every action. Of `AvalonPushSender.ts` only who is rung and how was read, and of `ScheduledTaskService.ts` only the due-task loop and restart recovery. Read again on 2026-12-31 for the removal of routines, company quiet hours and requests nothing sends: quiet hours were already each person's own here, and no check-in, fact or left line moves. Read again on 2026-12-31 for one reply rule for every turn: a check-in already spoke only through `avalon_send`, so what it tells, leaves and keeps back is the same. Read again on 2027-01-01 for `avalonSchedules.ts`, where a private schedule keeps its title and words in its own row, not the native one: when a check-in is set, moved, paused or due is written as before, so every rule still holds. Read again on 2027-01-01 for `AvalonPulse.ts`, where a person's own mailbox no longer gives a check-in any fact: which facts are open is an input here, so nothing in the model changes, and every rule still holds.

**Covers**

- `apps/server/src/scheduledTasks/Schedule.ts`
- `apps/server/src/scheduledTasks/ScheduledTaskService.ts`
- `apps/server/src/avalon/pulse/checkIn.ts`
- `apps/server/src/avalon/pulse/checkIns.ts`
- `apps/server/src/avalon/pulse/checkInSeeds.ts`
- `apps/server/src/avalon/pulse/checkInCatchUp.ts`
- `apps/server/src/avalon/persistence/migrations/K314_CheckInNativeEdit.ts`
- `apps/server/src/avalon/pulse/AvalonPulse.ts`
- `apps/server/src/avalon/triggers/scheduledTasks.ts`
- `apps/server/src/avalon/triggers/AvalonTriggerSink.ts`
- `apps/server/src/avalon/triggers/avalonSchedules.ts`
- `apps/server/src/avalon/lead/AvalonEventQueue.ts`
- `apps/server/src/avalon/pulse/told.ts`
- `apps/server/src/avalon/triggers/quietHold.ts`
- `apps/server/src/avalon/triggers/quietHours.ts`
- `apps/server/src/avalon/triggers/heldDelivery.ts`
- `apps/server/src/avalon/push/AvalonPushSender.ts`
- `apps/server/src/avalon/lead/LevelGate.ts`
- `apps/server/src/avalon/lead/Handoff.ts`
- `apps/server/src/avalon/pulse/nudge.ts`
- `apps/server/src/avalon/pulse/leftForCheckIn.ts`
- `apps/server/src/avalon/handler/kinds/checkIn.ts`
- `apps/server/src/avalon/handler/kinds/nativeTask.ts`
