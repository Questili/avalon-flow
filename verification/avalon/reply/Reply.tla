---------------------------- MODULE Reply ----------------------------
(* One person's chat with a lead: their messages, the wake-ups that answer them, the reply, the
   failure lines, a relay or nudge the lead sends them mid-turn, "Working…", Stop, and restarts.
   Each action names the code it stands for (paths under apps/server/src/avalon). The reply is what
   the lead sends with avalon_send, as one group of bubbles in one transaction. Text it writes
   outside a tool reaches no one, but for words it was asked to send and didn't (`RunCompletes`). *)
EXTENDS Naturals

CONSTANTS Broken, Msgs, PerChat,
  Wide,      \* the larger bound: any second join, a restart and a Try again both, three tries
  OutsideEndsCarry, \* the host's old rule (avalonSessionOutsideEndsCarry): outside text ends a session
  Quiet,     \* messages that may go unanswered: another agent's answer
             \* coming back, a message this agent handed off (AvalonReplyBridge quietAllowed)
  Triggers   \* events that may arrive from a trigger instead (a check-in, GitHub, a pulse fact):
             \* no person waits on it (replyLane.ts laneFor)

VARIABLES
  ev,        \* avalon_events.state per message: none, queued, steering (claimed but unheard), claimed (heard), done, failed, expired
  tries,     \* avalon_events.attempts (`n`), and whether it runs alone from now on (`alone`,
             \* `_retryAlone`: a failed silent batch is split, and an unheard steer runs alone)
  wake,      \* "idle" or "running": one running wake-up per lead (K034_PerLeadWakeups)
  covered,   \* this wake-up's reply already covers the message (the bridge's slot)
  replies,   \* answers over all wake-ups: a group of bubbles or a reaction counts once
  answered,  \* avalon_events.replied_at: set the moment a reply for the message posts
  promise,   \* what the reply promised this wake-up: "none", "kept", or "open" (not done yet)
  notes,     \* lines naming a promise the reply made that a failure left undone
  fails,     \* final plain failure lines for the message
  thought,   \* the lead's reasoning reached the chat
  nudged,    \* the lead sent the asker a relay or nudge this wake-up
  lost,      \* a relay or nudge was refused
  worked,    \* this wake-up did something visible (avalon_wakeups visible check)
  floor,     \* "open" or "closed" (AvalonFloor runs: a newer message closes the old run)
  presence,  \* the lead's line: "off", "on"
  restarts,
  retries,   \* times the person pressed Try again on a failed message (one in the bound)
  redone,    \* work a turn had already done elsewhere (a change on a service, a saved record) was
             \* put back to run again
  shown,     \* a chart, visual or file card is all the message got this wake-up, no words
  asked,     \* the turn's end asked the lead once for the words it owed (the nudge)
  diagnostic, \* a terminal provider diagnostic reached the posted reply
  joined,    \* someone joined the chat, or the asker lost co-owner access, after this wake-up's
             \* private prompt was built: it may post nowhere it was built for
  joins,
  noticed,   \* the bridge's movedNoticed: this wake-up handled a reply held back for the join
  aborted,   \* avalon_wakeups.aborted_at, set by requeueForAudience
  moves,     \* times a message's events were moved to a fresh wake-up (the `_audienceMoved` flag)
  heldBack,  \* the chat was told the message's reply was held back for the join
  toOld,     \* a reply posted to the audience the turn's prompt was built for, after the join
  demoted,   \* the asker was made a member (one access change in the bound)
  held,      \* the lead wrote words for the message outside a tool this wake-up; no one has them
  ended,     \* how the wake-up's run ended: "no" (still working), "completed", "failed",
             \* "interrupted" (a person's Stop); completion runs after it
  stopping,  \* the messages a person's Stop on the running wake-up ended (AvalonStop.interrupt)
  sent,      \* an avalon_send succeeded this wake-up: the turn's one message
  stopped,   \* the person's Stop ended the message (AvalonStop marked its event done)
  stopPosted, \* something was posted for a message its person had stopped
  partial,   \* part of a reply group showed in the chat without the rest
  twoRings,  \* one reply group rang (pushed or counted unread) more than once
  letGo,     \* an accepted avalon_skip ended the turn with nothing posted for the message
  trig,      \* the Triggers event arrived from a trigger, not from the person
  nudges,    \* follow-ups this wake-up sent for what it owed or wrote and never sent (`needsNudge`)
  plain,     \* words outside a tool reached the chat as if they were the answer
  pageOwed,  \* the slots a send sent back for its page would answer (`pageAsked`), or {}
  session

audience == <<joined, joins, noticed, aborted, moves, heldBack, toOld, demoted>>
turn == <<held, ended, stopping, sent, nudges, pageOwed>>
marks == <<stopped, stopPosted, partial, twoRings, letGo, trig, plain>>
replyVars == <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
          worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn, marks>>

vars == <<replyVars, session>>

ReplyStep == ~session.checking /\ UNCHANGED session
SessionStep == session.checking /\ UNCHANGED replyVars

Claimed == {m \in Msgs : ev[m] = "claimed"}
TrigMsg(m) == m \in Triggers /\ trig
QuietMsg(m) == m \in Quiet /\ ~TrigMsg(m)
\* A message heard only after the turn's one send went out, or after a nudge that brought no send:
\* no send can answer it, or none was asked for it, so the turn's end gives it back to the queue
\* (AvalonReplyBridge.recordEnding: `sentThrough`, `nudgedThrough`, returnUnheard).
Late == {m \in Claimed : ~covered[m] /\ ~letGo[m] /\ ~TrigMsg(m) /\ (sent \/ (nudges > 0 /\ ~asked[m]))}
Dispatched == Claimed \cup {m \in Msgs : ev[m] = "steering"}
\* AvalonEventQueue RUN_ATTEMPTS, scaled from four: a retry, then the last.
StartAttempts == IF Wide THEN 3 ELSE 2
Fresh == [n |-> 0, alone |-> FALSE]
Stopping == stopping # {}

ReplyInit ==
  /\ ev = [m \in Msgs |-> "none"] /\ tries = [m \in Msgs |-> Fresh]
  /\ wake = "idle" /\ covered = [m \in Msgs |-> FALSE]
  /\ replies = [m \in Msgs |-> 0] /\ fails = [m \in Msgs |-> 0]
  /\ answered = [m \in Msgs |-> FALSE] /\ promise = "none" /\ notes = [m \in Msgs |-> 0]
  /\ thought = FALSE /\ nudged = FALSE /\ lost = FALSE /\ worked = FALSE
  /\ floor = "open" /\ presence = "off" /\ restarts = 0 /\ retries = 0 /\ redone = FALSE
  /\ shown = [m \in Msgs |-> FALSE] /\ asked = [m \in Msgs |-> FALSE]
  /\ diagnostic = FALSE
  /\ joined = FALSE /\ joins = 0 /\ noticed = FALSE /\ aborted = FALSE
  /\ moves = [m \in Msgs |-> 0] /\ heldBack = [m \in Msgs |-> FALSE] /\ toOld = FALSE
  /\ demoted = FALSE
  /\ held = [m \in Msgs |-> FALSE] /\ ended = "no" /\ stopping = {} /\ sent = FALSE
  /\ stopped = [m \in Msgs |-> FALSE] /\ stopPosted = FALSE /\ partial = FALSE
  /\ twoRings = FALSE /\ letGo = [m \in Msgs |-> FALSE]
  /\ trig = FALSE /\ nudges = 0 /\ plain = FALSE /\ pageOwed = {}

(* The wake-up is over: what lived in its memory goes with it. What only a running wake-up reads,
   and Claim sets afresh, is cleared too, so idle states that differ only in a finished turn's
   leftovers are one state; no step, rule or fairness condition reads it while idle. *)
TurnOver == held' = [m \in Msgs |-> FALSE] /\ ended' = "no" /\ stopping' = {} /\ sent' = FALSE
  /\ nudges' = 0 /\ pageOwed' = {}
  /\ covered' = [m \in Msgs |-> FALSE] /\ worked' = FALSE /\ promise' = "none"
  /\ joined' = FALSE /\ noticed' = FALSE /\ aborted' = FALSE
\* The part of the audience's record that outlives the wake-up.
lasting == <<joins, moves, heldBack, toOld, demoted>>

(* An event's new states. A settled event (done, failed, expired) is never claimed again, so its
   attempt count is never read again: it is cleared, which merges states that differ only there. *)
Returned(m) == IF ev[m] = "steering" \/ m \in Late THEN [tries[m] EXCEPT !.alone = TRUE] ELSE tries[m]
Ev(e) == ev' = e /\ tries' = [m \in Msgs |-> IF e[m] = "queued" THEN Returned(m)
                               ELSE IF e[m] \in {"steering", "claimed"} THEN tries[m] ELSE Fresh]

(* chat/AvalonChatService.ts sendClaimed → floor.open; lead/ChatWake.ts enqueues the wake event. *)
PersonSends(m) ==
  /\ ReplyStep
  /\ ev[m] = "none" /\ (IF m = 1 THEN TRUE ELSE ev[m - 1] # "none")
  /\ ev' = [ev EXCEPT ![m] = "queued"]
  /\ floor' = "open"
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn, marks>>

(* A trigger's event for the lead's own chat (a check-in, a GitHub event, a pulse fact), queued
   with no person's act and no floor (pulse/checkIn.ts, github/GitHubWatch.ts and the others). *)
TriggerFires(m) ==
  /\ ReplyStep
  /\ m \in Triggers /\ ev[m] = "none"
  /\ ev' = [ev EXCEPT ![m] = "queued"] /\ trig' = TRUE
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn,
                 stopped, stopPosted, partial, twoRings, letGo, plain>>

(* AvalonEventQueue.claim takes every queued event of the chat, but one that runs alone (`solo`)
   by itself and never with the rest; bridge.preparing/begin: the line. Its prompt is built for the
   chat as it now stands (Audience.ts recordAudience). *)
Batches == {{m} : m \in {k \in Msgs : ev[k] = "queued" /\ tries[k].alone}}
             \cup ({{m \in Msgs : ev[m] = "queued" /\ ~tries[m].alone}} \ {{}})
\* Answered and over: no rule or step reads what else its turn did, so it is cleared, as above.
Closed(m) == answered[m] /\ ev[m] \in {"done", "failed", "expired"}
Claim ==
  /\ ReplyStep
  /\ wake = "idle"
  /\ \E take \in Batches :
       /\ ev' = [m \in Msgs |-> IF m \in take THEN "claimed" ELSE ev[m]]
       /\ wake' = "running" /\ presence' = "on"
       /\ covered' = [m \in Msgs |-> FALSE] /\ nudged' = FALSE /\ worked' = FALSE /\ promise' = "none"
       /\ shown' = [m \in Msgs |-> IF m \in take \/ Closed(m) THEN FALSE ELSE shown[m]]
       /\ asked' = [m \in Msgs |-> IF m \in take \/ Closed(m) THEN FALSE ELSE asked[m]]
       /\ joined' = FALSE /\ noticed' = FALSE /\ aborted' = FALSE
       /\ letGo' = [m \in Msgs |-> IF m \in take \/ Closed(m) THEN FALSE ELSE letGo[m]]
       /\ UNCHANGED <<tries, replies, answered, notes, fails, thought, lost, floor, restarts, retries, redone, diagnostic,
                      joins, moves, heldBack, toOld, demoted, held, ended, stopping, sent, nudges, pageOwed,
                      stopped, stopPosted, partial, twoRings, trig, plain>>

(* Claim is not delivery. A send, skip, interruption or restart may win while the runner
   prepares the prompt. No slot covers this message until the thread actually hears it. *)
Steer(m) ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ev[m] = "queued" /\ ~TrigMsg(m)
  /\ \A k \in Claimed \cup {m} : ~tries[k].alone
  \* WakeupRunner.steer releases what it took once the audience changed, the turn was aborted,
  \* or a terminal send/skip receipt committed before bridge registration.
  /\ ~joined /\ ~sent /\ (\A k \in Claimed : ~letGo[k])
  /\ ~Stopping \/ Broken = "steer-after-stop"
  /\ ev' = [ev EXCEPT ![m] = "steering"]
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic,
                 audience, turn, marks>>

Hear(m) ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ev[m] = "steering"
  \* A delivery already dispatched may arrive after an answer or a skip.
  /\ ~joined
  /\ ~Stopping \/ Broken = "steer-after-stop"
  /\ ev' = [ev EXCEPT ![m] = "claimed"]
  /\ shown' = [shown EXCEPT ![m] = FALSE] /\ asked' = [asked EXCEPT ![m] = FALSE]
  \* In the interrupted run it stays a Stop; as an adopted run it turns the end into that run's.
  /\ stopping' \in {stopping, {}}
  /\ letGo' = [letGo EXCEPT ![m] = FALSE]
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, diagnostic, audience, held, ended, sent,
                 nudges, pageOwed, stopped, stopPosted, partial, twoRings, trig, plain>>

(* The lead writes words outside a tool: a note, or an answer it forgot to send. Nothing tells the
   two apart and nothing posts them. *)
LeadWrites ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ \E m \in Claimed : ~covered[m] /\ ~held[m]
  /\ held' = [m \in Msgs |-> held[m] \/ (m \in Claimed /\ ~covered[m])]
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, ended,
                 stopping, sent, nudges, pageOwed, marks>>

(* lead/mcp/handlers.ts avalon_send → AvalonReplyBridge.send: the only way the lead's words reach
   anyone, and the turn's one message for every slot it covers. A trigger's turn may send now,
   quietly or at the owner's next check-in; the model does not distinguish levels. One transaction
   checks the person's Stop (`wasStopped`), posts every bubble or holds the message, marks
   replied_at (`repliedBy`) and writes the receipt (`avalon_lead_tool_calls`, its request hash and
   steer cutoff), so a Stop committed first refuses it and a retry or a resumed bridge returns the
   same message (`storedSend`). A second, different send is refused, so a message heard after it is
   `Late`. The gate withholds a send after a join (`ReplyHeldBack`). The reply may promise a card or
   a hand-over later work has to do. The model sends before visible work, with a steer in flight, or
   after the nudge; after a tool call it is the same step, as is the send after making the page a
   `PageOwed` asked for. *)
Sendable == {m \in Msgs : ~letGo[m] /\ ~covered[m] /\ (ev[m] = "claimed" \/
               (Broken = "send-after-stop" /\ Stopping /\ stopped[m] /\ ev[m] = "done"))}
LeadSends ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~sent /\ (~joined \/ Broken = "reply-after-join")
  /\ ~worked \/ nudges > 0 \/ pageOwed # {} \/ (\E m \in Msgs : ev[m] = "steering")
  /\ ~Stopping \/ Broken = "send-after-stop"
  /\ Sendable # {}
  /\ replies' = [m \in Msgs |-> IF m \in Sendable THEN replies[m] + 1 ELSE replies[m]]
  /\ answered' = [m \in Msgs |-> answered[m] \/ m \in Sendable]
  /\ covered' = [m \in Msgs |-> covered[m] \/ m \in Sendable]
  /\ worked' = TRUE /\ sent' = TRUE
  /\ promise' \in IF promise = "none" THEN {"none", "open"} ELSE {promise}
  /\ toOld' = (toOld \/ joined)
  \* The variants post bubble 1 on its own commit, or ring for bubble 2.
  /\ partial' = (partial \/ Broken = "bubble-first")
  /\ twoRings' = (twoRings \/ Broken = "bubble-two-rings")
  /\ stopPosted' = (stopPosted \/ \E m \in Sendable : stopped[m])
  /\ UNCHANGED <<ev, tries, wake, notes, fails, thought, nudged, lost, floor, presence,
                 restarts, retries, redone, shown, asked, diagnostic, joined, joins, noticed, aborted, moves,
                 heldBack, demoted, held, ended, stopping, nudges, pageOwed, stopped, letGo, trig, plain>>

(* AvalonReplyBridge.send, a schedule's text with no page (`SEND_REFUSALS` "page owed"): in a turn
   no person started, the first avalon_send with no page and no file is refused once, after the same
   Stop, receipt and skip checks, and its text is kept with the slots it would answer then
   (`pageAsked`: the steer boundary, ordinal, words said and parts). Nothing posts and nothing is
   answered. The agent may make the page and send again (`LeadSends`), the turn's one message, or
   end, and RunEnds sends the kept text as first written; an avalon_skip is refused while it waits.
   The model may send back any triggered turn's first send; the code only a scheduled turn's,
   with no page yet and no failed avalon_visual. *)
PageOwed ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~joined /\ ~sent /\ (~worked \/ nudges > 0)
  /\ ~Stopping /\ pageOwed = {} /\ \A m \in Claimed : TrigMsg(m)
  /\ \A m \in Claimed : ~letGo[m]
  /\ \E m \in Claimed : ~covered[m]
  /\ pageOwed' = {m \in Claimed : ~covered[m]}
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience,
                 held, ended, stopping, sent, nudges, marks>>

(* avalon_chart, avalon_visual or a file's doc card: it shows something and says nothing, so the
   bridge's `answered` doesn't count it (SHOWS_ONLY). The variant counts it as the answer. *)
LeadShows ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ \E m \in Claimed : ~covered[m] /\ ~joined
  /\ shown' = [m \in Msgs |-> shown[m] \/ (m \in Claimed /\ ~covered[m])]
  /\ covered' = IF Broken = "chart-is-answer" THEN [m \in Msgs |-> covered[m] \/ m \in Claimed]
                ELSE covered
  /\ worked' = TRUE
  /\ UNCHANGED <<ev, tries, wake, replies, answered, promise, notes, fails, thought, nudged, lost,
                 floor, presence, restarts, retries, redone, asked, diagnostic, audience, turn, marks>>

(* The card that the reply promised is posted. *)
LeadKeepsPromise ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ promise = "open" /\ ~joined
  /\ promise' = "kept"
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn,
                 marks>>

(* Thinking, even a summary that reads like the reply: it never posts (only the variant). *)
LeadThinks ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no"
  /\ IF Broken = "reasoning-posted" /\ \E m \in Claimed : ~covered[m]
       THEN /\ thought' = TRUE
            /\ covered' = [m \in Msgs |-> covered[m] \/ m \in Claimed]
       ELSE UNCHANGED <<thought, covered>>
  /\ UNCHANGED <<ev, tries, wake, replies, answered, promise, notes, fails, nudged, lost, worked, floor,
                 presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn, marks>>

(* AvalonReplyBridge.settle checks a failed run's final answer against its provider error
   (classify.ts isProviderErrorText). The diagnostic leaves no posted reply or answered mark. *)
TerminalDiagnostic ==
  /\ ReplyStep
  /\ wake = "running"
  /\ diagnostic' = (diagnostic \/ Broken = "diagnostic-posted")
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought,
                 nudged, lost, worked, floor, presence, restarts, retries, redone, shown, asked, audience, turn,
                 marks>>

(* lead/Handoff.ts relay, pulse nudge → LevelGate.postTo → AvalonFloor.admitToPerson: the hourly
   limit only, whatever the floor (the variant goes through authorize instead). Here it is
   visible work and nothing more, so only the two relay variants remember it was sent. *)
LeadNudgesAsker ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~nudged /\ ~joined
  /\ nudged' = (Broken \in {"relay-counts", "relay-through-floor"}) /\ worked' = TRUE
  /\ lost' = (lost \/ (Broken = "relay-through-floor" /\ floor = "closed"))
  /\ covered' = IF Broken = "relay-counts" THEN [m \in Msgs |-> covered[m] \/ m \in Claimed]
                ELSE covered
  /\ UNCHANGED <<ev, tries, wake, replies, answered, promise, notes, fails, thought, floor, presence,
                 restarts, retries, redone, shown, asked, diagnostic, audience, turn, marks>>

LeadWorks ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~worked /\ worked' = TRUE
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn,
                 marks>>

(* A newer human message elsewhere, or six agent turns, closes this floor run. Only a relay
   that went through the floor would read it, so only that variant closes it. *)
FloorCloses ==
  /\ ReplyStep
  /\ Broken = "relay-through-floor" /\ floor = "open" /\ floor' = "closed"
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn,
                 marks>>

(* lead/AvalonStop.ts interrupt, a person's Stop: this wake-up's claimed events are marked done,
   then its run is interrupted and the chat reads "Rhea stopped Ada." That line is the person's
   own act, not an answer, so the model counts it on no message (`stopped` instead). *)
PersonStops ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~Stopping /\ Claimed # {}
  /\ ev' = [m \in Msgs |-> IF m \in Claimed THEN "done" ELSE ev[m]] /\ UNCHANGED tries
  /\ stopped' = [m \in Msgs |-> stopped[m] \/ m \in Claimed]
  /\ stopping' = Claimed
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience,
                 held, ended, sent, nudges, pageOwed, stopPosted, partial, twoRings,
                 letGo, trig, plain>>

(* AvalonStop.clearStopRequest: the run had already completed when the Stop reached it. The Stop is
   taken back, its messages are the turn's again, no "stopped" line is said, and the turn ends as if
   no one had pressed it. *)
StopTooLate ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ Stopping
  /\ stopping' = {}
  /\ ev' = [m \in Msgs |-> IF m \in stopping THEN "claimed" ELSE ev[m]]
  /\ stopped' = [m \in Msgs |-> stopped[m] /\ m \notin stopping]
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked,
                 diagnostic, audience, held, ended, sent, nudges, pageOwed, stopPosted,
                 partial, twoRings, letGo, trig, plain>>

(* lead/mcp/handlers.ts avalon_skip → AvalonReplyBridge.skip: the agent ends its turn with nothing to
   send, its note kept in its journal only. Accepted when every message the wake-up claimed may go
   unanswered (`quietAllowed`, a trigger) or has its answer already (a card or a reaction, not in
   the model); then `complete` asks nothing and shows none of its words. Refused ("someone here is
   waiting on your answer") it changes nothing. After an accepted send it changes nothing. After a
   person's Stop, or while a send sent back for its page waits (`PageOwed`), it is refused; the
   variants accept it. *)
LetsGo(m) == ~covered[m] /\ (QuietMsg(m) \/ TrigMsg(m) \/ Broken = "skip-silences")
Skip ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~sent /\ ~Stopping
  /\ pageOwed = {} \/ Broken = "skip-drops-page"
  /\ \E m \in Claimed : LetsGo(m) /\ ~letGo[m]
  /\ \A m \in Claimed : LetsGo(m) \/ covered[m]
  /\ letGo' = [m \in Msgs |-> letGo[m] \/ (m \in Claimed /\ LetsGo(m))]
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience,
                 turn, stopped, stopPosted, partial, twoRings, trig, plain>>

(* The wake-up's run ends: completed, failed or timed out, or after a Stop, interrupted
   (WakeupRunner: `status`, `stopped: status === "interrupted"`). Nothing written outside a tool
   posts here. A send sent back for its page with nothing sent since goes, as the agent first wrote
   it (`complete`'s `unanswered` → `send(asked)`): its kept steer boundary and ordinal mark what it
   answers, and it is the turn's one send, so no nudge follows. Not after a skip (`skipped`) or a
   join (the gate withholds it). However the nudge's own run ends, completion goes on. *)
RunEnds ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no"
  /\ LET K == IF ~Stopping /\ ~sent /\ ~joined /\ ~(\E m \in Claimed : letGo[m]) THEN pageOwed ELSE {}
         \* The variants post what was written outside a tool: alone, beside a send, or after a Stop.
         P == CASE Broken = "text-posts" /\ ~Stopping -> {m \in Claimed : held[m] /\ ~covered[m]}
                [] Broken = "text-after-send" /\ ~Stopping -> {m \in Claimed : held[m] /\ covered[m]}
                [] Broken = "stop-shows-words" /\ Stopping -> {m \in stopping : held[m]}
                [] OTHER -> {}
     IN /\ ended' \in (IF Stopping THEN {"interrupted"}
                       ELSE IF nudges > 0 THEN {"completed"} ELSE {"completed", "failed"})
        /\ replies' = [m \in Msgs |-> IF m \in P \cup K THEN replies[m] + 1 ELSE replies[m]]
        /\ answered' = [m \in Msgs |-> answered[m] \/ m \in P \cup K]
        /\ covered' = [m \in Msgs |-> covered[m] \/ m \in P \cup K]
        /\ worked' = (worked \/ P \cup K # {})
        /\ sent' = (sent \/ K # {})
        /\ plain' = (plain \/ P # {})
        /\ stopPosted' = (stopPosted \/ \E m \in P \cup K : stopped[m])
  /\ UNCHANGED <<ev, tries, stopped, stopping, wake, promise, notes, fails, thought, nudged, lost, floor, presence,
                 restarts, retries, redone, shown, asked, diagnostic, audience, held, nudges, pageOwed,
                 partial, twoRings, letGo, trig>>

Owed == {m \in Claimed : ~covered[m]}

(* Every join, in its transaction (chat/AvalonGroups.ts shareWith → lead/ChatSharing.ts
   onPersonJoined): each ask waiting in the chat, or claimed unanswered by a turn aborted for its
   audience, expires if it is below the new reader's history floor. The same transaction stores
   one plain failure line for the join, counted here for each unanswered message;
   tellStopped publishes after commit.
   A message that had already failed ends too, so no Try again answers it where the newcomer reads,
   and says nothing more: its person was told when it failed (the variant tells them again). A
   trigger's event is no one's ask and stays. Here the join advances the floor; one that keeps it
   leaves the asks waiting and those of the turn it aborted for `finish`, as `MadeMember` does. *)
Asked(m) == ev[m] \in {"queued", "steering"} /\ ~TrigMsg(m)
Told(exp) == [m \in Msgs |->
  IF (m \in exp /\ Broken # "join-expires-silently"
        /\ ~(Broken = "join-drops-running-ask" /\ ev[m] = "claimed"))
     \/ (Broken = "join-retells-failed" /\ ev[m] = "failed" /\ ~TrigMsg(m))
  THEN fails[m] + 1 ELSE fails[m]]
Over(m) == ev[m] = "failed" /\ ~TrigMsg(m)
Expire(exp) ==
  /\ Ev([m \in Msgs |-> IF m \in exp \/ Over(m) THEN "expired" ELSE ev[m]])
  /\ fails' = Told(exp)

\* A second join matters once a held-back message has moved to a fresh turn (`MovedOnce`).
MayJoin == joins < 1 \/ (joins < 2 /\ (Wide \/ \E m \in Msgs : moves[m] > 0))

(* Someone joins the chat while the turn works, and it was not aborted for that
   (Audience.ts abortChatTurns spares the lead's owner and a settled reply): its prompt was built
   for the owner alone, so LevelGate's destination is now "moved" for its every post here. A
   second join needs a fresh turn's owner-only prompt, so a leave in between. What waits in the
   queue expires (`Expire`); the spared turn keeps what it claimed. *)
SomeoneJoins ==
  /\ ReplyStep
  /\ wake = "running" /\ ~joined /\ MayJoin
  /\ joined' = TRUE /\ joins' = joins + 1
  /\ Expire({m \in Msgs : Asked(m)})
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic,
                 noticed, aborted, moves, heldBack, toOld, demoted, turn, marks>>

(* Someone joins who is not the lead's owner: abortChatTurns marks the running turn aborted
   (avalon_wakeups.aborted_at), so LevelGate's destination is "aborted" for its every post and
   WakeupRunner stops it; with no turn running, nothing is aborted. Every ask waiting, and every
   ask the aborted turn claimed with no replied_at, expires with the line (`Expire`); one it
   already replied to is done, so `finish` requeues nothing for a later turn to answer again. *)
JoinStops ==
  /\ ReplyStep
  /\ MayJoin /\ (wake = "idle" \/ ~joined)
  /\ joins' = joins + 1
  /\ LET exp == {m \in Msgs : Asked(m) \/ (ev[m] = "claimed" /\ ~TrigMsg(m) /\ ~answered[m])}
     IN /\ Ev([m \in Msgs |-> IF m \in exp \/ Over(m) THEN "expired"
                                ELSE IF ev[m] = "claimed" /\ answered[m] THEN "done" ELSE ev[m]])
        /\ fails' = Told(exp)
  /\ IF wake = "running" THEN joined' = TRUE /\ aborted' = TRUE ELSE UNCHANGED <<joined, aborted>>
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic,
                 noticed, moves, heldBack, toOld, demoted, turn, marks>>

(* people/AvalonPeople.ts setAccess: the asker, a co-owner, is made a member while the turn works.
   For each chat they are in, abortChatTurns marks the running, unsettled turn aborted (it was
   built at the owner's level), so LevelGate's destination is "aborted" for its every post and
   WakeupRunner stops it after commit. Unlike a join, this step ends no ask itself: what the turn
   claimed, replied or not, stays claimed for `finish`, and what waits stays queued. *)
MadeMember ==
  /\ ReplyStep
  /\ wake = "running" /\ ~aborted /\ ~demoted
  /\ joined' = TRUE /\ aborted' = TRUE /\ demoted' = TRUE
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, joins,
                 noticed, moves, heldBack, toOld, turn, marks>>

(* AvalonReplyBridge.send or showUnsent → refusedReply: words for the old audience are withheld for the
   join (`moved`), first time this wake-up: the lead's own send, a send kept for its page, or words
   it was asked to send and didn't. lead/AvalonEventQueue.ts requeueForAudience, in one
   transaction: a turn that did nothing visible (DID_VISIBLE_WORK, the model's `worked`) and whose
   claimed events carry no `_audienceMoved` is marked aborted and its events flagged; `finish` then
   hands them to a fresh wake-up. Otherwise the chat hears one line ("didn't reply" / "didn't
   finish its reply"), and in the same transaction AvalonEventQueue.endLostToJoin marks done the
   turn's claimed asks in the chat with no replied_at, so no failed run, retry or restart answers
   or tells them again. Either way `complete` says nothing more (movedNoticed). An aborted turn
   says nothing here. *)
ReplyHeldBack ==
  /\ ReplyStep
  /\ wake = "running" /\ joined /\ ~noticed /\ ~aborted /\ ~sent /\ ~Stopping
  /\ \/ ended = "no"
     \/ ended = "completed" /\ (pageOwed # {} \/ nudges > 0)
     \/ ended = "failed" /\ pageOwed # {}
  /\ \E m \in Owed : ~letGo[m]
  /\ noticed' = TRUE
  /\ IF (~worked \/ Broken = "requeue-after-work")
        /\ (\A m \in Claimed : moves[m] = 0 \/ Broken = "requeue-again")
       THEN /\ aborted' = TRUE
            /\ moves' = [m \in Msgs |-> IF m \in Claimed THEN moves[m] + 1 ELSE moves[m]]
            /\ redone' = (redone \/ worked)
            /\ UNCHANGED <<ev, tries, fails, heldBack>>
       \* A trigger's event asked nothing in the chat: no line for it, and `finish` ends it.
       ELSE /\ fails' = [m \in Msgs |-> IF m \in Owed /\ ~TrigMsg(m) THEN fails[m] + 1 ELSE fails[m]]
            /\ heldBack' = [m \in Msgs |-> heldBack[m] \/ m \in Owed]
            /\ Ev([m \in Msgs |-> IF m \in Claimed /\ ~TrigMsg(m) /\ ~answered[m]
                                        /\ Broken # "line-not-ended"
                                     THEN "done" ELSE ev[m]])
            /\ UNCHANGED <<aborted, moves, redone>>
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, shown, asked, diagnostic, joined, joins,
                 toOld, demoted, turn, marks>>

(* AvalonEventQueue.finish, first branch: an aborted wake-up is released, its claimed events with
   replied_at are done and the rest go back to the queue, no attempt spent and nothing posted
   (WakeupRunner.finishWakeup gets no outcome). The flag stays in each event's stored data.
   `aborted-requeues-replied` requeues a replied one too (the code before `cb67994eb4`). *)
\* Only confirmed steers join Claimed. Work done for another request cannot close an unheard one.
Return(m) == IF ev[m] = "steering" THEN "queued" ELSE ev[m]
Requeued == [m \in Msgs |-> IF m \in Claimed
                            THEN IF answered[m] /\ Broken # "aborted-requeues-replied"
                                 THEN "done" ELSE "queued"
                            ELSE Return(m)]

\* The variant closes a message the turn heard only after its send, unanswered.
Ended == [m \in Msgs |-> IF m \in Late /\ Broken # "late-dropped" THEN "queued" ELSE
                         IF m \in Claimed \/ (Broken = "finish-unheard" /\ ev[m] = "steering"
                            /\ worked /\ ~sent /\ (\A k \in Claimed : ~answered[k] /\ ~shown[k])) THEN "done" ELSE Return(m)]

(* A turn cut off before its end (an audience abort, a shutdown, a run found interrupted) goes back
   to the queue as `queue` says, unless it had already done something running it again would do
   twice (`actedAlready`: a change on a connected service, a saved record, a worker started). Then
   `finish` ends it as a failed run that showed something: answered messages are done, the others
   failed with "stopped partway". `worked` covers more than that (a card, a relay), so a turn that
   worked may do either. Without the final transcript we cannot tell which dispatches it heard;
   fail those with the rest rather than risk doing the work twice. The variant queues it again. *)
CutOff(queue) ==
  \/ /\ Ev(queue) /\ UNCHANGED fails
     /\ redone' = (redone \/ (Broken = "acted-runs-again" /\ worked))
  \/ /\ worked /\ Dispatched # {} /\ Broken # "acted-runs-again"
     /\ Ev([m \in Msgs |-> IF m \in Dispatched THEN IF answered[m] THEN "done" ELSE "failed" ELSE ev[m]])
     /\ fails' = [m \in Msgs |-> IF m \in Dispatched /\ ~answered[m] THEN fails[m] + 1 ELSE fails[m]]
     /\ UNCHANGED redone

Due == {m \in Owed \ Late : ~TrigMsg(m) /\ (~letGo[m] \/ Broken = "skip-leaks-words")}

(* AvalonReplyBridge.complete → needsNudge: a completed run that sent nothing, and either owes
   someone words or wrote some after its last tool, is asked once in the same thread
   (`nudgeMessageId`, AvalonIdentity.isAdoptedRunMessage). The follow-up may send, skip or write
   again. Never after a send or a skip, or once a reply was withheld. A recovered nudge run is
   recognized (`settle` → `nudged`), not sent again. The variants never ask, or ask again. *)
NudgeDue ==
  /\ Broken # "no-rescue" /\ nudges < (IF Broken = "nudge-loops" THEN 2 ELSE 1)
  /\ ~sent /\ ~Stopping /\ ~aborted /\ ~noticed
  /\ \E m \in Owed : ~letGo[m] /\ (~TrigMsg(m) \/ held[m])
Nudge ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ NudgeDue
  /\ ended' = "no" /\ nudges' = nudges + 1
  /\ asked' = [m \in Msgs |-> asked[m] \/ (m \in Owed /\ ~TrigMsg(m))]
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, diagnostic, audience,
                 held, stopping, sent, pageOwed, marks>>

(* AvalonReplyBridge.complete, with nothing left to ask. A message still owed words after the nudge
   gets the words the lead wrote after its last tool, under a line saying they weren't sent
   (`showUnsent`), or "{Lead} didn't reply." when it wrote none or only before a tool, except under
   a chart or file, which stands. After a join those words are withheld (`ReplyHeldBack`). One an
   accepted avalon_skip let go is owed nothing. Events done, `Late` ones back in the queue
   (AvalonEventQueue.finish). settleLine clears the line. *)
RunCompletes ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ (~NudgeDue \/ Broken = "shows-before-asking")
  /\ IF noticed \/ aborted
       \* A held-back reply, or a turn aborted for its audience (WakeupRunner skips `complete`
       \* for it, and its every post goes nowhere): no nudge, no other line.
       THEN /\ IF aborted THEN CutOff(Requeued) ELSE Ev(Ended) /\ UNCHANGED <<fails, redone>>
            /\ UNCHANGED <<replies, answered, plain, stopPosted>>
       ELSE /\ \/ /\ ~sent /\ ~joined /\ \E m \in Due : held[m]
                  /\ replies' = [m \in Msgs |-> IF m \in Due THEN replies[m] + 1 ELSE replies[m]]
                  /\ answered' = [m \in Msgs |-> answered[m] \/ m \in Due]
                  /\ plain' = (plain \/ \E m \in Due : ~asked[m] /\ ~letGo[m])
                  /\ stopPosted' = (stopPosted \/ \E m \in Msgs : held[m] /\ stopped[m])
                  /\ UNCHANGED fails
               \/ /\ fails' = [m \in Msgs |-> IF m \in Due /\ ~shown[m] THEN fails[m] + 1 ELSE fails[m]]
                  /\ UNCHANGED <<replies, answered, plain, stopPosted>>
            /\ Ev(Ended)
            /\ UNCHANGED redone
  /\ wake' = "idle"
  /\ presence' = IF Broken = "line-stays" THEN presence ELSE "off"
  /\ TurnOver
  /\ UNCHANGED <<notes, thought, nudged, lost, floor, restarts, retries, shown, asked, diagnostic, lasting,
                 stopped, partial, twoRings, letGo, trig>>

(* A reaction answers the original batch. The model abstracts it as a nonempty subset of
   the claim; any other messages are human steers, queued again without spending a try. *)
ReactionCompletes ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ ~joined /\ ~aborted /\ ~noticed /\ ~sent
  /\ Claimed # {} /\ \A m \in Claimed : ~held[m] /\ ~covered[m] /\ ~shown[m] /\ ~letGo[m]
  /\ \E batch \in (SUBSET (Claimed \ Late)) \ {{}} :
     LET steered == Claimed \ batch IN
     /\ \A m \in steered : ~TrigMsg(m)
     /\ Ev([m \in Msgs |-> IF m \in steered THEN "queued" ELSE Ended[m]])
     /\ answered' = [m \in Msgs |-> answered[m] \/ m \in batch]
     /\ replies' = [m \in Msgs |-> IF m \in batch THEN replies[m] + 1 ELSE replies[m]]
     /\ fails' = [m \in Msgs |-> IF m \in batch /\ Broken = "reaction-extra-reply"
                                                 THEN fails[m] + 1 ELSE fails[m]]
  /\ wake' = "idle" /\ presence' = "off"
  /\ TurnOver
  /\ UNCHANGED <<notes, thought, nudged, lost, floor, restarts, retries, redone, shown, asked,
                 diagnostic, lasting, marks>>

(* The final line is stored in the step that ends its messages (WakeupRunner.finishWakeup). The
   variant stores it after, so a restart between the two loses it. *)
Tell(who) ==
  \/ /\ fails' = [m \in Msgs |-> IF m \in who THEN fails[m] + 1 ELSE fails[m]]
     /\ UNCHANGED restarts
  \/ /\ Broken = "fail-then-tell" /\ restarts < 1 /\ who # {}
     /\ restarts' = restarts + 1 /\ UNCHANGED fails

(* WakeupRunner.finishWakeup after a failed or timed-out run (`rescue: false`, so no nudge, and
   words it never sent stay in its journal): something visible → each message with its reply posted is
   done, the others failed with "{Lead} stopped partway." (AvalonEventQueue.finish `stranded` /
   `replied`). With every message replied, a line follows only for what the reply promised and
   the turn left undone (AvalonReplyBridge.failed "replied": missingCard); otherwise it
   is only logged. Nothing visible → retried with "trying again" (not final), and the last try
   fails with "won't try again on its own." An aborted wake-up goes back to the queue first, as in
   RunCompletes. *)
RunFails ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "failed"
  /\ IF aborted
       THEN CutOff(Requeued) /\ UNCHANGED <<notes, restarts>>
     ELSE IF Claimed # {} /\ (\A m \in Claimed : letGo[m])
       THEN Ev(Ended) /\ UNCHANGED <<fails, notes, redone, restarts>>
     ELSE IF worked
       THEN LET mark(m) == answered[m] /\ Broken # "partway-after-reply"
                stranded == {m \in Claimed \ Late : ~mark(m)}
            IN /\ Ev([m \in Msgs |-> IF m \in Late THEN "queued"
                                         ELSE IF m \in Claimed THEN IF mark(m) THEN "done" ELSE "failed"
                                         ELSE Return(m)])
               /\ Tell(stranded)
               /\ notes' = [m \in Msgs |-> IF stranded = {} /\ m \in Claimed /\ covered[m] /\ promise = "open"
                                           THEN notes[m] + 1 ELSE notes[m]]
               /\ UNCHANGED redone
     \* Several messages failed together and nothing shows whose fault it was: no try is spent,
     \* and each runs alone from now on.
     ELSE IF \E a, b \in Claimed : a # b
       THEN /\ ev' = [m \in Msgs |-> IF m \in Claimed THEN "queued" ELSE Return(m)]
            /\ tries' = [m \in Msgs |-> IF m \in Claimed THEN [tries[m] EXCEPT !.alone = TRUE]
                                        ELSE Returned(m)]
            /\ UNCHANGED <<fails, notes, redone, restarts>>
       ELSE LET last == {m \in Claimed : tries[m].n + 1 >= StartAttempts}
            IN /\ ev' = [m \in Msgs |-> IF m \in last THEN "failed"
                                        ELSE IF m \in Claimed THEN "queued" ELSE Return(m)]
               \* The try is counted; an event that failed for good is settled, as in `Ev`.
               /\ tries' = [m \in Msgs |-> IF m \in last THEN Fresh
                                           ELSE IF m \in Claimed THEN [tries[m] EXCEPT !.n = @ + 1]
                                           ELSE Returned(m)]
               /\ Tell(last)
               /\ UNCHANGED <<notes, redone>>
  /\ wake' = "idle"
  /\ presence' = IF Broken = "line-stays" THEN presence ELSE "off"
  /\ TurnOver
  /\ UNCHANGED <<replies, answered, thought, nudged, lost, floor, retries, shown, asked,
                 diagnostic, lasting, marks>>

(* The person presses Try again under the failure line, or writes just that (lead/typedRetry.ts,
   AvalonEventQueue.retryFailedChatRequest): the same message runs once more, alone, and one more
   silent failure ends it. Its line goes in the same step; the variant leaves it. *)
PersonRetries(m) ==
  /\ ReplyStep
  /\ ev[m] = "failed" /\ ~answered[m] /\ ~TrigMsg(m) /\ retries < 1 /\ (Wide \/ restarts = 0)
  /\ retries' = retries + 1
  /\ ev' = [ev EXCEPT ![m] = "queued"]
  /\ tries' = [tries EXCEPT ![m] = [n |-> StartAttempts - 1, alone |-> TRUE]]
  /\ fails' = IF Broken = "retry-keeps-line" THEN fails ELSE [fails EXCEPT ![m] = 0]
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, thought, nudged, lost, worked,
                 floor, presence, restarts, redone, shown, asked, diagnostic, audience, turn,
                 marks>>

(* The run a person stopped ends interrupted: complete(stopped) journals what it never sent, before
   any page, figure, promise or nudge; `finish` marks what is still claimed done (`interrupted`),
   never retried or told as failed. An aborted wake-up skips `complete` and goes back to the queue,
   as in RunCompletes. *)
RunStopped ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "interrupted"
  /\ IF aborted THEN CutOff(Requeued) ELSE Ev(Ended) /\ UNCHANGED <<fails, redone>>
  /\ wake' = "idle"
  /\ presence' = IF Broken = "line-stays" THEN presence ELSE "off"
  /\ TurnOver
  /\ UNCHANGED <<replies, answered, notes, thought, nudged, lost, floor, restarts, retries, shown,
                 asked, diagnostic, lasting, marks>>

(* Avalon shuts down mid-turn. Run gone: WakeupRunner.cleanup(interrupted) →
   AvalonEventQueue.requeueUnfinished marks done the claimed events whose reply posted (replied_at)
   and puts the rest back; the line lives in memory and is gone. Run still in the thread: start-up
   recovery begins the bridge again and waits on it (WakeupRunner recovery, `bridge.begin`, `wait`);
   `settle` reads the turn's words and nudge again from the projection. Resuming before the run
   ended is the same turn going on, so the model resumes only after it. A send's receipt is stored
   with it (`storedSend`), so a resumed wake-up after a send still holds it; the variant forgets it,
   and the turn sends again. *)
Restart ==
  /\ ReplyStep
  /\ restarts < 1 /\ (Wide \/ retries = 0) /\ wake = "running"
  /\ restarts' = restarts + 1
  /\ \/ /\ CutOff([m \in Msgs |-> IF m \in Claimed
                                 THEN IF (answered[m] \/ letGo[m]) /\ Broken # "requeue-replied" THEN "done"
                                      ELSE "queued"
                                 ELSE Return(m)])
        /\ wake' = "idle" /\ presence' = "off"
        /\ TurnOver
     \/ /\ ended = "no" /\ ~aborted /\ ~Stopping
        \* A provider run still has a record but recovery finds it interrupted. Already replied or
        \* silent-skipped messages are done, and a machine event may still finish without a reply.
        /\ CutOff([m \in Msgs |-> IF m \in Claimed
                                THEN IF answered[m] \/ letGo[m] \/ TrigMsg(m) \/ Broken = "restart-drops-message"
                                     THEN "done" ELSE "queued"
                                ELSE Return(m)])
        /\ wake' = "idle" /\ presence' = "off"
        /\ TurnOver
     \/ /\ ended # "no"
        /\ covered' = IF Broken = "send-forgotten-on-restart" /\ sent THEN [m \in Msgs |-> FALSE] ELSE covered
        /\ sent' = (sent /\ Broken # "send-forgotten-on-restart")
        /\ UNCHANGED <<ev, tries, wake, presence, held, ended, stopping, nudges, pageOwed, worked, promise,
                       joined, noticed, aborted, fails, redone>>
  /\ UNCHANGED <<replies, answered, notes, thought, nudged, lost, floor, retries, shown, asked,
                 diagnostic, lasting, marks>>

------------------------------------------------------------------------------------------------
(* One lead's provider threads. Reply and session states are separate initial branches: the
   reply rules observe delivery, not provider history, and the session rules observe requests,
   not bubbles or retries. Projecting away the other state avoids their Cartesian product. *)
ReplyBranch == [checking |-> FALSE]
Chats == {"owner chat", "room A", "room B", "co-owner chat", "team room", "private group", "confined chat"}
Rooms == {"room A", "room B"}
OwnerChats == {"owner chat", "private group", "team room"}
SessionTurnLimit == 3

\* The two variants that bypass the old rule's guards turn that rule on to show the guard holds.
OldOutsideRule == OutsideEndsCarry \/ Broken \in {"carry-after-outside", "compact-marked"}

PerChatPolicy == PerChat \/ Broken \in
  {"carry-after-join", "carry-after-demotion", "carry-across-chats", "carry-after-handoff"}

ThreadFor(chat) == IF Broken = "carry-across-chats" /\ chat \in Rooms THEN "room A" ELSE chat

NoScope == [chat |-> "none", readers |-> {}, view |-> "none", seat |-> "none", roles |-> "none", visibility |-> "none"]
NoTurn == [scope |-> NoScope, tools |-> "none", carried |-> FALSE, kind |-> "none",
           outside |-> FALSE, summaryChat |-> "none"]
NoTranscript == [status |-> "none", scope |-> NoScope, tools |-> "none",
                 outsideMarked |-> FALSE, approved |-> FALSE, labels |-> {}, privateText |-> {},
                 heat |-> "warm", summarized |-> FALSE]

SessionInit == [checking |-> TRUE, slots |-> [chat \in Chats |-> NoTranscript],
                active |-> NoTurn, joinedChat |-> "none", demoted |-> FALSE, widened |-> FALSE, disclosedPrivate |-> FALSE, sends |-> 0]

Scope(chat) ==
  [chat |-> chat,
   readers |-> CASE chat \in OwnerChats -> IF session.joinedChat = chat THEN {"Rhea", "Ben"}
                                          ELSE {"Rhea"}
                 [] chat = "co-owner chat" -> {"Meera"}
                 [] OTHER -> IF session.joinedChat = chat THEN {"Rhea", "Asha", "Ben"}
                             ELSE {"Rhea", "Asha"},
   view |-> CASE chat \in OwnerChats /\ session.joinedChat # chat -> "owner"
              [] chat = "co-owner chat" /\ ~session.demoted -> "owner facts"
              [] chat \in Rooms -> "room view"
              [] OTHER -> "shared",
   roles |-> IF chat = "room A" /\ session.demoted THEN "member" ELSE "original",
   visibility |-> IF chat = "room A" /\ session.widened THEN "wider" ELSE "original",
   seat |-> CASE chat \in OwnerChats /\ session.joinedChat # chat -> "owner"
              [] chat = "confined chat" -> "confined"
              [] OTHER -> "shared"]

WakeKinds(chat) ==
  CASE chat = "owner chat" -> {"chat", "mail", "approved draft"}
    [] chat \in Rooms -> {"chat", "hand-off answer", "mixed chats", "changed briefing"}
    [] chat = "private group" -> {"chat", "mixed chats"}
    [] chat = "co-owner chat" -> {"chat", "narrow tools"}
    [] OTHER -> {"chat"}

Tools(kind) == IF kind \in {"approved draft", "narrow tools"} THEN "narrow" ELSE "regular"

(* The kinds and their scope are factored: all ordinary text in a legal transcript has one
   envelope. Outside text stays in its chat's session for its readers; under the host's old rule
   it is usable only in the wake that sees it. *)
Briefing(scope) ==
  {"instructions and seat note", "agent context", "company, catalogue and collections",
   "open asks and handovers", "recent chat", "attachments and event data"} \cup
  (IF scope.seat # "owner" THEN {} ELSE
   {"standing rules and memory index", "work and changes", "schedules and check-ins",
    "entry points and declined asks", "feedback", "budget context"})
OwnerText(chat) == <<"owner chat text", chat>>
NewLabels(kind, outside) ==
  {"new chat lines"} \cup
  (IF kind \in {"hand-off answer", "mixed chats", "approved draft"} THEN {kind} ELSE {}) \cup
  (IF outside THEN {"outside"} ELSE {})

\* Another chat's text, which a fresh start here would not show: it ends the session.
OtherChatText == {"hand-off answer", "mixed chats"}

Previous(chat) ==
  IF Broken = "owner-cross-chat" /\ chat = "private group"
  THEN session.slots["owner chat"]
  ELSE session.slots[ThreadFor(chat)]
PolicyAllows(scope) ==
  IF PerChatPolicy THEN scope.chat \in (Chats \ OwnerChats) \/ scope.seat = "owner"
  ELSE scope.chat = "owner chat" /\ scope.seat = "owner" /\ scope.readers = {"Rhea"}

SameAudience(scope, prior) ==
  /\ (scope.readers = prior.scope.readers \/ Broken \in {"carry-after-join", "join-continued-room"})
  /\ (scope.view = prior.scope.view \/ Broken = "carry-after-demotion")
  /\ (scope.roles = prior.scope.roles \/ Broken = "role-demoted-mid-session")
  /\ (scope.visibility = prior.scope.visibility \/ Broken = "visibility-widens")

Entitled(scope, kind, prior) ==
  /\ PolicyAllows(scope)
  /\ kind \notin {"hand-off answer", "mixed chats", "changed briefing", "approved draft"}
  /\ (ThreadFor(scope.chat) = ThreadFor(prior.scope.chat) \/ Broken = "owner-cross-chat")
  /\ SameAudience(scope, prior)
  /\ scope.seat = prior.scope.seat /\ Tools(kind) = prior.tools
  /\ (prior.status = "completed" \/ (Broken = "carry-aborted" /\ prior.status = "aborted"))
  /\ ~prior.approved
  /\ (~OldOutsideRule \/ ~prior.outsideMarked \/ Broken = "carry-after-outside")
  /\ (prior.labels \cap OtherChatText = {} \/ Broken = "carry-after-handoff" \/
       (Broken = "owner-reuse-mixed" /\ scope.chat = "private group"))

MayCarry(scope, kind, prior) ==
  /\ Entitled(scope, kind, prior)
  /\ ~prior.summarized
  /\ (prior.heat # "cold large" \/ Broken = "resume-large-cold")

MayReadSummary(scope, kind, prior) ==
  /\ Entitled(scope, kind, prior)
  /\ scope.chat = prior.scope.chat
  /\ prior.summarized

StartSession(scope, kind, carried, summaryChat) ==
  session' = [session EXCEPT !.active =
    [scope |-> scope, tools |-> Tools(kind), carried |-> carried, kind |-> kind,
     outside |-> kind = "mail", summaryChat |-> summaryChat], !.sends = @ + 1]

ClaimSession ==
  /\ SessionStep
  /\ session.active = NoTurn /\ session.sends < SessionTurnLimit
  /\ \E chat \in Chats : \E kind \in WakeKinds(chat) :
       LET scope == Scope(chat)
           prior == Previous(chat)
       IN CASE Broken = "summary-other-chat" /\ chat = "room A" /\ Previous("owner chat").summarized
                 -> StartSession(scope, kind, FALSE, "owner chat")
            [] MayReadSummary(scope, kind, prior) -> StartSession(scope, kind, FALSE, chat)
            [] Broken = "owner-join-retains-private" /\ chat = "private group"
                 /\ session.joinedChat = chat /\ prior.status = "completed" /\ prior.scope.seat = "owner"
                 -> StartSession(scope, kind, TRUE, "none")
            [] MayCarry(scope, kind, prior) -> StartSession(scope, kind, TRUE, "none")
            [] OTHER -> StartSession(scope, kind, FALSE, "none")

AgeOwnerSession ==
  /\ SessionStep
  /\ session.active = NoTurn
  /\ LET prior == Previous("owner chat")
     IN /\ prior.status = "completed" /\ ~prior.summarized
        /\ \E next \in CASE prior.heat = "warm" -> {"cold small", "warm large"}
                          [] prior.heat = "warm large" -> {"cold large"}
                          [] OTHER -> {} :
             session' = [session EXCEPT !.slots["owner chat"].heat = next]

CompactOwnerSession ==
  /\ SessionStep
  /\ session.active = NoTurn
  /\ LET prior == Previous("owner chat")
     IN /\ prior.heat = "warm large" /\ ~prior.summarized
        /\ (Entitled(Scope("owner chat"), "chat", prior) \/
             (Broken = "compact-marked" /\ prior.outsideMarked))
        /\ session' = [session EXCEPT !.slots["owner chat"].summarized = TRUE]

CurrentText(request) ==
  LET own == NewLabels(request.kind, request.outside)
  IN IF request.carried THEN Previous(request.scope.chat).labels \cup own
     ELSE Briefing(request.scope) \cup own \cup (IF request.summaryChat = "none" THEN {} ELSE {"summary"})

ReadOutside ==
  /\ SessionStep
  /\ session.active # NoTurn /\ ~session.active.outside
  /\ session.active.kind = "chat"
  /\ session' = [session EXCEPT !.active.outside = TRUE]

Close(request, status) ==
  LET labels == CurrentText(request) \cup
                (IF status = "completed" THEN {"tool output", "agent words"} ELSE {})
  IN IF request.scope.chat \in OwnerChats /\ request.kind \in OtherChatText
          /\ Broken # "owner-reuse-mixed"
     THEN [session EXCEPT !.active = NoTurn]
     ELSE [session EXCEPT !.slots[ThreadFor(request.scope.chat)] =
       [status |-> status, scope |-> request.scope, tools |-> request.tools,
        outsideMarked |-> request.outside \/ (request.carried /\ Previous(request.scope.chat).outsideMarked),
        approved |-> request.kind = "approved draft", labels |-> labels,
        privateText |-> (IF request.scope.seat = "owner" THEN {OwnerText(request.scope.chat)} ELSE {})
          \cup (IF request.carried THEN Previous(request.scope.chat).privateText ELSE {}),
        heat |-> "warm", summarized |-> FALSE],
       !.active = NoTurn]

CompleteSession ==
  /\ SessionStep
  /\ session.active # NoTurn
  /\ LET request == session.active
         retained == IF request.carried THEN Previous(request.scope.chat).privateText ELSE {}
     IN session' = [Close(request, "completed") EXCEPT !.disclosedPrivate =
          session.disclosedPrivate \/ (retained # {} /\ ~(Scope(request.scope.chat).readers \subseteq {"Rhea"}))]

AbortSession ==
  /\ SessionStep
  /\ session.active # NoTurn
  /\ session' = Close(session.active, "aborted")

InterruptIn(chat) ==
  IF session.active.scope.chat = chat THEN Close(session.active, "aborted") ELSE session

JoinSessionChat ==
  /\ SessionStep
  /\ session.joinedChat = "none"
  /\ \E chat \in {"owner chat", "room A", "private group", "team room"} :
       /\ (Previous(chat) # NoTranscript \/ session.active.scope.chat = chat)
       /\ session' = [InterruptIn(chat) EXCEPT !.joinedChat = chat]

(* This private group has a former co-owner. Returning their membership grants a view
   immediately; the join side effects must happen even without a new invitation to this chat. *)
ReturnSessionReader ==
  /\ SessionStep
  /\ session.joinedChat = "none"
  /\ session.active.scope.chat = "private group" /\ session.active.carried
  /\ LET onReturn == IF Broken = "return-without-abort" THEN session ELSE InterruptIn("private group")
     IN session' = [onReturn EXCEPT !.joinedChat = "private group"]

DemoteSessionReader ==
  /\ SessionStep
  /\ ~session.demoted
  /\ \E chat \in {"room A", "co-owner chat"} :
       /\ (Previous(chat) # NoTranscript \/ session.active.scope.chat = chat)
       /\ session' = [InterruptIn(chat) EXCEPT !.demoted = TRUE]

WidenSessionVisibility ==
  /\ SessionStep
  /\ ~session.widened /\ session.active = NoTurn
  /\ Previous("room A").status = "completed"
  /\ session' = [session EXCEPT !.widened = TRUE]

(* A host restart leaves these completed SQLite slots unchanged. *)
SessionOnlyToEntitled ==
  IF ~session.checking THEN TRUE
  ELSE LET request == session.active
           prior == Previous(request.scope.chat)
       IN /\ ~session.disclosedPrivate
          /\ OldOutsideRule =>
               \A chat \in Chats : Previous(chat).summarized => ~Previous(chat).outsideMarked
          /\ request.summaryChat # "none" =>
               /\ request.summaryChat = request.scope.chat
               /\ request.scope = prior.scope
               /\ prior.summarized
          /\ request.carried =>
               /\ \A piece \in prior.privateText :
                      /\ piece[2] = request.scope.chat
                      /\ request.scope.readers \subseteq {"Rhea"}
               /\ prior.heat # "cold large"
               /\ prior.status # "aborted"
               /\ \A label \in prior.labels :
                    /\ label \notin (IF OldOutsideRule THEN {"outside"} ELSE {}) \cup OtherChatText
                    /\ request.scope.chat = prior.scope.chat
                    /\ request.scope.readers \subseteq prior.scope.readers
                    /\ request.scope.view = prior.scope.view
                    /\ request.scope.seat = prior.scope.seat
                    /\ request.scope.roles = prior.scope.roles
                    /\ request.scope.visibility = prior.scope.visibility
                    /\ request.tools = prior.tools

Init == ReplyInit /\ session \in {ReplyBranch, SessionInit}
Next ==
  \/ \E m \in Msgs : PersonSends(m) \/ TriggerFires(m) \/ Steer(m) \/ Hear(m) \/ PersonRetries(m)
  \/ Claim \/ LeadWrites \/ LeadSends \/ LeadShows \/ LeadKeepsPromise \/ LeadThinks
  \/ PageOwed
  \/ LeadNudgesAsker \/ LeadWorks \/ TerminalDiagnostic
  \/ FloorCloses \/ SomeoneJoins \/ JoinStops \/ MadeMember \/ PersonStops \/ StopTooLate
  \/ Skip \/ RunEnds \/ ReplyHeldBack
  \/ Nudge \/ RunCompletes \/ ReactionCompletes \/ RunFails \/ RunStopped \/ Restart
  \/ ClaimSession \/ ReadOutside \/ CompleteSession \/ AbortSession
  \/ JoinSessionChat \/ ReturnSessionReader \/ DemoteSessionReader \/ WidenSessionVisibility \/ AgeOwnerSession \/ CompactOwnerSession

Fair == WF_replyVars(Claim) /\ WF_replyVars(RunEnds)
        /\ WF_replyVars(Nudge)
        /\ WF_replyVars(RunCompletes \/ RunFails \/ RunStopped)

Spec == Init /\ [][Next]_vars /\ Fair

------------------------------------------------------------------------------------------------
\* One reply group or one plain line per message: a group of bubbles counts once.
NeverTwo == \A m \in Msgs : replies[m] + fails[m] <= 1
\* Words a turn wrote and then closed with avalon_skip stay in its journal.
SkippedWordsPrivate == \A m \in Msgs : letGo[m] => replies[m] = 0
\* The one exception to a single answer: a short line naming what the reply promised and a later
\* failure left undone, at most once, and only after a reply.
NoteOnlyForBrokenPromise == \A m \in Msgs : notes[m] <= 1 /\ (notes[m] = 1 => replies[m] = 1)
NeverReasoning == ~thought
NeverDiagnostic == ~diagnostic
RelayLands == ~lost
\* A turn that ended without the words a message waited for asked the lead for them once: a
\* thinking-only end, and a chart or file with no line beside it.
\* A reply Avalon held back for a join is told so in the chat instead (`heldBack`), a message
\* its person stopped wanted nothing more (`stopped`), and one that needed no answer was let go.
LetGoQuietly(m) == letGo[m] /\ QuietMsg(m)
AskedBeforeSilence ==
  \A m \in Msgs : (ev[m] = "done" /\ ~answered[m] /\ ~heldBack[m] /\ ~stopped[m]
                   /\ ~LetGoQuietly(m) /\ ~TrigMsg(m)) => asked[m]
\* A message whose reply a join held back moves to a fresh wake-up at most once.
MovedOnce == \A m \in Msgs : moves[m] <= 1
\* Nothing posts to the chat a private prompt was built for once someone else can read it.
NeverToOldAudience == ~toOld
\* Only avalon_send speaks. Words outside a tool never post as the answer; they show, under a line
\* that says they weren't sent, only to someone still waiting after the lead was asked to send them.
OnlySendsSpeak == ~plain
\* A reply group shows whole or not at all, whatever restarts.
AllOrNone == ~partial
\* After a person's Stop, nothing that run wrote for their message ever posts. A Stop that came
\* after the run had completed is taken back and is no Stop (`StopTooLate`).
StopPostsNothing == ~stopPosted
\* A reply group rings (push, unread) at most once: bubble 1, or none for a quiet one.
OneRing == ~twoRings
\* A chart or file asked for its line stands as the answer when none comes; a message its
\* person stopped ends with their own Stop; another agent's answer that needed no
\* answer ends with the agent's avalon_skip, and nothing else may.
EveryMessageAnswered ==
  \A m \in Msgs : ev[m] # "none" ~> (replies[m] + fails[m] >= 1 \/ (shown[m] /\ asked[m])
                                     \/ stopped[m] \/ (ev[m] = "done" /\ LetGoQuietly(m))
                                     \/ (ev[m] \in {"done", "failed"} /\ TrigMsg(m)))
\* A turn that ends without the send it owes, or with words it never sent, is asked once.
NudgeOnce == nudges <= 1
\* What a turn already did elsewhere is never done again by running it again.
DoneOnce == ~redone
\* A post a turn was sent back once for its page still goes, by the agent's next send or, once
\* the run ends, as first written; only a Stop or a join ends it first.
PageOwedPosts == (pageOwed # {} /\ ended \in {"completed", "failed"} /\ ~joined) => sent
LineClears == presence = "on" ~> presence = "off"
=============================================================================
