---------------------------- MODULE Reply ----------------------------
(* One person's chat with a lead: their messages, the wake-ups that answer them, the reply, the
   failure lines, a relay or nudge the lead sends them mid-turn, "Working…", Stop, and restarts.
   Each action names the code it stands for (paths under apps/server/src/avalon). The reply is the
   text the lead writes, wherever it falls among its tool calls. The bridge holds it while the run
   works and posts it once the run has ended, as one group of bubbles in one transaction. *)
EXTENDS Naturals

CONSTANTS Broken, Msgs, PerChat,
  Wide,      \* the larger bound: any second join, a restart and a Try again both, three tries
  OutsideEndsCarry, \* the host's old rule (avalonSessionOutsideEndsCarry): outside text ends a session
  Quiet,     \* messages that may go unanswered: another agent's answer
             \* coming back, a message this agent handed off (AvalonReplyBridge quietAllowed)
  Triggers   \* events that may arrive from a trigger instead (a check-in, GitHub, a pulse fact):
             \* reply/turnVoice.ts startedBy reads no person's act among them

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
  asked,     \* the turn's end asked the lead once for the words it owed (rescue or caption)
  twice,     \* the person read the same answer twice in one reply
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
  held,      \* reply text the lead wrote for the message this wake-up, held, not yet posted
  ended,     \* how the wake-up's run ended: "no" (still working), "completed", "failed",
             \* "interrupted" (a person's Stop); completion runs after it
  stopping,  \* the messages a person's Stop on the running wake-up ended (AvalonStop.interrupt)
  sent,      \* an avalon_send succeeded this wake-up: the turn's one message
  stopped,   \* the person's Stop ended the message (AvalonStop marked its event done)
  stopPosted, \* reply text was posted for a message its person had stopped
  partial,   \* part of a reply group showed in the chat without the rest
  twoRings,  \* one reply group rang (pushed or counted unread) more than once
  early,     \* reply text posted while the run was still working
  letGo,     \* an accepted avalon_skip ended the turn with nothing posted for the message
  trig,      \* the Triggers event arrived from a trigger, not from the person
  voice,     \* the wake-up's voice as it started (Wake.startingVoice): "send" when it claimed only
             \* triggers with avalonTriggerSendOnly on, so only avalon_send reaches anyone; else "text"
  nudges,    \* follow-ups this wake-up sent for unsent text (turnVoice.ts followUpFor "nudge")
  plain,     \* a triggered turn's plain text reached the chat in send voice
  pageOwed,  \* the slots a send sent back for its page would answer (`pageAsked`), or {}
  session

audience == <<joined, joins, noticed, aborted, moves, heldBack, toOld, demoted>>
turn == <<held, ended, stopping, sent, voice, nudges, pageOwed>>
marks == <<stopped, stopPosted, partial, twoRings, early, letGo, trig, plain>>
replyVars == <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
          worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn, marks>>

vars == <<replyVars, session>>

ReplyStep == ~session.checking /\ UNCHANGED session
SessionStep == session.checking /\ UNCHANGED replyVars

Claimed == {m \in Msgs : ev[m] = "claimed"}
TrigMsg(m) == m \in Triggers /\ trig
QuietMsg(m) == m \in Quiet /\ ~TrigMsg(m)
\* Held text no group has posted yet: what the flush at the run's end owes the chat.
Pending == {m \in Msgs : held[m] /\ ~covered[m]}
(* AvalonReplyBridge.flushReplies drops the slot a send-voice wake-up started with (`startingVoice`),
   and any slot covered by a genuine silent skip (`no completed answer to retain`, notice or
   quietAllowed): its text is journalled "Not sent". The variant posts trigger text, as plain text
   did before the switch. A failed run gets no nudge, so what it had written posts (`failed`),
   unless it had skipped. *)
\* The old global cutoff also silenced a different slot heard after a skip.
LostAfterSkip(m) == Broken = "skip-loses-later" /\ voice = "send" /\ ~TrigMsg(m) /\ held[m] /\ ~letGo[m]
                    /\ (\E k \in Claimed : letGo[k])
\* A queued delivery doesn't make a notice into a request. The broken lane treats
\* a private draft as a finished answer when a question is on its way to the agent.
Dispatched == Claimed \cup {m \in Msgs : ev[m] = "steering"}
ReplyLane == IF Broken = "pending-leaks-draft" THEN Dispatched ELSE Claimed
OwesWords == \E m \in ReplyLane : ~TrigMsg(m) /\ ~QuietMsg(m)
Dropped(end) == {m \in Msgs : ~(letGo[m] /\ OwesWords /\ ReplyLane # Claimed)
                             /\ ((TrigMsg(m) /\ voice = "send" /\ Broken # "trigger-text-posts"
                               /\ (end # "failed" \/ letGo[m]))
                             \/ ((QuietMsg(m) \/ TrigMsg(m)) /\ letGo[m]) \/ LostAfterSkip(m))}
UnpostedAt(end) == Pending \ Dropped(end)
Unposted == UnpostedAt(ended)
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
  /\ shown = [m \in Msgs |-> FALSE] /\ asked = [m \in Msgs |-> FALSE] /\ twice = FALSE
  /\ diagnostic = FALSE
  /\ joined = FALSE /\ joins = 0 /\ noticed = FALSE /\ aborted = FALSE
  /\ moves = [m \in Msgs |-> 0] /\ heldBack = [m \in Msgs |-> FALSE] /\ toOld = FALSE
  /\ demoted = FALSE
  /\ held = [m \in Msgs |-> FALSE] /\ ended = "no" /\ stopping = {} /\ sent = FALSE
  /\ stopped = [m \in Msgs |-> FALSE] /\ stopPosted = FALSE /\ partial = FALSE
  /\ twoRings = FALSE /\ early = FALSE /\ letGo = [m \in Msgs |-> FALSE]
  /\ trig = FALSE /\ voice = "text" /\ nudges = 0 /\ plain = FALSE /\ pageOwed = {}

(* The wake-up is over: what lived in its memory goes with it. What only a running wake-up reads,
   and Claim sets afresh, is cleared too, so idle states that differ only in a finished turn's
   leftovers are one state; no step, rule or fairness condition reads it while idle. *)
TurnOver == held' = [m \in Msgs |-> FALSE] /\ ended' = "no" /\ stopping' = {} /\ sent' = FALSE
  /\ voice' = "text" /\ nudges' = 0 /\ pageOwed' = {}
  /\ covered' = [m \in Msgs |-> FALSE] /\ worked' = FALSE /\ promise' = "none"
  /\ joined' = FALSE /\ noticed' = FALSE /\ aborted' = FALSE
\* The part of the audience's record that outlives the wake-up.
lasting == <<joins, moves, heldBack, toOld, demoted>>

(* An event's new states. A settled event (done, failed, expired) is never claimed again, so its
   attempt count is never read again: it is cleared, which merges states that differ only there. *)
Returned(m) == IF ev[m] = "steering" THEN [tries[m] EXCEPT !.alone = TRUE] ELSE tries[m]
Ev(e) == ev' = e /\ tries' = [m \in Msgs |-> IF e[m] = "queued" THEN Returned(m)
                               ELSE IF e[m] \in {"steering", "claimed"} THEN tries[m] ELSE Fresh]

(* chat/AvalonChatService.ts sendClaimed → floor.open; lead/ChatWake.ts enqueues the wake event. *)
PersonSends(m) ==
  /\ ReplyStep
  /\ ev[m] = "none" /\ (IF m = 1 THEN TRUE ELSE ev[m - 1] # "none")
  /\ ev' = [ev EXCEPT ![m] = "queued"]
  /\ floor' = "open"
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn, marks>>

(* A trigger's event for the lead's own chat (a check-in, a GitHub event, a pulse fact), queued
   with no person's act and no floor (pulse/checkIn.ts, github/GitHubWatch.ts and the others). *)
TriggerFires(m) ==
  /\ ReplyStep
  /\ m \in Triggers /\ ev[m] = "none"
  /\ ev' = [ev EXCEPT ![m] = "queued"] /\ trig' = TRUE
  /\ UNCHANGED <<tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn,
                 stopped, stopPosted, partial, twoRings, early, letGo, plain>>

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
       \* replyLane.ts laneFor: voiceFor over the claimed tags, with the switch on (its default).
       /\ voice' = IF \A m \in take : TrigMsg(m) THEN "send" ELSE "text"
       /\ UNCHANGED <<tries, replies, answered, notes, fails, thought, lost, floor, restarts, retries, redone, twice, diagnostic,
                      joins, moves, heldBack, toOld, demoted, held, ended, stopping, sent, nudges, pageOwed,
                      stopped, stopPosted, partial, twoRings, early, trig, plain>>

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
                 worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic,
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
                 worked, floor, presence, restarts, retries, redone, twice, diagnostic, audience, held, ended, sent,
                 voice, nudges, pageOwed, stopped, stopPosted, partial, twoRings, early, trig, plain>>

(* reply/AvalonReplyBridge.ts decide: the lead's text is held by slot (`outcome: "held"`) and
   nothing posts; its streaming draft is gone too. isAnswer keeps Claude thinking items out (only
   the variant posts them). Held text is no visible work (DID_VISIBLE_WORK reads posted rows, tool
   calls and pending actions). The reply may promise a card or a hand-over later work has to do. *)
LeadWrites ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ \E m \in Claimed : ~covered[m] /\ ~held[m]
  /\ held' = [m \in Msgs |-> held[m] \/ (m \in Claimed /\ ~covered[m])]
  /\ promise' \in IF promise = "none" THEN {"none", "open"} ELSE {promise}
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, ended,
                 stopping, sent, voice, nudges, pageOwed, marks>>

(* lead/mcp/handlers.ts avalon_send → AvalonReplyBridge.send: the agent's own message is the turn's one
   message for every slot it covers: text held for them is journalled "Not sent" at the flush.
   A person's turn sends now; a trigger may send now, quietly or at the owner's next check-in.
   The model does not distinguish levels. In a send-voice wake-up it is the only way the
   trigger's words reach anyone. One transaction checks the person's Stop (`wasStopped`), posts or
   holds the message and writes the receipt (`avalon_lead_tool_calls`, its request hash and steer
   cutoff), so a Stop committed first refuses it and a retry or a resumed bridge returns the same
   message (`storedSend`). A slot steered in after it posts as its own. A second, different send
   is refused. A skip closes only its own slots. The gate withholds a send after a join. The model sends
   before visible work, with a steer in flight, or after the nudge; after a tool
   call it is the same step, as is the send after making the page a `PageOwed` asked for. The
   variant lets a send through after the Stop committed. *)
Sendable == {m \in Msgs : ~letGo[m] /\ ~covered[m] /\ (ev[m] = "claimed" \/
               (Broken = "send-after-stop" /\ Stopping /\ stopped[m] /\ ev[m] = "done"))}
LeadSends ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~joined /\ ~sent
  /\ ~worked \/ nudges > 0 \/ pageOwed # {} \/ (\E m \in Msgs : ev[m] = "steering")
  /\ ~Stopping \/ Broken = "send-after-stop"
  /\ Sendable # {}
  /\ replies' = [m \in Msgs |-> IF m \in Sendable THEN replies[m] + 1 ELSE replies[m]]
  /\ answered' = [m \in Msgs |-> answered[m] \/ m \in Sendable]
  \* The variant forgets the receipt, so the flush posts the text held beside the send.
  /\ covered' = IF Broken = "text-after-send" THEN covered
                ELSE [m \in Msgs |-> covered[m] \/ m \in Sendable]
  /\ worked' = TRUE /\ sent' = TRUE
  /\ twoRings' = (twoRings \/ Broken = "bubble-two-rings")
  /\ stopPosted' = (stopPosted \/ \E m \in Sendable : stopped[m])
  /\ UNCHANGED <<ev, tries, wake, promise, notes, fails, thought, nudged, lost, floor, presence,
                 restarts, retries, redone, shown, asked, twice, diagnostic, audience, held, ended, stopping, voice,
                 nudges, pageOwed, stopped, partial, early, letGo, trig, plain>>

(* AvalonReplyBridge.send, a schedule's text with no page (`SEND_REFUSALS` "page owed"): in a turn
   no person started, the first avalon_send with no page and no file is refused once, after the same
   Stop, receipt and skip checks, and its text is kept with the slots it would answer then
   (`pageAsked`: the steer boundary, ordinal, words said and parts). Nothing posts and nothing is
   answered. The agent may make the page and send again (`LeadSends`), the turn's one message, or
   end, and RunEnds sends the kept text as first written; an avalon_skip is refused while it waits.
   The model may send back any send-voice turn's first send; the code only a scheduled turn's,
   with no page yet and no failed avalon_visual. *)
PageOwed ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~joined /\ ~sent /\ (~worked \/ nudges > 0)
  /\ ~Stopping /\ voice = "send" /\ pageOwed = {}
  /\ \A m \in Claimed : ~letGo[m]
  /\ \E m \in Claimed : ~covered[m]
  /\ pageOwed' = {m \in Claimed : ~covered[m]}
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience,
                 held, ended, stopping, sent, voice, nudges, marks>>

(* After a tool call, the lead writes its answer again, word for word. flushReplies keeps each
   exact paragraph once per slot (classify.ts uniqueParagraphs); the variant posts it twice. *)
LeadRepeats ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ \E m \in Claimed : held[m]
  /\ twice' = (twice \/ Broken = "repeat-posted")
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, diagnostic, audience, turn,
                 marks>>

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
                 floor, presence, restarts, retries, redone, asked, twice, diagnostic, audience, turn, marks>>

(* The card that the reply promised is posted. *)
LeadKeepsPromise ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ promise = "open" /\ ~joined
  /\ promise' = "kept"
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, notes, fails, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn,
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
                 presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn, marks>>

(* AvalonReplyBridge.settle checks a failed run's final answer against its provider error
   (classify.ts isProviderErrorText). The diagnostic leaves no posted reply or answered mark. *)
TerminalDiagnostic ==
  /\ ReplyStep
  /\ wake = "running"
  /\ diagnostic' = (diagnostic \/ Broken = "diagnostic-posted")
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought,
                 nudged, lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, audience, turn,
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
                 restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn, marks>>

LeadWorks ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~worked /\ worked' = TRUE
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn,
                 marks>>

(* A newer human message elsewhere, or six agent turns, closes this floor run. Only a relay
   that went through the floor would read it, so only that variant closes it. *)
FloorCloses ==
  /\ ReplyStep
  /\ Broken = "relay-through-floor" /\ floor = "open" /\ floor' = "closed"
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience, turn,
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
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience,
                 held, ended, sent, voice, nudges, pageOwed, stopPosted, partial, twoRings, early,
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
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice,
                 diagnostic, audience, held, ended, sent, voice, nudges, pageOwed, stopPosted,
                 partial, twoRings, early, letGo, trig, plain>>

(* lead/mcp/handlers.ts avalon_skip → AvalonReplyBridge.skip: the agent ends its turn with nothing to
   send, its note kept in its journal only. Accepted when every message the wake-up claimed may go
   unanswered (`quietAllowed`) or already has held text (`replyBoundary`), which still posts at the
   end; then `answered` counts the skip and `complete` asks no rescue. Refused ("someone here is
   waiting on your answer") it changes nothing: the turn goes on, and its reply posts as usual. The
   variant accepts it, and counts it as the answer, for a message owed words. *)
(* On a quiet or trigger slot it is accepted and persisted as a silent skip receipt, dropping
   held text before and after the call (`no completed answer to retain`). After an accepted send it
   changes nothing. After a person's Stop it is refused. While a send sent back for its page waits
   (`PageOwed`) it is refused ("page owed"); the variant accepts it, and the kept text is dropped
   with it. *)
LetsGo(m) == ~covered[m] /\ (~held[m] \/ QuietMsg(m) \/ TrigMsg(m))
Skip ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no" /\ ~sent /\ ~Stopping
  /\ pageOwed = {} \/ Broken = "skip-drops-page"
  \* Exercise the old cutoff specifically when a dispatch is already in flight.
  /\ Broken # "pending-leaks-draft" \/ (OwesWords /\ ReplyLane # Claimed /\ (\E m \in Claimed : held[m]))
  /\ Broken # "skip-loses-later" \/ (\E m \in Msgs : ev[m] = "steering")
  /\ \E m \in Claimed : LetsGo(m) /\ ~letGo[m]
  /\ \A m \in Claimed : QuietMsg(m) \/ TrigMsg(m) \/ held[m] \/ covered[m]
                         \/ Broken = "skip-silences"
  /\ letGo' = [m \in Msgs |-> letGo[m] \/ (m \in Claimed /\ LetsGo(m))]
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience,
                 turn, stopped, stopPosted, partial, twoRings, early, trig, plain>>

(* AvalonReplyBridge.complete → flushReplies, after a completed or failed run: each slot's held
   text, joined, its exact repeats gone, split by avalonReplyBubbles (or into parts past 16,000
   characters), posts through one AvalonLevelGate.postReply: every row, the floor grant, the figures
   and replied_at (`repliedBy`) in one transaction, published after commit. Bubble 1 rings as the
   reply's level says; bubbles 2..N are `silent`. Bubble 1 keeps the slot's key and the rest take
   `~b2`.., so a retried flush finds its rows. A refused bubble rolls the group back
   (ReplyHeldBack after a join). Slots post in order, each its own transaction; the model posts
   them in one step, as nothing else it counts happens between them. *)
\* K: the slots of a send that was sent back for its page and goes now (RunEnds), not reply text.
PostsWith(P, K, mid, end) ==
  /\ toOld' = (toOld \/ (joined /\ P \cup K # {}))
  /\ replies' = [m \in Msgs |-> IF m \in P \cup K THEN replies[m] + 1 ELSE replies[m]]
  /\ answered' = [m \in Msgs |-> answered[m] \/ m \in P \cup K]
  /\ covered' = [m \in Msgs |-> covered[m] \/ m \in P \cup K]
  /\ worked' = (worked \/ P \cup K # {})
  /\ stopPosted' = (stopPosted \/ \E m \in P \cup K : stopped[m])
  /\ early' = (early \/ (P # {} /\ mid))
  \* The variant posts bubble 1 on its own commit, before the rest of the group.
  /\ partial' = (partial \/ (P # {} /\ Broken = "bubble-first"))
  /\ twoRings' = (twoRings \/ (P \cup K # {} /\ Broken = "bubble-two-rings"))
  /\ plain' = (plain \/ (end # "failed" /\ \E m \in P : TrigMsg(m) /\ voice = "send"))
Posts(P, mid) == PostsWith(P, {}, mid, ended)

\* After the join, LevelGate's destination is "moved" (or "aborted"): see ReplyHeldBack.
PostableAt(end) == IF ~joined \/ Broken = "reply-after-join" THEN UnpostedAt(end) ELSE {}
Postable == PostableAt(ended)

(* The wake-up's run ends: completed, failed or timed out, and the flush posts what it held; or,
   after a Stop, interrupted, and nothing posts (WakeupRunner: `status`,
   `stopped: status === "interrupted"`). A send sent back for its page with nothing sent since
   goes first, as the agent first wrote it (`complete`'s `unanswered` → `send(asked)`): its kept
   steer boundary and ordinal mark what it answers, the flush then posts nothing held for those
   slots, and it is the turn's one send, so no nudge follows. Not after a skip (`skipped`) or a
   join (the gate withholds it). *)
RunEnds ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "no"
  /\ IF Stopping
       THEN ended' = "interrupted" /\ Posts({}, FALSE) /\ UNCHANGED sent
       ELSE LET K == IF ~sent /\ ~joined /\ ~(\E m \in Claimed : letGo[m]) THEN pageOwed ELSE {}
            IN /\ ended' \in {"completed", "failed"}
               /\ PostsWith(PostableAt(ended') \ K, K, FALSE, ended')
               /\ sent' = (sent \/ K # {})
  /\ UNCHANGED <<ev, tries, stopped, stopping, wake, promise, notes, fails, thought, nudged, lost, floor, presence,
                 restarts, retries, redone, shown, asked, twice, diagnostic, joined, joins, noticed,
                 aborted, moves, heldBack, demoted, held, voice, nudges, pageOwed, letGo, trig>>

(* The flush again, for held text RunEnds left: after a resumed restart (only the variant forgets
   what it posted), mid-turn (variant `posts-mid-turn`), or after a Stop (`stop-flushes`). *)
Flush ==
  /\ ReplyStep
  /\ wake = "running" /\ Postable # {}
  /\ \/ ended \in {"completed", "failed"}
     \/ Broken = "posts-mid-turn" /\ ended = "no"
     \/ Broken = "stop-flushes" /\ ended = "interrupted"
  /\ Posts(Postable, ended = "no")
  /\ UNCHANGED <<ev, tries, wake, promise, notes, fails, thought, nudged, lost, floor, presence,
                 restarts, retries, redone, shown, asked, twice, diagnostic, joined, joins, noticed, aborted, moves,
                 heldBack, demoted, turn, stopped, letGo, trig>>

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
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic,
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
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic,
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
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, joins,
                 noticed, moves, heldBack, toOld, turn, marks>>

(* reply/AvalonReplyBridge.ts flushReplies → refusedReply: the held reply is withheld for the join
   (`moved`), first time this wake-up. lead/AvalonEventQueue.ts requeueForAudience, in one
   transaction: a turn that did nothing visible (DID_VISIBLE_WORK, the model's `worked`) and whose
   claimed events carry no `_audienceMoved` is marked aborted and its events flagged; `finish` then
   hands them to a fresh wake-up. Otherwise the chat hears one line ("didn't reply" / "didn't
   finish its reply"), and in the same transaction AvalonEventQueue.endLostToJoin marks done the
   turn's claimed asks in the chat with no replied_at, so no failed run, retry or restart answers
   or tells them again. Either way `complete` says nothing more (movedNoticed). An aborted turn
   says nothing here. *)
ReplyHeldBack ==
  /\ ReplyStep
  /\ wake = "running" /\ ended \in {"completed", "failed"}
  /\ joined /\ ~noticed /\ ~aborted /\ Unposted # {}
  /\ noticed' = TRUE
  /\ IF (~worked \/ Broken = "requeue-after-work")
        /\ (\A m \in Claimed : moves[m] = 0 \/ Broken = "requeue-again")
       THEN /\ aborted' = TRUE
            /\ moves' = [m \in Msgs |-> IF m \in Claimed THEN moves[m] + 1 ELSE moves[m]]
            /\ UNCHANGED <<ev, tries, fails, heldBack>>
       \* A trigger's event asked nothing in the chat: no line for it, and `finish` ends it.
       ELSE /\ fails' = [m \in Msgs |-> IF m \in Owed /\ ~TrigMsg(m) THEN fails[m] + 1 ELSE fails[m]]
            /\ heldBack' = [m \in Msgs |-> heldBack[m] \/ m \in Owed]
            /\ Ev([m \in Msgs |-> IF m \in Claimed /\ ~TrigMsg(m) /\ ~answered[m]
                                        /\ Broken # "line-not-ended"
                                     THEN "done" ELSE ev[m]])
            /\ UNCHANGED <<aborted, moves>>
  /\ UNCHANGED <<wake, covered, replies, answered, promise, notes, thought, nudged, lost,
                 worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, joined, joins,
                 toOld, demoted, turn, marks>>

(* AvalonEventQueue.finish, first branch: an aborted wake-up is released, its claimed events with
   replied_at are done and the rest go back to the queue, no attempt spent and nothing posted
   (WakeupRunner.finishWakeup gets no outcome). The flag stays in each event's stored data.
   `aborted-requeues-replied` requeues a replied one too (the code before `cb67994eb4`); so does
   `requeue-after-work`, whose early requeue after a posted reply this step now also undoes. *)
\* Only confirmed steers join Claimed. Work done for another request cannot close an unheard one.
Return(m) == IF ev[m] = "steering" THEN "queued" ELSE ev[m]
Requeued == [m \in Msgs |-> IF m \in Claimed
                            THEN IF answered[m]
                                    /\ Broken \notin {"aborted-requeues-replied", "requeue-after-work"}
                                 THEN "done" ELSE "queued"
                            ELSE Return(m)]

Ended == [m \in Msgs |-> IF m \in Claimed \/ (Broken = "finish-unheard" /\ ev[m] = "steering"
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

\* The flush is done: every held slot posted, or was withheld for the join and handled.
Flushed == Unposted = {} \/ (joined /\ (noticed \/ aborted))

(* AvalonReplyBridge.complete, after the flush, for a completed run: a message still owed words gets
   one turn asking for them (RESCUE_PROMPT, or CAPTION_PROMPT for one that only got a chart or
   file), whose text posts the same way, then "{Lead} didn't reply." when none came, except under
   a chart or file, which stands. One an accepted avalon_skip let go is owed nothing (`answered`
   reads the skip). Events done (AvalonEventQueue.finish). settleLine clears the line. The variant
   ends without asking. *)
Due == {m \in Owed : ~letGo[m] /\ ~TrigMsg(m) /\ ~LostAfterSkip(m)}

(* AvalonReplyBridge.complete, a send-voice turn that ended with text after its last tool, no send and
   no avalon_skip: one queued follow-up in the same thread (`rescue(…, "nudge")`, NUDGE_PROMPT), whose
   adopted run (`nudgeMessageId`, AvalonIdentity.isAdoptedRunMessage) may send, skip or write again;
   whatever follows stands. Only a completed run, never an empty ending, never once a person's act
   joined the turn. A recovered nudge run is recognized (`settle` → `nudged`), not sent again. The
   variant asks again after the first. *)
NudgeDue ==
  /\ voice = "send" /\ ~sent /\ ~Stopping /\ ~aborted /\ ~noticed
  /\ nudges < (IF Broken = "nudge-loops" THEN 2 ELSE 1)
  /\ Claimed # {} /\ \A m \in Claimed : TrigMsg(m)
  /\ \E m \in Claimed : held[m] /\ ~covered[m] /\ ~letGo[m]
Nudge ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ Flushed /\ NudgeDue
  /\ ended' = "no" /\ nudges' = nudges + 1
  /\ UNCHANGED <<ev, tries, wake, covered, replies, answered, promise, notes, fails, thought, nudged,
                 lost, worked, floor, presence, restarts, retries, redone, shown, asked, twice, diagnostic, audience,
                 held, stopping, sent, voice, pageOwed, marks>>

RunCompletes ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ Flushed /\ ~NudgeDue
  /\ IF noticed \/ aborted
       \* A held-back reply, or a turn aborted for its audience (WakeupRunner skips `complete`
       \* for it, and its every post goes nowhere): no rescue, no other line.
       THEN /\ IF aborted THEN CutOff(Requeued) ELSE Ev(Ended) /\ UNCHANGED <<fails, redone>>
            /\ UNCHANGED <<asked, replies, answered>>
       ELSE /\ asked' = [m \in Msgs |-> asked[m] \/ (m \in Due /\ Broken # "no-rescue")]
            /\ \/ /\ replies' = [m \in Msgs |-> IF m \in Due THEN replies[m] + 1 ELSE replies[m]]
                  /\ answered' = [m \in Msgs |-> answered[m] \/ m \in Due]
                  /\ UNCHANGED fails
               \/ /\ fails' = [m \in Msgs |-> IF m \in Due /\ ~shown[m] THEN fails[m] + 1 ELSE fails[m]]
                  /\ UNCHANGED <<replies, answered>>
            /\ Ev(Ended)
            /\ UNCHANGED redone
  /\ wake' = "idle"
  /\ presence' = IF Broken = "line-stays" THEN presence ELSE "off"
  /\ TurnOver
  /\ UNCHANGED <<notes, thought, nudged, lost, floor, restarts, retries, shown, twice, diagnostic, lasting,
                 marks>>

(* A reaction answers the original batch. The model abstracts it as a nonempty subset of
   the claim; any other messages are human steers, queued again without spending a try. *)
ReactionCompletes ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "completed" /\ ~joined /\ ~aborted /\ ~noticed /\ ~sent
  /\ Claimed # {} /\ \A m \in Claimed : ~held[m] /\ ~covered[m] /\ ~shown[m]
  /\ \E batch \in (SUBSET Claimed) \ {{}} :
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
                 twice, diagnostic, lasting, marks>>

(* The final line is stored in the step that ends its messages (WakeupRunner.finishWakeup). The
   variant stores it after, so a restart between the two loses it. *)
Tell(who) ==
  \/ /\ fails' = [m \in Msgs |-> IF m \in who THEN fails[m] + 1 ELSE fails[m]]
     /\ UNCHANGED restarts
  \/ /\ Broken = "fail-then-tell" /\ restarts < 1 /\ who # {}
     /\ restarts' = restarts + 1 /\ UNCHANGED fails

(* WakeupRunner.finishWakeup after a failed or timed-out run, once the flush posted what it held
   (`rescue: false`, so no rescue): something visible → each message with its reply posted is
   done, the others failed with "{Lead} stopped partway." (AvalonEventQueue.finish `stranded` /
   `replied`). With every message replied, a line follows only for what the reply promised and
   the turn left undone (AvalonReplyBridge.failed "replied": missingCard); otherwise it
   is only logged. Nothing visible → retried with "trying again" (not final), and the last try
   fails with "won't try again on its own." An aborted wake-up goes back to the queue first, as in
   RunCompletes. *)
RunFails ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "failed" /\ Flushed
  /\ IF aborted
       THEN CutOff(Requeued) /\ UNCHANGED <<notes, restarts>>
     ELSE IF Claimed # {} /\ (\A m \in Claimed : letGo[m])
       THEN Ev(Ended) /\ UNCHANGED <<fails, notes, redone, restarts>>
     ELSE IF worked
       THEN LET mark(m) == answered[m] /\ Broken # "partway-after-reply"
                stranded == {m \in Claimed : ~mark(m)}
            IN /\ Ev([m \in Msgs |-> IF m \in Claimed THEN IF mark(m) THEN "done" ELSE "failed"
                                         ELSE Return(m)])
               /\ Tell(stranded)
               /\ notes' = [m \in Msgs |-> IF stranded = {} /\ m \in Claimed /\ promise = "open"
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
  /\ UNCHANGED <<replies, answered, thought, nudged, lost, floor, retries, shown, asked, twice,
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
                 floor, presence, restarts, redone, shown, asked, twice, diagnostic, audience, turn,
                 marks>>

(* The run a person stopped ends interrupted: complete(stopped) journals each held slot "Not sent"
   and drops it, before any page, figure, promise, rescue or follow-up; `finish` marks what is
   still claimed done (`interrupted`), never retried or told as failed. The variant posts instead
   (Flush). An aborted wake-up skips `complete` and goes back to the queue, as in RunCompletes. *)
RunStopped ==
  /\ ReplyStep
  /\ wake = "running" /\ ended = "interrupted"
  /\ Broken = "stop-flushes" => Flushed
  /\ IF aborted THEN CutOff(Requeued) ELSE Ev(Ended) /\ UNCHANGED <<fails, redone>>
  /\ wake' = "idle"
  /\ presence' = IF Broken = "line-stays" THEN presence ELSE "off"
  /\ TurnOver
  /\ UNCHANGED <<replies, answered, notes, thought, nudged, lost, floor, restarts, retries, shown,
                 asked, twice, diagnostic, lasting, marks>>

(* Avalon shuts down mid-turn. Run gone: WakeupRunner.cleanup(interrupted) →
   AvalonEventQueue.requeueUnfinished marks done the claimed events whose reply posted (replied_at)
   and puts the rest back; the line and the held text live in memory and are gone. Run still in
   the thread: start-up recovery begins the bridge again and waits on it (WakeupRunner recovery,
   `bridge.begin`, `wait`); `settle` rebuilds the held text from the projection, and the flush
   posts no group twice: `saidBodies` drops what this wake-up stored and a re-sent key returns
   its stored row (`findClientMessage`). The variant re-posts. Resuming before the run ended is
   the same turn going on, so the model resumes only after it. A send's receipt is stored with it,
   so a resumed wake-up after a send still holds it (`sentThrough`). *)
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
        \* The receipt is read back (`storedSend`); the variant forgets it, so the flush posts the
        \* text held beside the send.
        /\ covered' = IF Broken = "requeue-reposts" \/ (Broken = "send-forgotten-on-restart" /\ sent)
                      THEN [m \in Msgs |-> FALSE] ELSE covered
        /\ sent' = (sent /\ Broken # "send-forgotten-on-restart")
        /\ UNCHANGED <<ev, tries, wake, presence, held, ended, stopping, voice, nudges, pageOwed, worked, promise,
                       joined, noticed, aborted, fails, redone>>
  /\ UNCHANGED <<replies, answered, notes, thought, nudged, lost, floor, retries, shown, asked, twice,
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
  \/ Claim \/ LeadWrites \/ LeadSends \/ LeadRepeats \/ LeadShows \/ LeadKeepsPromise \/ LeadThinks
  \/ PageOwed
  \/ LeadNudgesAsker \/ LeadWorks \/ TerminalDiagnostic
  \/ FloorCloses \/ SomeoneJoins \/ JoinStops \/ MadeMember \/ PersonStops \/ StopTooLate
  \/ Skip \/ RunEnds \/ Flush \/ ReplyHeldBack
  \/ Nudge \/ RunCompletes \/ ReactionCompletes \/ RunFails \/ RunStopped \/ Restart
  \/ ClaimSession \/ ReadOutside \/ CompleteSession \/ AbortSession
  \/ JoinSessionChat \/ ReturnSessionReader \/ DemoteSessionReader \/ WidenSessionVisibility \/ AgeOwnerSession \/ CompactOwnerSession

Fair == WF_replyVars(Claim) /\ WF_replyVars(RunEnds) /\ WF_replyVars(Flush) /\ WF_replyVars(ReplyHeldBack)
        /\ WF_replyVars(Nudge)
        /\ WF_replyVars(RunCompletes \/ RunFails \/ RunStopped)

Spec == Init /\ [][Next]_vars /\ Fair

------------------------------------------------------------------------------------------------
\* One reply group or one plain line per message: a group of bubbles counts once.
SkippedDraftPrivate == \A m \in Msgs : held[m] /\ letGo[m] => replies[m] = 0
NeverTwo == \A m \in Msgs : replies[m] + fails[m] <= 1
\* The one exception to a single answer: a short line naming what the reply promised and a later
\* failure left undone, at most once, and only after a reply.
NoteOnlyForBrokenPromise == \A m \in Msgs : notes[m] <= 1 /\ (notes[m] = 1 => replies[m] = 1)
NeverReasoning == ~thought
NeverDiagnostic == ~diagnostic
\* The reply says its answer once, even when the lead writes it again after a tool call.
SaidOnce == ~twice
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
\* Reply text posts only once the run has ended; a send is the agent's own message and posts then.
HeldToTheEnd == ~early
\* A reply group shows whole or not at all, whatever restarts.
AllOrNone == ~partial
\* After a person's Stop, nothing that run held for their message ever posts. A Stop that came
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
\* A turn a trigger started speaks only through avalon_send: its plain text never posts, unless its
\* run failed, when what it had written stands in for the nudge it can't be given.
TriggerOnlySends == ~plain
\* A send-voice turn that wrote and didn't send is asked once, and never again.
NudgeOnce == nudges <= 1
\* What a turn already did elsewhere is never done again by running it again.
DoneOnce == ~redone
\* A post a turn was sent back once for its page still goes, by the agent's next send or, once
\* the run ends, as first written; only a Stop or a join ends it first.
PageOwedPosts == (pageOwed # {} /\ ended \in {"completed", "failed"} /\ ~joined) => sent
LineClears == presence = "on" ~> presence = "off"
=============================================================================
