------------------------------- MODULE Ask -------------------------------
(* One ask: a record one person, or whoever the owners let decide, answers with a tap, and the
   catalogue action its protected button runs (prepare seals what the card shows, check compares it
   with the record now, run does it). Under apps/server/src/avalon that is questions/AvalonAsks.ts,
   widgets/actionCatalogue.ts and widgets/cardActions.ts; each action names what it stands for. Rhea
   is the owner, Meera a co-owner, Zoya a member; Finance ("fin") and the Chief of staff ("cos") ask,
   and Avalon ("avalon") asks for itself; the Chief of staff is the group chat's first lead. A restart
   loses every in-memory fact and keeps only committed rows and the outbox. Time is in ticks: an
   ask's due day is one tick after it is asked, and it expires one tick after that (seven days,
   scaled). Broken names a deliberately broken variant; "none" is the design. *)
EXTENDS Integers, FiniteSets

CONSTANTS Broken, NSlots, Troubles, Askers

Slots == 1..NSlots
People == {"rhea", "meera", "zoya"}
Devices == {1, 2}           \* the person's phone and laptop
OwnerLevel == {"owner", "co"}
Own == "avalon"             \* the asker of a card Avalon asks for itself: no agent is told of it
Lead == "cos"               \* the group chat's first lead
Records == {"pay", "task"}  \* what the protected and the ordinary entry read
Ended == {"answered", "dismissed", "withdrawn", "replaced", "expired", "moot"}
Owners == "owners"          \* an ask addressed to the owner level (and, for a handed-over action, to
                            \* whoever holds that handover), not to one person
Delay == 1                  \* due_at: the person's next working day
Week == 1                   \* expires_at = due_at + 7 days
Horizon == 2
\* The first ask is asked from the group chat during Rhea's quiet hours; later ones from the
\* person's own chat with the agent, by day. Neither fact changes what the design does.
Where(a) == IF a = 1 THEN "group" ELSE "own"
Quiet(a) == a = 1

