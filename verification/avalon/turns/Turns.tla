------------------------------- MODULE Turns -------------------------------
(* One agent and several people at once. Ana writes twice in her direct chat, Ben and Cam once each
   in theirs; background work answers in Ana's chat and in a chat nobody writes in. Each action
   names the code under apps/server/src/avalon/lead/ it models. *)
EXTENDS Integers, FiniteSets

CONSTANTS Broken, MaxPeople, MaxCrashes

Slots == 1..5
Chats == {"ana", "ben", "cam", "home"}
People == {"ana1", "ana2", "ben1", "cam1"}
Background == {"checkAna", "checkHome"}
Work == People \cup Background
Acting == {"checkAna"}   \* what changes something outside: one, to keep the model small
ChatOf == [w \in Work |->
  CASE w \in {"ana1", "ana2", "checkAna"} -> "ana" [] w = "ben1" -> "ben"
    [] w = "cam1" -> "cam" [] OTHER -> "home"]

VARIABLES
  st,        \* [Work -> "new" | "queued" | "claimed" | "done"], avalon_events.state
  turn,      \* [Slots -> [chat, works, acted, shown]], running avalon_wakeups; shown is replied_at IS NOT NULL
  gave,      \* [Work -> 0..2], times it stepped aside (`_gaveWay`)
  shows,     \* [Work -> 0..2], times something visible was done for it
  acts,      \* [Work -> 0..2], times something it can't take back was done for it (`actedAlready`)
  crashes,
  overtook   \* background work started in a chat where someone waited
vars == <<st, turn, gave, shows, acts, crashes, overtook>>

Free == [chat |-> "none", works |-> {}, acted |-> FALSE, shown |-> {}]
On(t) == turn[t].works # {}
Waited(t) == turn[t].works \cap People # {}
PeopleTurns == {t \in Slots : On(t) /\ Waited(t)}
QuietTurns == {t \in Slots : On(t) /\ ~Waited(t)}
BusyChats == {turn[t].chat : t \in {s \in Slots : On(s)}}
Queued(c) == {w \in Work : st[w] = "queued" /\ ChatOf[w] = c}
SomeoneWaits(c) == Queued(c) \cap People # {}

(* turnRoomSql *)
PersonRoom ==
  IF Broken = "one-pool" THEN Cardinality(PeopleTurns \cup QuietTurns) < MaxPeople
  ELSE Cardinality(PeopleTurns) < MaxPeople
ChatFree(c) == Broken = "two-in-a-chat" \/ c \notin BusyChats
Open(c) ==
  /\ Queued(c) # {} /\ ChatFree(c)
  /\ IF SomeoneWaits(c) /\ Broken # "background-first" THEN PersonRoom ELSE
     IF Queued(c) \cap Background # {} THEN QuietTurns = {} ELSE PersonRoom

Init ==
  /\ st = [w \in Work |-> "new"] /\ turn = [t \in Slots |-> Free]
  /\ gave = [w \in Work |-> 0] /\ shows = [w \in Work |-> 0] /\ acts = [w \in Work |-> 0]
  /\ crashes = 0 /\ overtook = FALSE

(* AvalonEventQueue.enqueue *)
Arrive(w) ==
  /\ st[w] = "new" /\ (w = "ana2" => st["ana1"] # "new")
  /\ st' = [st EXCEPT ![w] = "queued"]
  /\ UNCHANGED <<turn, gave, shows, acts, crashes, overtook>>

(* AvalonEventQueue.claim: the room is read and the turn's row written in one transaction. Background
   work in the message's own lane joins its turn; in a lane of its own (a review, bills) it waits. *)
Claim(c) ==
  /\ Open(c)
  /\ \E t \in Slots :
      /\ ~On(t) /\ \A s \in Slots : s < t => On(s)
      /\ LET all == IF Broken = "one-batch" THEN {w \in Work : st[w] = "queued"} ELSE Queued(c)
             takes == IF Broken = "background-first" /\ all \cap Background # {}
                      THEN {all \cap Background}
                      ELSE IF SomeoneWaits(c) THEN {all, all \cap People} ELSE {all}
         IN \E take \in takes :
            /\ turn' = [turn EXCEPT ![t] = [chat |-> c, works |-> take, acted |-> FALSE,
                                           shown |-> {}]]
            /\ st' = [w \in Work |-> IF w \in take THEN "claimed" ELSE st[w]]
            /\ overtook' = (overtook \/ (SomeoneWaits(c) /\ take \cap People = {}))
  /\ UNCHANGED <<gave, shows, acts, crashes>>

(* AvalonEventQueue.steer: only into a turn someone asked for. *)
Steer(t) ==
  /\ On(t) /\ Waited(t) /\ SomeoneWaits(turn[t].chat)
  /\ LET more == Queued(turn[t].chat) \cap People
     IN /\ turn' = [turn EXCEPT ![t].works = @ \cup more]
        /\ st' = [w \in Work |-> IF w \in more THEN "claimed" ELSE st[w]]
  /\ UNCHANGED <<gave, shows, acts, crashes, overtook>>

