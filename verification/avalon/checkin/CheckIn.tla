---------------------------- MODULE CheckIn ----------------------------
(* The owner's loose morning check-in over two days, one pulse fact about a member's task, and
   one unprompted post to the owner or to a member during their quiet hours (the first four ticks
   of their day, the member's clock half a day ahead of the owner's): quiet hours silence the
   alert only and the message posts at once. Or the post is a line someone left with the agent for
   the owner's next check-in instead of sending it (a relay with checkIn). A check-in's turn may be
   cut off before its ledger is settled, and one still waiting when its day ends never goes.
   Time is in five-minute ticks, twelve to a day; the slot's window opens at tick 5 (the slot time
   minus five minutes) and closes at tick 10 (plus twenty). Each action names the code it stands
   for (apps/server/src/scheduledTasks for T3's scheduler, apps/server/src/avalon otherwise). *)
EXTENDS Integers

CONSTANTS Broken, Days, MaxJumps

Day == 12
Grace == 2         \* Schedule.ts MISSED_FIXED_TIME_GRACE_MS: ten minutes
Width == 5         \* checkIn.ts looseOffsetMs: 0..25 minutes into the window
SeedSlot == 5      \* the seeded check-in's window start (avalonSchedules.ts windowStart)
MovedSlot == 7     \* where the owner moves it
CatchUpGrace == 36 \* checkInCatchUp.ts CATCH_UP_MS: three hours, so the rest of the model's day
Horizon == Days * Day
QuietTicks == 4    \* quietHold.ts: 22:00 to 07:00, the first ticks of each modelled day
Shift == 6         \* the member's clock runs half a day ahead of the owner's

VARIABLES
  clock,     \* the host's wall clock, in ticks
  up,        \* Avalon is running
  slot,      \* the check-in's window start in the day (avalon_schedules + native timeOfDay)
  firstDay,  \* first day whose slot is not earlier than this schedule's save
  moved,     \* the owner moved it (avalon_schedules.source_event no longer the seed's)
  nextRun,   \* scheduled_tasks.next_run_at
  queued,    \* per day: the waiting check-in's notBefore + 1, 0 before it is queued, else Ended
  queuedAt,  \* per day: when it was queued, while it waits
  dueAt,     \* per day: when the slot's window opened (next_run_at when it ran), while it waits
  offered,   \* per day: the waiting check-in was given the fact (avalon_pulse_told by its event)
  woke,      \* per day: times the agent woke for that day's check-in
  ran,       \* per day: the slot's run reached the check-in (queued or not)
  upInWindow,\* per day: Avalon was up at some tick of that day's window
  fact,      \* the pulse fact: "open", "held" (someone has it in hand) or "gone"
  ledger,    \* avalon_pulse_told says a check-in that ran told the fact
  tells,     \* times it really was told since it last came up
  cut,       \* a turn that ended unsettled: <<it posted, the fact is to be given back>>, else <<>>
  unread,    \* the last check-in posted is behind the owner's read mark
  taskShown, \* the member, who holds the task, still sees it
  posted,    \* the unprompted post was made
  to,        \* whom it was for: "owner" or "member" ("" before it is made)
  held,      \* avalon_held_posts: it waits, stored, until they are free
  deliverAt, \* when it posts by itself (0 once it is no longer held)
  delivered, \* times it reached the chat
  rangInQuiet, \* an alert rang inside their quiet hours
  left,      \* the post was left for the owner's next check-in (leftForCheckIn.ts)
  taken,     \* d + 1 when day d's check-in took it to tell (avalon_pulse_told left:<hold>), else 0
  bad,       \* what a step did that no rule allows, by name
  jumps, outages

timing == <<slot, firstDay>>
days == <<queued, queuedAt, dueAt, offered>>
news == <<fact, ledger, tells>>
quiet == <<posted, to, held, deliverAt, delivered, rangInQuiet>>
leftVars == <<left, taken>>
limits == <<jumps, outages>>
vars == <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
          taskShown, quiet, leftVars, bad, limits>>

DayOf(c) == c \div Day
Opens(d) == d * Day + slot
Closes(d) == d * Day + slot + Width
DayRange == 0 .. Days - 1
\* Schedule.ts nextScheduledRunAt: the next slot strictly after `from`.
NextAfter(s, from) == IF from % Day < s THEN DayOf(from) * Day + s ELSE (DayOf(from) + 1) * Day + s

Ended == Horizon + 99
Init ==
  /\ clock = 0 /\ up = TRUE /\ slot = SeedSlot /\ moved = FALSE
  /\ nextRun = SeedSlot /\ firstDay = 0
  /\ queued = [d \in DayRange |-> 0] /\ queuedAt = [d \in DayRange |-> 0]
  /\ dueAt = [d \in DayRange |-> 0] /\ offered = [d \in DayRange |-> FALSE]
  /\ woke = [d \in DayRange |-> 0] /\ ran = [d \in DayRange |-> FALSE]
  /\ upInWindow = [d \in DayRange |-> FALSE]
  /\ fact = "open" /\ ledger = FALSE /\ tells = 0
  /\ cut = <<>> /\ unread = FALSE /\ taskShown = TRUE
  /\ posted = FALSE /\ to = "" /\ held = FALSE /\ deliverAt = 0 /\ delivered = 0
  /\ rangInQuiet = FALSE /\ left = FALSE /\ taken = 0
  /\ bad = {} /\ jumps = 0 /\ outages = 0

\* At fixed daily opens the save tick only matters through its first eligible day.
FirstDay(s) == IF clock % Day <= s THEN DayOf(clock) ELSE DayOf(clock) + 1
InWindow(c) == DayOf(c) \in DayRange /\ DayOf(c) >= firstDay
               /\ c >= Opens(DayOf(c)) /\ c <= Closes(DayOf(c))
Seen(c) == [d \in DayRange |-> upInWindow[d] \/ (up /\ InWindow(c) /\ DayOf(c) = d)]

\* Quiet hours on each person's own clock: alerts are muted, messages post immediately.
Local(p, c) == IF p = "member" THEN (c + Shift) % Day ELSE c % Day
QuietFor(p, c) == Local(p, c) < QuietTicks
(* quietHold.ts personHoldNow + quietHours.ts isQuiet: "company-clock" reads the owner's clock. *)
CodeLocal(p, c) == IF Broken = "company-clock" THEN c % Day ELSE Local(p, c)
CodeQuiet(p, c) == CodeLocal(p, c) < QuietTicks

\* A post no longer held: whom it was for, when they are free and whether it was left are read
\* only while it is held, so they are cleared with it.
Released == held' = FALSE /\ to' = "" /\ deliverAt' = 0 /\ left' = FALSE

Waiting(d) == queued[d] # 0 /\ queued[d] # Ended
(* AvalonEventQueue dueEvents: a check-in still waiting when the day it was to go on ends (overAt)
   is claimed by no turn. The row stays "queued" until a later check-in takes its place. *)
Over(d) == Waiting(d) /\ clock >= (DayOf(queued[d] - 1) + 1) * Day
\* heldDelivery.ts reservedByCheckIn: deliverHeld leaves a taken line to a check-in that ran, is
\* running or can still go ("dead-keeps-line": to one that can't go any more as well).
Untaken == IF taken = 0 \/ Broken = "deliver-taken" THEN TRUE
           ELSE Over(taken - 1) /\ Broken # "dead-keeps-line"

(* checkInCatchUp.ts missedSlot: T3's scheduler has moved past today's slot (next_run_at after
   now) and it has not run since its window opened, on the same day, within the grace. *)
Missed == /\ DayOf(clock) \in DayRange
          /\ clock >= Opens(DayOf(clock)) /\ clock - Opens(DayOf(clock)) < CatchUpGrace
          /\ nextRun > clock /\ ~ran[DayOf(clock)]
          /\ (DayOf(clock) >= firstDay \/ Broken = "ignore-save")
          /\ Broken # "no-catch-up"

\* Avalon's scheduler, queue and tick look every few seconds: while Avalon is up nothing due waits a tick.
Due == up /\ ((nextRun <= clock /\ DayOf(clock) \in DayRange) \/ Missed \/ cut # <<>>
               \/ (held /\ clock >= deliverAt /\ Untaken)
               \/ \E d \in DayRange : Waiting(d) /\ ~Over(d) /\ clock >= queued[d] - 1)

Tick ==
  /\ clock < Horizon /\ ~Due
  /\ clock' = clock + 1
  /\ upInWindow' = [d \in DayRange |-> upInWindow[d] \/ (up /\ InWindow(clock + 1) /\ DayOf(clock + 1) = d)]
  \* Time passed with Avalon up, the line due, and no check-in left that could tell it.
  /\ bad' = bad \cup (IF up /\ held /\ clock >= deliverAt /\ (IF taken = 0 THEN TRUE ELSE Over(taken - 1))
                         THEN {"late"} ELSE {})
  /\ UNCHANGED <<up, timing, moved, nextRun, days, woke, ran, news, cut, unread, taskShown, quiet,
                 leftVars, limits>>

(* The host's clock is set forward or back fifteen minutes. *)
ClockJumps ==
  /\ jumps < MaxJumps /\ ~Due
  /\ \E delta \in {-3, 3} : clock + delta >= 0 /\ clock + delta <= Horizon
       /\ clock' = clock + delta
  /\ jumps' = jumps + 1
  /\ UNCHANGED <<up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
                 taskShown, quiet, leftVars, bad, outages>>

(* The host sleeps or Avalon stops, then starts again; next_run_at is stored, never recomputed. *)
GoesDown == up /\ outages < 1 /\ ~Due /\ up' = FALSE /\ outages' = outages + 1
  \* A held post is a stored row: a restart keeps it ("held-in-memory": it was only in memory).
  /\ held' = (held /\ Broken # "held-in-memory")
  /\ UNCHANGED <<clock, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
                 taskShown, posted, to, deliverAt, delivered, rangInQuiet, leftVars, bad, jumps>>
ComesUp == ~up /\ up' = TRUE
  /\ upInWindow' = Seen(clock)
  /\ UNCHANGED <<clock, timing, moved, nextRun, days, woke, ran, news, cut, unread, taskShown,
                 quiet, leftVars, bad, limits>>

(* runNative → checkIn.ts queueCheckIn for day d, from a run that started at `clock`. It offers the
   fact while it is open and no check-in told it (told.ts untold), and takes a left line none that
   can still go has taken (leftForCheckIn.ts leftOpen). It takes the place of an earlier check-in
   still waiting, with the fact and the line that one was given (heldPast). With nothing to tell,
   or while the last check-in posted is unread (unreadCheckIn), no event is queued and no model
   runs. The minute is the window's start plus the day's offset, or at once when that has passed;
   the dedupe key is the day (AvalonEventQueue.enqueue ON CONFLICT DO NOTHING). looseOffsetMs is
   fixed per schedule and day, and a day is queued once, so its offset is picked here. *)
Earlier(d) == {e \in DayRange \ {d} : Waiting(e)}
Untold == fact = "open" /\ ~ledger
Offers(d) == \/ Untold /\ ~(Broken = "replace-drops-fact" /\ \E e \in Earlier(d) : offered[e])
             \/ fact = "open" /\ Broken = "tell-again"
             \/ fact = "held" /\ Broken = "held-offered"
LineOpen(d) == left /\ held /\ (taken = 0 \/ taken - 1 \in Earlier(d))
Takes(d) == LineOpen(d) /\ (taken = 0 \/ Broken # "replace-drops-line")
Queue(d, due) ==
  /\ \E offset \in 0 .. Width : queued' = [e \in DayRange |->
       IF e = d THEN (IF Broken \in {"late-offset", "fire-early"} THEN clock + offset
                      ELSE IF Opens(d) + offset >= clock THEN Opens(d) + offset ELSE clock) + 1
       ELSE IF Waiting(e) THEN Ended ELSE queued[e]]
  /\ queuedAt' = [e \in DayRange |-> IF e = d THEN clock ELSE 0]
  /\ dueAt' = [e \in DayRange |-> IF e = d THEN due ELSE 0]
  /\ offered' = [e \in DayRange |-> e = d /\ Offers(d)]
  /\ taken' = IF Takes(d) THEN d + 1 ELSE IF taken - 1 \in Earlier(d) THEN 0 ELSE taken
Fire(d, due) ==
  LET queues == (Offers(d) \/ Takes(d)) /\ (~unread \/ Broken = "crowd-unread")
      missed == ~unread /\ ((Untold /\ ~Offers(d)) \/ (LineOpen(d) /\ ~Takes(d)))
  IN
  /\ ran' = [ran EXCEPT ![d] = TRUE]
  /\ IF queued[d] # 0 /\ Broken # "no-dedupe" THEN UNCHANGED <<days, taken, bad>>
     ELSE /\ IF queues THEN Queue(d, due) ELSE UNCHANGED <<days, taken>>
          /\ bad' = bad \cup (IF missed THEN {"missed"} ELSE {})
                       \cup (IF queues /\ unread THEN {"unread"} ELSE {})
                       \cup (IF queues /\ fact = "held" /\ Offers(d) THEN {"in hand"} ELSE {})

(* ScheduledTaskService.runDueTasks: a run more than ten minutes late is rescheduled unseen, unless
   a later slot of its own is due now (currentFixedTimeSlot); otherwise AvalonTriggerSink →
   scheduledTasks.ts runNative with dueAt = the slot. ("fire-early": the slot runs five minutes
   before it is due, and picks its minute from that start: the window clamp alone keeps an early
   run from waking early.) *)
SlotRuns ==
  LET today == Opens(DayOf(clock))
      due == IF clock - nextRun <= Grace THEN nextRun
             ELSE IF clock >= today /\ clock - today <= Grace THEN today ELSE -1
  IN
  /\ up /\ nextRun <= clock + (IF Broken = "fire-early" THEN 1 ELSE 0) /\ DayOf(clock) \in DayRange
  /\ nextRun' = NextAfter(slot, clock)
  /\ IF due = -1 THEN UNCHANGED <<days, ran, taken, bad>> ELSE Fire(DayOf(clock), due)
  /\ UNCHANGED <<clock, up, timing, moved, woke, upInWindow, news, cut, unread, taskShown, quiet,
                 left, limits>>

(* scheduledTasks.ts tick (at start-up and every tick) → checkInCatchUp.ts missedCheckIns: the
   fire the slot would have made, `ns:<task>:<window start>:scheduled`, put once and run now. *)
CatchUp ==
  /\ up /\ Missed
  /\ Fire(DayOf(clock), Opens(DayOf(clock)))
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, woke, upInWindow, news, cut, unread, taskShown,
                 quiet, left, limits>>

(* AvalonEventQueue readiness: the event wakes the agent from notBefore on, until its day is over.
   `end` is what the turn posted: the fact ("told"), something without it ("omitted") or nothing
   ("silent", which a turn that failed is too: its event ends "failed" and frees all it had).
   settleCheckInTold then gives back a fact the posts left out, and closes a left line when the
   turn posted, or gives it back ("close-unposted": closed anyway). A turn that is `stopped` ends
   unsettled, its event done: a Stop, or a restart or a failure after it posted. *)
AgentWakes(d, end, stopped) ==
  LET gave == offered[d] /\ fact = "open"
      line == taken = d + 1
      said == end # "silent"
      release == gave /\ end # "told"
  IN
  /\ up /\ cut = <<>> /\ Waiting(d) /\ ~Over(d) /\ clock >= queued[d] - 1
  /\ end = "told" => gave
  /\ woke' = [woke EXCEPT ![d] = woke[d] + 1]
  /\ bad' = bad \cup (IF clock < dueAt[d] THEN {"early"} ELSE {})
  /\ queued' = [queued EXCEPT ![d] = IF Broken = "no-dedupe" THEN 0 ELSE Ended]
  /\ queuedAt' = [queuedAt EXCEPT ![d] = 0] /\ dueAt' = [dueAt EXCEPT ![d] = 0]
  /\ offered' = [offered EXCEPT ![d] = FALSE]
  /\ tells' = IF end = "told" THEN tells + 1 ELSE tells
  /\ ledger' = (ledger \/ (gave /\ (~release \/ stopped \/ Broken = "keep-omission")))
  /\ unread' = (unread \/ said)
  /\ cut' = IF stopped THEN <<said, release>> ELSE <<>>
  /\ IF ~line THEN UNCHANGED <<held, delivered, to, deliverAt, left, taken>>
     ELSE /\ delivered' = delivered + (IF said THEN 1 ELSE 0)
          /\ taken' = IF stopped THEN taken ELSE 0
          /\ IF ~stopped /\ (said \/ Broken = "close-unposted") THEN Released
             ELSE UNCHANGED <<held, to, deliverAt, left>>
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, ran, upInWindow, fact, taskShown, posted,
                 rangInQuiet, limits>>

(* told.ts settleStranded, on the drain tick: settles what a turn that ended unsettled was given
   ("cut-keeps-fact": the left line alone, the code before this change). *)
Settle ==
  /\ up /\ cut # <<>> /\ cut' = <<>>
  /\ ledger' = (ledger /\ (~cut[2] \/ Broken = "cut-keeps-fact"))
  /\ IF taken # 0 /\ ~Waiting(taken - 1)
       THEN taken' = 0 /\ (IF cut[1] THEN Released ELSE UNCHANGED <<held, to, deliverAt, left>>)
       ELSE UNCHANGED <<held, to, deliverAt, left, taken>>
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, fact, tells, unread,
                 taskShown, posted, delivered, rangInQuiet, bad, limits>>

\* The owner opens the chat (avalon_read_state): the next check-in may come.
Reads == unread /\ unread' = FALSE
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, taskShown,
                 quiet, leftVars, bad, limits>>

\* A moved slot's day is measured against its new window: being up in the old one no longer counts.
Remeasured(s) ==
  [d \in DayRange |-> IF d = DayOf(clock)
                      THEN up /\ d >= FirstDay(s) /\ clock >= d * Day + s /\ clock <= d * Day + s + Width
                      ELSE upInWindow[d]]

(* pulse/checkIns.ts save: the owner moves it ten minutes later; native next_run_at recomputed. *)
OwnerMoves ==
  /\ ~moved /\ moved' = TRUE /\ slot' = MovedSlot
  /\ firstDay' = FirstDay(MovedSlot)
  /\ nextRun' = NextAfter(MovedSlot, clock)
  /\ upInWindow' = Remeasured(MovedSlot)
  /\ UNCHANGED <<clock, up, days, woke, ran, news, cut, unread, taskShown, quiet, leftVars, bad, limits>>

(* pulse/checkInSeeds.ts followOwnerZone: re-keys seed rows only (avalon-seed source event). *)
SeedFollows ==
  /\ slot # SeedSlot /\ (~moved \/ Broken = "follow-moved")
  /\ slot' = SeedSlot /\ firstDay' = FirstDay(SeedSlot)
  /\ nextRun' = NextAfter(SeedSlot, clock)
  /\ upInWindow' = Remeasured(SeedSlot)
  /\ UNCHANGED <<clock, up, moved, days, woke, ran, news, cut, unread, taskShown, quiet, leftVars, bad,
                 limits>>

(* AvalonPulse tick senses the member's overdue task; pulse_handle got_it / not_a_problem / undo and
   a hold on its record. A fact taken in hand, or gone and back, is news again: both delete its told
   rows, those of a check-in still waiting too. *)
Untell == ledger' = FALSE /\ tells' = 0 /\ offered' = [d \in DayRange |-> FALSE]
FactBack == fact # "open" /\ fact' = "open"
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, ledger, tells, cut,
                 unread, taskShown, quiet, leftVars, bad, limits>>
\* The owner or the member holds it; nothing here depends on which.
FactHeld == fact = "open" /\ fact' = "held" /\ Untell
  /\ taskShown' = (taskShown /\ Broken # "handle-hides-task")
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, queued, queuedAt, dueAt, woke, ran, upInWindow, cut,
                 unread, quiet, leftVars, bad, limits>>
FactClears == fact # "gone" /\ fact' = "gone" /\ Untell
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, queued, queuedAt, dueAt, woke, ran, upInWindow, cut,
                 unread, taskShown, quiet, leftVars, bad, limits>>

(* An unprompted line to a person during their quiet hours: LevelGate.postTo / Handoff.relay posts
   it to the chat immediately, and AvalonPushSender.ts mutes the alert ("ring-in-quiet" rings it). *)
QuietPost(p) ==
  /\ ~posted /\ QuietFor(p, clock) /\ DayOf(clock) \in DayRange
  /\ posted' = TRUE /\ to' = p /\ delivered' = 1
  /\ rangInQuiet' = (QuietFor(p, clock) /\ (~CodeQuiet(p, clock) \/ Broken = "ring-in-quiet"))
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
                 taskShown, held, deliverAt, leftVars, bad, limits>>

(* Handoff.ts relay with checkIn on the first day, before the window or after it: the line is
   stored for the owner's next check-in instead of sent (holdLine), and deliverHeld may post it a
   day later if none took it. *)
Leave ==
  /\ ~posted /\ clock \in {QuietTicks, Day - 1}
  /\ posted' = TRUE /\ to' = "owner" /\ left' = TRUE /\ held' = TRUE
  /\ deliverAt' = clock + Day
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
                 taskShown, delivered, rangInQuiet, taken, bad, limits>>

(* heldDelivery.ts deliverHeld on the drain tick, after settleStranded: posts what is due and marks
   it delivered in one transaction ("deliver-twice": the mark is lost and the next tick posts it
   again; "deliver-taken": posted while the check-in that took it goes on to tell it). *)
Deliver ==
  /\ delivered < 2 /\ up /\ cut = <<>> /\ held /\ clock >= deliverAt /\ Untaken
  /\ IF Broken = "deliver-twice" THEN UNCHANGED <<held, to, deliverAt, left>> ELSE Released
  /\ delivered' = delivered + 1
  /\ taken' = IF Broken = "deliver-taken" THEN taken ELSE 0
  /\ UNCHANGED <<clock, up, timing, moved, nextRun, days, woke, ran, upInWindow, news, cut, unread,
                 taskShown, posted, rangInQuiet, bad, limits>>

Next ==
  \/ Tick \/ ClockJumps \/ GoesDown \/ ComesUp \/ SlotRuns \/ CatchUp \/ OwnerMoves \/ SeedFollows
  \/ \E d \in DayRange, end \in {"told", "omitted", "silent"}, stopped \in BOOLEAN :
       AgentWakes(d, end, stopped)
  \/ Settle \/ Reads
  \/ FactBack \/ FactClears \/ FactHeld
  \/ \E p \in {"owner", "member"} : QuietPost(p)
  \/ Leave
  \/ Deliver

Spec == Init /\ [][Next]_vars

------------------------------------------------------------------------------------------------
OncePerDay == \A d \in DayRange : woke[d] <= 1
NeverBeforeWindow == "early" \notin bad
\* The minute Avalon picks (notBefore, stored +1) is inside the window, or, when Avalon only noticed the
\* slot after the window closed (a catch-up), the moment it noticed: never a further offset. Waking
\* later because Avalon was down then is not this rule's business.
InsideWindow == \A d \in DayRange : Waiting(d) =>
    queued[d] - 1 <= (IF dueAt[d] + Width >= queuedAt[d] THEN dueAt[d] + Width ELSE queuedAt[d])
StaysMoved == moved => slot = MovedSlot
\* CatchUp is enabled exactly when up /\ Missed, even if Fire finds nothing to tell.
NoBackdatedCatchUp == (up /\ Missed) => DayOf(clock) >= firstDay
FiresWhenUp == \A d \in DayRange : (clock > Closes(d) /\ upInWindow[d]) => ran[d]
FactNeverAbsent == "missed" \notin bad
InHandWaits == "in hand" \notin bad
WaitsUntilRead == "unread" \notin bad
HandleKeepsTask == taskShown
ToldOnce == tells <= 1
\* The ledger never says a fact was told that no turn told, once the turn it was given to is settled.
OmissionsReleased == (ledger /\ cut = <<>>) => tells > 0
HeldDeliveredOnce == delivered <= 1
HeldNeverLost == posted => (held \/ delivered >= 1)
HeldComesWhenDue == "late" \notin bad
QuietIsSilent == ~rangInQuiet
=============================================================================