VARIABLES
  clock, up,
  troubles,    \* restarts, role changes, record edits and the bank credit so far (the bound)
  role,        \* the role table now: "owner", "co", "member", "books" (a member handed the books), "gone"
  rev,         \* revision of each record a catalogue entry reads
  live,        \* live expense records standing for the one bill
  orig,        \* the bill recorded first is still the live one
  banked,      \* the same bill came again by another road (mail, a photo)
  st,          \* avalon_asks state: "none", "open", or an ending
  version,     \* "v1" an ask; "v0" a legacy question with a promised default (honoured to drain)
  asker,
  person,      \* who it is addressed to: one person, or Owners (a company-level entry only)
  where,
  act,         \* the catalogue button it carries: "none", "prot" (which bill to keep), "mail" (a company
               \* mail out), "ord" (an ordinary Space change), "old" (a legacy plan)
  about,       \* the record it is about (replacement is per asker, recipient and about)
  shown,       \* the record revision prepare sealed onto the card
  old,         \* only in tap-old-revision: a device still shows the card as it was before a revision
  key,         \* the request it was made for (a retry of that request is the same ask)
  askedAt,
  cardRole,    \* only in role-at-card: the person's role when the card was made
  cardOwners,  \* only in owners-at-card: who was owner level when the card was made
  ring,        \* the push: "none", "held" (a ring row with notBefore), "lost"
  rings,
  msg,         \* the person wrote words in reply to it (an old phone's answer)
  runs,        \* times its catalogue entry ran
  ranStale,    \* an entry ran while the record differed from what the card showed
  via,         \* how it was answered: "-", "tap", "words", "default"
  byWho, byRole,
  leak,        \* someone other than its person read its content
  sending,     \* a confirmed mail is on its way: its asker is told once it settles
  ends,        \* outbox rows written for its ending (to the asker)
  obDone,      \* that row was consumed by the asker's turn
  told, toldTo,
  mem,         \* in-memory facts (only broken variants keep anything here); a restart clears it
  inflight     \* only in check-then-run: taps checked but not yet committed

world == <<clock, up, troubles, role, rev, live, orig, banked>>
shape == <<version, asker, person, where, act, about, shown, old, key, askedAt, cardRole, cardOwners>>
answer == <<msg, runs, ranStale, via, byWho, byRole, leak>>
outbox == <<sending, ends, obDone, told, toldTo>>
vars == <<world, st, shape, ring, rings, answer, outbox, mem, inflight>>

Blank(v) == [a \in Slots |-> v]

Init ==
  \E legacy \in BOOLEAN :
    /\ clock = 0 /\ up = TRUE /\ troubles = 0
    /\ role = [p \in People |-> CASE p = "rhea" -> "owner" [] p = "meera" -> "co" [] OTHER -> "member"]
    /\ rev = [r \in Records |-> 0]
    /\ live = 1 /\ orig = TRUE /\ banked = FALSE
    \* A legacy question already open at deploy, its task's done promised as a default.
    /\ st = [a \in Slots |-> IF legacy /\ a = 1 THEN "open" ELSE "none"]
    /\ version = [a \in Slots |-> IF legacy /\ a = 1 THEN "v0" ELSE "v1"]
    /\ asker = Blank("fin")
    /\ person = [a \in Slots |-> IF legacy /\ a = 1 THEN "zoya" ELSE "rhea"]
    /\ where = Blank("own")
    /\ act = [a \in Slots |-> IF legacy /\ a = 1 THEN "old" ELSE "none"]
    /\ about = [a \in Slots |-> IF legacy /\ a = 1 THEN "task" ELSE "pay"]
    /\ shown = Blank(0) /\ old = Blank(FALSE) /\ key = [a \in Slots |-> a] /\ askedAt = Blank(0)
    /\ cardRole = Blank("-") /\ cardOwners = Blank({})
    /\ ring = Blank("none") /\ rings = Blank(0)
    /\ msg = Blank(FALSE) /\ runs = Blank(0) /\ ranStale = Blank(FALSE)
    /\ via = Blank("-") /\ byWho = Blank("-") /\ byRole = Blank("-") /\ leak = Blank(FALSE)
    /\ sending = Blank(FALSE) /\ ends = Blank(0) /\ obDone = Blank(FALSE) /\ told = Blank(0) /\ toldTo = Blank("-")
    /\ mem = {} /\ inflight = {}

Bump(f, S) == [b \in Slots |-> IF b \in S THEN f[b] + 1 ELSE f[b]]
\* A closed ask's held ring is dropped with it (C2: no ring for an ask already closed).
Hush(S) == [b \in Slots |-> IF b \in S /\ ring[b] = "held" THEN "none" ELSE ring[b]]
\* wake-in-memory: the ending's wake is kicked from memory, not found again by a start-up scan.
WakeMem(S) == IF Broken = "wake-in-memory" THEN {<<"w", b>> : b \in S} ELSE {}
Room == clock + Delay + Week <= Horizon
\* Past its expiry an ask takes no answer, whether or not the sweep has been by.
InTime(a) == version[a] = "v0" \/ clock < askedAt[a] + Delay + Week

Prot(x) == x \in {"prot", "mail"}
\* Who decides a protected action: the owner level, or a holder of the handover that action needs.
Decides(r, x) == r \in OwnerLevel \/ (r = "books" /\ (x = "prot" \/ Broken = "holder-decides-all"))
\* Whether an ending of ask b has an agent to tell.
Tells(b) == asker[b] # Own \/ Broken = "own-card-wakes"

(* AvalonAsks.open, in the asking tool's own transaction: the record, its card in the person's own
   chat (and a contentless line by reference in the asking chat), its sealed plan, its ring, and
   the replacement of the asker's open ask to the same recipient about the same record. *)
Open(a, k, ag, p, w, x, ab, q) ==
  LET same == {b \in Slots : b # a /\ st[b] = "open" /\ version[b] = "v1"
                              /\ asker[b] = ag /\ about[b] = ab
                              /\ (person[b] = p \/ Broken = "replace-across-people")}
      gone == IF Broken = "replace-two-steps" THEN {} ELSE same
      later == IF Broken = "replace-two-steps" THEN {<<"rp", b>> : b \in same} ELSE {}
  IN
  /\ st' = [b \in Slots |-> IF b = a THEN "open" ELSE IF b \in gone THEN "replaced" ELSE st[b]]
  /\ ends' = Bump(ends, {b \in gone : Tells(b)})
  /\ ring' = [b \in Slots |-> IF b = a THEN (IF q THEN "held" ELSE "none") ELSE Hush(gone)[b]]
  /\ rings' = [rings EXCEPT ![a] = IF q THEN 0 ELSE 1]
  /\ asker' = [asker EXCEPT ![a] = ag]
  /\ person' = [person EXCEPT ![a] = p]
  /\ where' = [where EXCEPT ![a] = w]
  /\ act' = [act EXCEPT ![a] = x]
  /\ about' = [about EXCEPT ![a] = ab]
  /\ shown' = [shown EXCEPT ![a] = IF x # "none" THEN rev[ab] ELSE 0]
  /\ key' = [key EXCEPT ![a] = k]
  /\ askedAt' = [askedAt EXCEPT ![a] = clock]
  /\ cardRole' = [cardRole EXCEPT ![a] =
       IF Broken = "role-at-card" /\ p \in People THEN role[p] ELSE "-"]
  /\ cardOwners' = [cardOwners EXCEPT ![a] =
       IF Broken = "owners-at-card" THEN {o \in People : role[o] \in OwnerLevel} ELSE {}]
  /\ mem' = mem \cup later \cup WakeMem(gone)
            \cup (IF Broken = "dedupe-in-memory" THEN {<<"k", a>>} ELSE {})
            \cup (IF Broken = "timer-in-memory" THEN {<<"t", a>>} ELSE {})
            \cup (IF Broken = "hold-card" /\ q THEN {<<"c", a>>} ELSE {})
  /\ UNCHANGED <<world, version, old, answer, sending, obDone, told, toldTo, inflight>>