(* A change on a connected service, a worker, a record: another run would make it twice. *)
Act(t) ==
  /\ On(t) /\ ~turn[t].acted /\ turn[t].shown = {} /\ turn[t].works \cap Acting # {}
  /\ turn' = [turn EXCEPT ![t].acted = TRUE]
  /\ acts' = [w \in Work |-> IF w \in turn[t].works \cap Acting THEN acts[w] + 1 ELSE acts[w]]
  /\ UNCHANGED <<st, gave, shows, crashes, overtook>>

Show(t) ==
  /\ On(t) /\ turn[t].works \ turn[t].shown # {}
  /\ LET fresh == turn[t].works \ turn[t].shown
     IN /\ turn' = [turn EXCEPT ![t].shown = @ \cup fresh]
        /\ shows' = [w \in Work |-> IF w \in fresh THEN shows[w] + 1 ELSE shows[w]]
  /\ UNCHANGED <<st, gave, acts, crashes, overtook>>

(* AvalonEventQueue.giveWay, then finish hands the work back. *)
GiveWay(t) ==
  /\ On(t) /\ ~Waited(t) /\ SomeoneWaits(turn[t].chat)
  /\ Broken = "aside-after-showing" \/ turn[t].shown = {}
  /\ Broken = "aside-after-acting" \/ ~turn[t].acted
  /\ \A w \in turn[t].works : gave[w] < IF Broken = "aside-again" THEN 2 ELSE 1
  /\ gave' = [w \in Work |-> IF w \in turn[t].works THEN gave[w] + 1 ELSE gave[w]]
  /\ st' = [w \in Work |-> IF w \in turn[t].works THEN "queued" ELSE st[w]]
  /\ turn' = [turn EXCEPT ![t] = Free]
  /\ UNCHANGED <<shows, acts, crashes, overtook>>

(* AvalonReplyBridge.complete, then finish *)
End(t) ==
  /\ On(t) /\ turn[t].works \subseteq turn[t].shown
  /\ st' = [w \in Work |-> IF w \in turn[t].works THEN "done" ELSE st[w]]
  /\ turn' = [turn EXCEPT ![t] = Free]
  /\ UNCHANGED <<gave, shows, acts, crashes, overtook>>

(* The host restarts: recoverOrg finishes a turn that acted, saying it stopped partway, and
   requeueUnfinished marks already-replied events done while requeuing unanswered ones. *)
Crash ==
  /\ crashes < MaxCrashes /\ \E t \in Slots : On(t)
  /\ crashes' = crashes + 1
  /\ LET acted == {s \in Slots : On(s) /\ turn[s].acted /\ Broken # "restart-repeats"}
         replied == IF Broken = "restart-requeues-replied" THEN {}
                    ELSE UNION {turn[t].shown : t \in {s \in Slots : On(s)}}
         over == (UNION {turn[t].works : t \in acted}) \cup replied
         back == (UNION {turn[t].works : t \in {s \in Slots : On(s)}}) \ over
     IN st' = [w \in Work |->
          IF w \in over THEN "done"
          ELSE IF w \in back /\ Broken # "restart-forgets" THEN "queued" ELSE st[w]]
  /\ turn' = [t \in Slots |-> Free]
  /\ UNCHANGED <<gave, shows, acts, overtook>>

Next ==
  \/ \E w \in Work : Arrive(w)
  \/ \E c \in Chats : Claim(c)
  \/ \E t \in Slots : Steer(t) \/ Act(t) \/ Show(t) \/ GiveWay(t) \/ End(t)
  \/ Crash

Spec == Init /\ [][Next]_vars
  /\ \A c \in Chats : SF_vars(Claim(c))
  /\ \A t \in Slots : WF_vars(Show(t)) /\ WF_vars(End(t)) /\ WF_vars(GiveWay(t))

OneTurnPerChat == \A s, t \in Slots : On(s) /\ On(t) /\ turn[s].chat = turn[t].chat => s = t
OwnWordsOnly == \A t \in Slots : \A w \in turn[t].works : ChatOf[w] = turn[t].chat
Bounded == Cardinality(PeopleTurns) <= MaxPeople /\ Cardinality(QuietTurns) <= 1
(* Whoever waits, waits behind their own chat's turn or behind other people, never background. *)
BehindPeopleOnly == \A c \in Chats : SomeoneWaits(c) /\ c \notin BusyChats =>
  Open(c) \/ Cardinality(PeopleTurns) >= MaxPeople
NotOvertaken == ~overtook
AsideOnce == \A w \in Work : gave[w] <= 1
ShownOnce == \A w \in Work : shows[w] <= 1
ActedOnce == \A w \in Work : acts[w] <= 1
AllAnswered == \A w \in Work : (st[w] = "queued") ~> (st[w] = "done")
=============================================================================