(* An agent (or Avalon itself) asks one person, or (for a company-level entry) the owner level.
   Refused, storing nothing, for a person no longer here, for a protected entry whose person may not
   decide it now, and for one that person dismissed in the last seven days. *)
Ask(a, ag, p, x, ab) ==
  /\ up /\ st[a] = "none" /\ (a > 1 => st[a - 1] # "none")
  \* The first ask is Meera's (a co-owner the owner may demote) or the owner level's.
  /\ a = 1 => p \in {"meera", Owners}
  /\ p \in People => role[p] # "gone"
  \* Only a company-level entry is addressed to the owner level; a protected entry addressed to
  \* one person stands for a personal one (that person's own mailbox mail).
  /\ p = Owners => Prot(x)
  /\ x = "mail" => p = Owners
  /\ ag = Own => (p = Owners /\ x = "prot")
  /\ (p \in People /\ Prot(x)) => Decides(role[p], x)
  \* A plain question is about the bill, so a protected ask's replaceable.
  /\ ab = IF x \in {"ord", "mail"} THEN "task" ELSE "pay"
  /\ \/ Broken = "reask-after-dismiss"
     \/ ~\E b \in Slots : st[b] = "dismissed" /\ asker[b] = ag /\ person[b] = p /\ about[b] = ab
  /\ Room
  /\ Open(a, a, ag, p, Where(a), x, ab, Quiet(a))

(* The same request again: the tool call retried after its result was lost (a restart before the
   result, the turn run again). The design finds the stored ask by its request key whatever its
   state and posts nothing; the broken variants look only among open asks, or in memory. *)
Retry(a) ==
  /\ up /\ st[a] # "none" /\ version[a] = "v1" /\ Room
  /\ \/ Broken = "dedupe-open-only" /\ st[a] # "open"
     \/ Broken = "dedupe-in-memory" /\ <<"k", a>> \notin mem
  /\ \E b \in Slots :
       /\ st[b] = "none" /\ (b > 1 => st[b - 1] # "none")
       /\ Open(b, key[a], asker[a], person[a], where[a], act[a], about[a], Quiet(a))

(* Only in replace-two-steps: the older ask is closed after the new one committed. *)
ReplaceLater(b) ==
  /\ up /\ <<"rp", b>> \in mem /\ st[b] = "open"
  /\ st' = [st EXCEPT ![b] = "replaced"]
  /\ ends' = [ends EXCEPT ![b] = @ + 1]
  /\ ring' = Hush({b})
  /\ mem' = (mem \ {<<"rp", b>>}) \cup WakeMem({b})
  /\ UNCHANGED <<world, shape, rings, answer, sending, obDone, told, toldTo, inflight>>

(* Any ending but an answer: one transaction closes the record and its card, drops its ring and
   writes one outbox row to the asker, if an agent asked. *)
EndOne(a, e, m) ==
  /\ st' = [st EXCEPT ![a] = e]
  /\ ends' = IF Tells(a) THEN [ends EXCEPT ![a] = @ + 1] ELSE ends
  /\ ring' = Hush({a})
  /\ mem' = m \cup WakeMem({a})

Role(p) == IF p \in People THEN role[p] ELSE "-"

Stale(a) == act[a] \in {"prot", "mail", "ord"} /\ shown[a] # rev[about[a]]

(* The catalogue entry's run, inside the answer's transaction. The protected entry is a duplicate
   bill's Keep new (`Bills.answerDuplicate`): drop the recorded bill and record the new one, in one
   step; a mail's Confirm moves its proposal to sending; the ordinary one changes a Space's record.
   Each moves the revision its own check reads. *)
Run(a) ==
  /\ runs' = [runs EXCEPT ![a] = @ + 1]
  /\ ranStale' = [ranStale EXCEPT ![a] = @ \/ Stale(a)]
  /\ rev' = IF act[a] \in {"prot", "mail", "ord"} /\ Broken # "rerun-same-revision"
              THEN [rev EXCEPT ![about[a]] = @ + 1] ELSE rev
  /\ live' = IF act[a] = "prot" /\ Broken = "record-then-take-back" THEN live + 1 ELSE live
  /\ orig' = IF act[a] = "prot" /\ Broken # "record-then-take-back" THEN FALSE ELSE orig

RunMem(a, b) ==
  IF b = "act" /\ act[a] = "prot" /\ Broken = "record-then-take-back" THEN {<<"tb", a>>} ELSE {}

(* AvalonAsks.answer: the ending, the answer, the entry's run when its button was chosen, and one
   outbox row to the asker, in one transaction. A mail's Confirm writes that row once the send
   settles (`awaitSend`). *)
Answer(who, a, b, how, m) ==
  /\ st' = [st EXCEPT ![a] = "answered"]
  /\ via' = [via EXCEPT ![a] = how]
  /\ byWho' = [byWho EXCEPT ![a] = who]
  /\ byRole' = [byRole EXCEPT ![a] = Role(who)]
  /\ LET wait == b = "act" /\ act[a] = "mail" IN
       /\ sending' = [sending EXCEPT ![a] = wait]
       /\ ends' = IF Tells(a) /\ ~wait THEN [ends EXCEPT ![a] = @ + 1] ELSE ends
  /\ ring' = Hush({a})
  /\ mem' = m \cup WakeMem({a}) \cup RunMem(a, b)
  /\ IF b = "act" THEN Run(a) ELSE UNCHANGED <<runs, ranStale, rev, live, orig>>
  /\ UNCHANGED <<clock, up, troubles, role, banked, shape, rings, msg, leak,
                 obDone, told, toldTo>>

(* Who may tap, read at the tap from the role table now. A personal ask: only its person, never
   removed, and one who decides a protected entry. An owner-level ask: anyone who decides it now.
   A refused tap changes nothing (the card says who can). *)
MayTap(p, a) ==
  IF person[a] = Owners
    THEN \/ IF Broken = "owners-at-card" THEN p \in cardOwners[a] ELSE Decides(role[p], act[a])
         \/ Broken = "teammate-taps-owners" /\ role[p] # "gone"
    ELSE LET r == IF Broken = "role-at-card" THEN cardRole[a] ELSE role[p] IN
         /\ \/ p = person[a]
            \/ Broken = "other-tapper" /\ where[a] = "group" /\ role[p] # "gone"
            \/ Broken = "personal-by-owner-level" /\ act[a] = "prot" /\ role[p] \in OwnerLevel
         /\ r # "gone"
         /\ Prot(act[a]) => Decides(r, act[a])

(* avalon.widgets.act on the ask's card, from either of the person's devices (or anyone's, refused);
   an owner-level ask's card, from any owner-level person's Waiting on you. The first tap wins.
   A tap on a closed ask or an old revision changes nothing. The catalogue's check runs first: a
   record changed since prepare refuses, runs nothing and ends the ask moot. *)
Tap(p, d, a, b) ==
  /\ up
  /\ st[a] = "open" \/ (Broken = "rerun-same-revision" /\ st[a] = "answered" /\ b = "act")
  /\ InTime(a)
  /\ b = "act" => act[a] # "none"
  /\ MayTap(p, a)
  /\ IF b = "act" /\ Stale(a) /\ Broken # "no-check"
       THEN /\ EndOne(a, "moot", mem)
            /\ UNCHANGED <<world, shape, rings, answer, sending, obDone, told, toldTo, inflight>>
     ELSE IF b = "act" /\ (Broken = "check-then-run"
                           \/ (Broken = "owners-both-run" /\ person[a] = Owners))
       THEN /\ IF Broken = "check-then-run" THEN <<d, a, p>> \notin inflight
               ELSE \A t \in inflight : t[2] = a => t[3] # p
            /\ inflight' = inflight \cup {<<d, a, p>>}
            /\ UNCHANGED <<world, st, shape, ring, rings, answer, outbox, mem>>
     ELSE Answer(p, a, b, "tap", mem) /\ UNCHANGED inflight

(* Only in check-then-run and owners-both-run: a checked tap commits later, without looking again. *)
Commit(d, a, p) ==
  /\ up /\ <<d, a, p>> \in inflight
  /\ inflight' = inflight \ {<<d, a, p>>}
  /\ Answer(p, a, "act", "tap", mem)

(* Dismiss on the card, by whoever may tap it: it ends with nothing chosen and nothing run. It wakes
   no agent; the asker reads it in that person's next turn (`recentDismissals`). *)
Dismiss(p, a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1" /\ InTime(a) /\ MayTap(p, a)
  /\ st' = [st EXCEPT ![a] = "dismissed"]
  /\ ring' = Hush({a})
  /\ act' = [act EXCEPT ![a] = "none"] /\ shown' = [shown EXCEPT ![a] = 0]
  /\ where' = [where EXCEPT ![a] = "own"] /\ msg' = [msg EXCEPT ![a] = FALSE]
  /\ UNCHANGED <<world, version, asker, person, about, old, key, askedAt, cardRole, cardOwners, rings,
                 runs, ranStale, via, byWho, byRole, leak, outbox, mem, inflight>>

(* AvalonAsks.revise: the host redraws its own open card in place, what it shows and what each tap
   does together. A tap on the earlier revision is refused, so it is no step. *)
Revise(a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1" /\ InTime(a)
  /\ (asker[a] = Own \/ act[a] = "mail") /\ Stale(a)
  /\ shown' = [shown EXCEPT ![a] = rev[about[a]]]
  /\ old' = [old EXCEPT ![a] = Broken = "tap-old-revision"]
  /\ UNCHANGED <<world, st, version, asker, person, where, act, about, key, askedAt, cardRole,
                 cardOwners, ring, rings, answer, outbox, mem, inflight>>

(* Only in tap-old-revision: a tap on the card as it was runs what the card holds now. *)
TapOld(p, a) ==
  /\ up /\ st[a] = "open" /\ old[a] /\ MayTap(p, a)
  /\ st' = [st EXCEPT ![a] = "answered"]
  /\ ranStale' = [ranStale EXCEPT ![a] = TRUE]
  /\ via' = [via EXCEPT ![a] = "tap"]
  /\ byWho' = [byWho EXCEPT ![a] = p] /\ byRole' = [byRole EXCEPT ![a] = role[p]]
  /\ UNCHANGED <<world, shape, ring, rings, msg, runs, leak, outbox, mem, inflight>>

(* The confirmed mail settled, sent or failed, or a start found it cut off (`sendAsk`,
   `interruptedSends`): in that one step its asker's outbox row is written. *)
Settle(a) ==
  /\ up /\ sending[a]
  /\ sending' = [sending EXCEPT ![a] = FALSE]
  /\ IF Broken = "settle-then-tell"
       THEN mem' = mem \cup {<<"s", a>>} /\ UNCHANGED ends
       ELSE ends' = [ends EXCEPT ![a] = @ + 1] /\ UNCHANGED mem
  /\ UNCHANGED <<world, st, shape, ring, rings, answer, obDone, told, toldTo, inflight>>

(* Only in settle-then-tell: the asker is told after the settle committed. *)
TellLater(a) ==
  /\ up /\ <<"s", a>> \in mem
  /\ mem' = mem \ {<<"s", a>>}
  /\ ends' = [ends EXCEPT ![a] = @ + 1]
  /\ UNCHANGED <<world, st, shape, ring, rings, answer, sending, obDone, told, toldTo, inflight>>

(* The person replies in words (an old phone that draws only the legacy card, or a typed yes): an
   ordinary message in their own chat with the asker, which wakes the asker. It settles nothing. *)
Words(a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1" /\ ~msg[a] /\ InTime(a)
  /\ asker[a] # Own /\ act[a] # "mail" \* the host's own cards take no words
  /\ msg' = [msg EXCEPT ![a] = TRUE]
  /\ IF Broken = "reply-settles"
       THEN LET S == {b \in Slots : st[b] = "open" /\ version[b] = "v1" /\ person[b] = person[a]} IN
            /\ st' = [b \in Slots |-> IF b \in S THEN "answered" ELSE st[b]]
            /\ via' = [b \in Slots |-> IF b \in S THEN "words" ELSE via[b]]
            /\ byWho' = [b \in Slots |-> IF b \in S THEN person[a] ELSE byWho[b]]
            /\ byRole' = [b \in Slots |-> IF b \in S THEN Role(person[a]) ELSE byRole[b]]
            /\ ends' = Bump(ends, S)
            /\ ring' = Hush(S)
            /\ mem' = mem \cup WakeMem(S)
       ELSE UNCHANGED <<st, via, byWho, byRole, ends, ring, mem>>
  /\ UNCHANGED <<world, shape, rings, runs, ranStale, leak, sending, obDone, told, toldTo, inflight>>

(* avalon_ask close with an answer, by the asker, in the turn the person's words woke: only an ask
   with no protected entry, only one its person wrote words to, and it runs no entry. *)
AgentAnswer(a, b) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1" /\ InTime(a)
  /\ asker[a] # Own /\ act[a] # "mail"
  /\ msg[a] \/ Broken = "close-without-words"
  /\ ~Prot(act[a]) \/ Broken = "words-answer-protected"
  /\ b = "act" => (act[a] # "none" /\ Broken = "words-answer-protected")
  /\ Answer(person[a], a, b, "words", mem)
  /\ UNCHANGED inflight

(* avalon_ask close, withdrawn, by its asker; the host closing its own card. *)
Withdraw(a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1"
  /\ EndOne(a, "withdrawn", mem)
  /\ UNCHANGED <<world, shape, rings, answer, sending, obDone, told, toldTo, inflight>>

(* AvalonAsks.expire on the sweep: past expires_at, still open, it ends expired; nothing runs. *)
Expire(a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1"
  /\ clock >= askedAt[a] + Delay + Week
  /\ Broken = "timer-in-memory" => <<"t", a>> \in mem
  /\ EndOne(a, "expired", mem)
  /\ runs' = IF Broken = "expire-runs" /\ act[a] # "none" THEN [runs EXCEPT ![a] = @ + 1] ELSE runs
  /\ UNCHANGED <<world, shape, rings, msg, ranStale, via, byWho, byRole, leak, sending, obDone,
                 told, toldTo, inflight>>

(* The person was removed: their open personal asks end moot (the hook may run after the role
   write; until it does, the tap check already refuses them). An owner-level ask is never mooted by
   one person leaving: the owner is always owner level. *)
MootGone(a) ==
  /\ up /\ st[a] = "open" /\ version[a] = "v1" /\ person[a] \in People /\ role[person[a]] = "gone"
  /\ EndOne(a, "moot", mem)
  /\ UNCHANGED <<world, shape, rings, answer, sending, obDone, told, toldTo, inflight>>

(* The legacy due pass, fenced to version-0 rows: a promised default is taken once at its day.
   Today's `settleDue` takes none and nothing makes such a promise any more (README, Still open).
   Unfenced, it also reaches a version-1 ask. *)
TakeDefault(a) ==
  /\ up /\ st[a] = "open" /\ clock >= askedAt[a] + Delay
  /\ \/ version[a] = "v0"
     \/ Broken = "unfenced-legacy-pass" /\ act[a] \in {"prot", "ord"}
  /\ Answer("avalon", a, "act", "default", mem)
  /\ UNCHANGED inflight

(* Only in migrate-legacy: an open legacy question with a promised default becomes a version-1
   ask at deploy (design 4.2), which has no default. *)
Migrate(a) ==
  /\ Broken = "migrate-legacy"
  /\ up /\ st[a] = "open" /\ version[a] = "v0"
  /\ version' = [version EXCEPT ![a] = "v1"]
  /\ act' = [act EXCEPT ![a] = "none"]
  /\ UNCHANGED <<world, st, asker, person, where, about, shown, old, key, askedAt, cardRole,
                 cardOwners, ring, rings,
                 answer, outbox, mem, inflight>>

(* Who may read an ask's content: a personal ask, its person when they may still read what it
   shows (not a demoted person on a protected card); an owner-level ask, anyone owner level at
   the read (from their own Waiting on you, never another person's chat). *)
Readable(p, a) ==
  IF person[a] = Owners
    THEN Decides(role[p], act[a])
    ELSE p = person[a] /\ (Prot(act[a]) => Decides(role[p], act[a]))

(* avalon.asks.get: the client asks for the card by id to draw it in place where the group line is.
   Only someone who may read it gets it; anyone else gets not_found. *)
ReadById(p, a) ==
  /\ up /\ st[a] # "none" /\ ~Readable(p, a) /\ role[p] # "gone"
  /\ \/ Readable(p, a)
     \/ Broken = "read-by-membership" /\ where[a] = "group" /\ person[a] # Owners
     \/ Broken = "teammate-reads-owners" /\ person[a] = Owners
     \/ Broken = "read-unreadable-person" /\ p = person[a] /\ act[a] = "prot"
  /\ leak' = [leak EXCEPT ![a] = TRUE]
  /\ UNCHANGED <<world, st, shape, ring, rings, msg, runs, ranStale, via, byWho, byRole, outbox, mem,
                 inflight>>

(* A group member reads the asking chat's line (its history, stream copy, push and the group
   agent's read). The line names who asked whom and carries no content. *)
ReadLine(p, a) ==
  /\ Broken = "line-content"
  /\ up /\ st[a] # "none" /\ where[a] = "group" /\ ~Readable(p, a) /\ role[p] # "gone"
  /\ leak' = [leak EXCEPT ![a] = TRUE]
  /\ UNCHANGED <<world, st, shape, ring, rings, msg, runs, ranStale, via, byWho, byRole, outbox, mem,
                 inflight>>

(* Closed and told, an ask keeps only its ending, request key and asker: nothing reads the rest
   again, and every rule about it was already checked in the states before. One copy per ending. *)
Forget(a) ==
  /\ person' = [person EXCEPT ![a] = "rhea"]
  /\ where' = [where EXCEPT ![a] = "own"]
  /\ act' = [act EXCEPT ![a] = "none"]
  /\ about' = [about EXCEPT ![a] = "pay"]
  /\ shown' = [shown EXCEPT ![a] = 0]
  /\ cardRole' = [cardRole EXCEPT ![a] = "-"]
  /\ cardOwners' = [cardOwners EXCEPT ![a] = {}]
  /\ msg' = [msg EXCEPT ![a] = FALSE]
  /\ runs' = [runs EXCEPT ![a] = 0]
  /\ ranStale' = [ranStale EXCEPT ![a] = FALSE]
  /\ via' = [via EXCEPT ![a] = "-"]
  /\ byWho' = [byWho EXCEPT ![a] = "-"]
  /\ byRole' = [byRole EXCEPT ![a] = "-"]
  /\ leak' = [leak EXCEPT ![a] = FALSE]
  /\ old' = [old EXCEPT ![a] = FALSE]
  /\ UNCHANGED <<version, asker, key, askedAt>>

(* A card of Avalon's own that ended has no agent to tell, so it is forgotten as it is. *)
Drop(a) ==
  /\ up /\ asker[a] = Own /\ st[a] \in Ended \ {"dismissed"} /\ ~obDone[a]
  /\ obDone' = [obDone EXCEPT ![a] = TRUE]
  /\ Forget(a)
  /\ UNCHANGED <<world, st, ring, rings, sending, ends, told, toldTo, mem, inflight>>

(* The asker's turn takes the ending's outbox row (AvalonEventQueue, dedupe ask:<id>:<ending>): the
   row is marked consumed in the same transaction that finishes the turn, and a start-up scan finds
   every unconsumed row. *)
Target(a) == IF Broken = "wake-chat-lead" /\ where[a] = "group" THEN Lead ELSE asker[a]

Deliver(a) ==
  /\ up /\ ends[a] >= 1 /\ ~obDone[a] /\ <<"d", a>> \notin mem
  /\ Broken = "wake-in-memory" => <<"w", a>> \in mem
  /\ told' = [told EXCEPT ![a] = @ + 1]
  /\ toldTo' = [toldTo EXCEPT ![a] = Target(a)]
  /\ IF Broken = "deliver-unmarked"
       THEN /\ mem' = mem \cup {<<"d", a>>}
            /\ UNCHANGED <<obDone, shape, answer>>
       ELSE /\ obDone' = [obDone EXCEPT ![a] = TRUE]
            /\ mem' = mem \ {<<"w", a>>}
            /\ Forget(a)
  /\ UNCHANGED <<world, st, ring, rings, sending, ends, inflight>>


(* Only in deliver-unmarked: the row is marked consumed after the turn, in a step of its own. *)
MarkDone(a) ==
  /\ up /\ <<"d", a>> \in mem
  /\ obDone' = [obDone EXCEPT ![a] = TRUE]
  /\ mem' = mem \ {<<"d", a>>}
  /\ UNCHANGED <<world, st, shape, ring, rings, answer, sending, ends, told, toldTo, inflight>>

(* C2: the held ring goes at the person's morning, once (AvalonPushSender's later push). *)
Ring(a) ==
  /\ up /\ ring[a] = "held" /\ clock > askedAt[a]
  /\ rings' = [rings EXCEPT ![a] = @ + 1]
  /\ ring' = [ring EXCEPT ![a] = IF Broken = "ring-twice" THEN "held" ELSE "none"]
  /\ mem' = mem \ {<<"c", a>>}
  /\ UNCHANGED <<world, st, shape, answer, outbox, inflight>>

(* Only in record-then-take-back: the old bill is dropped after the new one committed. *)
TakeBackLater(a) ==
  /\ up /\ <<"tb", a>> \in mem
  /\ live' = live - 1 /\ orig' = FALSE
  /\ mem' = mem \ {<<"tb", a>>}
  /\ UNCHANGED <<clock, up, troubles, role, rev, banked, st, shape, ring, rings,
                 answer, outbox, inflight>>

(* The owner changes a co-owner's or member's role, hands them the books, or removes them. *)
SetRole(p, r) ==
  /\ up /\ troubles < Troubles
  /\ p \in {"meera", "zoya"} /\ r # role[p]
  /\ role' = [role EXCEPT ![p] = r]
  /\ troubles' = troubles + 1
  /\ UNCHANGED <<clock, up, rev, live, orig, banked, st, shape, ring, rings, answer,
                 outbox, mem, inflight>>

(* The record changes underneath: it is edited, or the recorded bill is dropped by hand. *)
EditRecord(r) ==
  /\ up /\ troubles < Troubles
  /\ rev' = [rev EXCEPT ![r] = @ + 1]
  /\ troubles' = troubles + 1
  /\ IF r = "pay" /\ live >= 1 THEN live' = live - 1 /\ orig' = FALSE ELSE UNCHANGED <<live, orig>>
  /\ UNCHANGED <<clock, up, role, banked, st, shape, ring, rings, answer,
                 outbox, mem, inflight>>

(* The same bill comes again by another road: it is recorded only when no live record already stands
   for it (`sameExpense`); the broken matcher looks for the one recorded first. *)
BillAgain ==
  /\ up /\ ~banked /\ troubles < Troubles
  /\ banked' = TRUE /\ troubles' = troubles + 1
  /\ LET seen == IF Broken = "match-first-bill-only" THEN orig ELSE live >= 1 IN
     IF seen THEN UNCHANGED <<live, rev>>
     ELSE live' = live + 1 /\ rev' = [rev EXCEPT !["pay"] = @ + 1]
  /\ UNCHANGED <<clock, up, role, orig, st, shape, ring, rings, answer,
                 outbox, mem, inflight>>

Tick ==
  /\ clock < Horizon
  /\ clock' = clock + 1
  /\ UNCHANGED <<up, troubles, role, rev, live, orig, banked, st, shape, ring,
                 rings, answer, outbox, mem, inflight>>

(* A restart: memory goes; rows and the outbox stay. *)
Stop ==
  /\ up /\ troubles < Troubles
  /\ up' = FALSE /\ troubles' = troubles + 1
  /\ mem' = {} /\ inflight' = {}
  /\ ring' = IF Broken = "ring-in-memory"
               THEN [a \in Slots |-> IF ring[a] = "held" THEN "lost" ELSE ring[a]] ELSE ring
  /\ UNCHANGED <<clock, role, rev, live, orig, banked, st, shape, rings, answer,
                 outbox>>

Start ==
  /\ ~up /\ up' = TRUE
  /\ UNCHANGED <<clock, troubles, role, rev, live, orig, banked, st, shape, ring,
                 rings, answer, outbox, mem, inflight>>

Next ==
  \/ \E a \in Slots, ag \in Askers \cup {Own}, p \in People \cup {Owners},
       x \in {"none", "prot", "mail", "ord"},
       ab \in Records : Ask(a, ag, p, x, ab)
  \/ \E a \in Slots : Retry(a) \/ ReplaceLater(a) \/ Words(a) \/ Withdraw(a) \/ Expire(a)
                      \/ MootGone(a) \/ TakeDefault(a) \/ Migrate(a) \/ Deliver(a) \/ MarkDone(a)
                      \/ Ring(a) \/ TakeBackLater(a) \/ Revise(a) \/ Settle(a)
                      \/ TellLater(a) \/ Drop(a)
  \/ \E a \in Slots, b \in {"act", "plain"} : AgentAnswer(a, b)
  \/ \E p \in People, d \in Devices, a \in Slots, b \in {"act", "plain"} : Tap(p, d, a, b)
  \/ \E p \in People, d \in Devices, a \in Slots : Commit(d, a, p)
  \/ \E p \in People, a \in Slots : ReadById(p, a) \/ ReadLine(p, a) \/ Dismiss(p, a) \/ TapOld(p, a)
  \/ \E p \in People, r \in {"co", "member", "books", "gone"} : SetRole(p, r)
  \/ \E r \in Records : EditRecord(r)
  \/ BillAgain \/ Tick \/ Stop \/ Start

Fairness ==
  /\ WF_vars(Tick) /\ WF_vars(Start)
  /\ \A a \in Slots : WF_vars(Expire(a)) /\ WF_vars(TakeDefault(a)) /\ WF_vars(Deliver(a))
                    /\ WF_vars(Settle(a))

Spec == Init /\ [][Next]_vars /\ Fairness

\* A CONSTRAINT: a broken variant can repeat without end; TLC stops exploring past two.
Bounded == \A a \in Slots : runs[a] <= 2 /\ ends[a] <= 2 /\ told[a] <= 2 /\ rings[a] <= 2

------------------------------------------------------------------------------------------------
\* Rules, in the owner's words in view.ts.

\* One record per request, and never two open asks from one asker to one recipient about one record.
OneRecord ==
  /\ \A a, b \in Slots : (a # b /\ st[a] # "none" /\ st[b] # "none") => key[a] # key[b]
  /\ \A a, b \in Slots :
       (a # b /\ st[a] = "open" /\ st[b] = "open" /\ version[a] = "v1" /\ version[b] = "v1")
         => ~(asker[a] = asker[b] /\ person[a] = person[b] /\ about[a] = about[b])
  \* Check the replacement before Forget erases either card's recipient and subject.
  /\ \A a \in Slots : st[a] = "replaced" /\ ~obDone[a] =>
       \E b \in Slots : b > a /\ st[b] # "none"
                       /\ (obDone[b] \/ (asker[a] = asker[b] /\ person[a] = person[b] /\ about[a] = about[b]))

AtMostOneRun == \A a \in Slots : runs[a] <= 1

ExactlyOneOutcome ==
  \A a \in Slots :
    /\ ends[a] = (IF st[a] \in Ended \ {"dismissed"} /\ asker[a] # Own /\ ~sending[a] THEN 1 ELSE 0)
    /\ told[a] <= 1
    /\ told[a] > 0 => toldTo[a] = asker[a]

MayDecide(r, x) == r \in OwnerLevel \/ (r = "books" /\ x = "prot")

WhoMayAnswer ==
  \A a \in Slots :
    /\ via[a] = "tap" =>
         IF person[a] = Owners
           THEN byWho[a] \in People /\ MayDecide(byRole[a], act[a])
           ELSE /\ byWho[a] = person[a] /\ byRole[a] # "gone"
                /\ Prot(act[a]) => MayDecide(byRole[a], act[a])
    /\ (Prot(act[a]) /\ st[a] = "answered") => via[a] = "tap"
    /\ ~leak[a]

StaleRunsNothing == \A a \in Slots : ~ranStale[a]

NoAutoForMoneyOrMail ==
  \A a \in Slots :
    /\ (runs[a] > 0 /\ via[a] # "tap") => (version[a] = "v0" /\ via[a] = "default")
    /\ st[a] = "expired" => runs[a] = 0

OldPhoneWords == \A a \in Slots : via[a] = "words" => (msg[a] /\ ~Prot(act[a]))

ToldLaterOnce ==
  \A a \in Slots :
    /\ rings[a] <= 1
    /\ ring[a] # "lost"
    /\ st[a] = "open" => <<"c", a>> \notin mem

CorrectionOnce == live <= 1

\* What a person dismissed, the same asker doesn't ask them again within seven days.
DismissedStaysQuiet ==
  \A a, b \in Slots :
    (st[b] = "dismissed" /\ a > b /\ st[a] # "none" /\ ~obDone[a])
      => ~(asker[a] = asker[b] /\ person[a] = person[b] /\ about[a] = about[b])

\* Liveness, under weak fairness of the sweep, the outbox, the clock and the host coming back.
AlwaysEnds == \A a \in Slots : st[a] = "open" ~> st[a] \in Ended
OutcomeArrives ==
  \A a \in Slots : (st[a] \in Ended \ {"dismissed"} /\ asker[a] # Own) ~> told[a] >= 1
PromisedDefaultHonoured ==
  \A a \in Slots : (st[a] = "open" /\ version[a] = "v0") ~> st[a] = "answered"
=============================================================================
