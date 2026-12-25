---------------------------- MODULE Send ----------------------------
(* A mail card that leaves the company or a person's own mailbox: the agent asks, may correct
   itself with a newer card, an owner, a mailbox holder, or a member taps, authority may be
   revoked before dispatch, the account's sign-in can expire, the provider can fail, concurrent
   dispatches can race, and the server can restart. Each action names the code it stands for
   (paths under apps/server/src/avalon). One action is one transaction, or one step of the
   after-tap fiber. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Broken, Cards

People == {"owner", "coowner", "holder", "member"}
OwnerLevel == {"owner", "coowner"}
Mailboxes == {"shared", "personal_coowner", "personal_member"}
None == 0

VARIABLES
  mailbox,   \* "shared" (company mailbox), "personal_coowner", or "personal_member"
  money,     \* carriesMoney (ConnectionsService.ts): TRUE for quote/invoice mail, FALSE otherwise
  authRevoked, \* non-owner/co-owner authority revoked (co-owner demoted, holder lost handover, or member removed)
  badAuthSend, \* TRUE if sendAsk claimed dispatch when confirmRefusal no longer held
  badMoneyAuthSend, \* TRUE if sendAsk claimed money-mail dispatch when live ownerLevel no longer held
  card,      \* avalon_connection_asks.state per card; "none" before the agent asks
  text,      \* which wording of the mail the card shows: 1 the draft, 2 the correction
  doc,       \* the invoice file version the card shows (Prepared.attachments)
  why,       \* reason of a stale or failed card
  next,      \* the card that came back with the same mail, if any
  by,        \* who moved it to sending (decided_by)
  tapLate,   \* Confirm landed while a newer card for the same invoice already showed
  oldFile,   \* Confirm landed after the invoice was re-made
  job,       \* the after-tap fiber (work/cardAnswers.ts afterTap): lost on restart
  owes,      \* avalon_connection_asks.owes_card: set with the failure, cleared once the new card binds
  went,      \* times the provider accepted this card's mail
  wentDoc,   \* the file version that went
  pending,   \* askFor posted this card and has not yet replaced the older ones
  latestDoc, \* the invoice's current file version
  account,   \* the mail connection's sign-in
  signedAs,  \* whose mailbox the stored tokens open: "A" until a sign-in again lands as "B"
  label,     \* avalon_connections.account_label: the account Avalon names on cards
  gen,       \* avalon_connections.sign_in_gen: moves on a sign-in Avalon couldn't name
  cardAs,    \* avalon_connection_asks.account: the account the card showed
  cardGen,   \* avalon_connection_asks.sign_in_gen
  wentAs,    \* whose mailbox the mail went out from
  look,      \* result_json.sentLook of an unknown try: "" before the look, then found, missing, unreadable
  asks, restarts, remakes, expiries, errors, switches, revokes

auth == <<mailbox, money, authRevoked, badAuthSend, badMoneyAuthSend, revokes>>
acct == <<signedAs, label, gen, cardAs, cardGen, wentAs, switches>>
vars == <<card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
          latestDoc, account, asks, restarts, remakes, expiries, errors, acct, look, auth>>

\* dispatched_at IS NOT NULL once ClaimSend succeeds (job moves past "queued").
Dispatched(c) == job[c] \in {"claimed", "went", "signin", "error", "moved", "unknown"}

Free == {c \in Cards : card[c] = "none"}
\* The bound: full two-trouble / two-ask exploration on company money mail, and single-trouble
\* exploration across the other mailbox/money authority modes (shared non-money, co-owner personal
\* money/non-money, member personal) so TLC checks every authority, claim, and crash rule in seconds.
FullMode == mailbox = "shared" /\ money
Trouble == remakes + expiries + errors + restarts + switches + revokes
Calm == Trouble < (IF FullMode THEN 2 ELSE 1)
MaxAsks == IF FullMode THEN 2 ELSE 1
NewCard(c) == CHOOSE x \in Free : \A y \in Free : x <= y

LiveOwnerLevel(p) == p = "owner" \/ (p = "coowner" /\ ~authRevoked)

(* confirmRefusal (ConnectionsService.ts):
   - Shared company mailbox: live owner level always; mailbox holder only for non-money mail while
     holding the handover; ordinary members never.
   - Personal mailbox: only that person while still on the team, never another person (not even
     the owner for a co-owner's or member's mailbox), and never a non-owner for money-carrying mail. *)
MayConfirm(p) ==
  CASE mailbox = "shared" ->
         LiveOwnerLevel(p) \/ (p = "holder" /\ ~authRevoked /\ ~money)
    [] mailbox = "personal_coowner" ->
         p = "coowner" /\ (~money \/ LiveOwnerLevel(p))
    [] mailbox = "personal_member" ->
         p = "member" /\ ~authRevoked /\ ~money

TapAllowed(p) ==
  \/ MayConfirm(p)
  \/ Broken = "member-confirms"
  \/ (Broken = "owner-confirms-personal" /\ mailbox \in {"personal_coowner", "personal_member"} /\ p = "owner")
  \/ (Broken = "holder-confirms-money" /\ mailbox = "shared" /\ money /\ p = "holder" /\ ~authRevoked)
  \/ (Broken = "personal-member-money" /\ mailbox = "personal_member" /\ money /\ p = "member" /\ ~authRevoked)

Init ==
  /\ mailbox \in Mailboxes
  /\ money \in BOOLEAN
  /\ authRevoked = FALSE
  /\ badAuthSend = FALSE
  /\ badMoneyAuthSend = FALSE
  /\ card = [c \in Cards |-> "none"]
  /\ text = [c \in Cards |-> 0]
  /\ doc = [c \in Cards |-> 0]
  /\ why = [c \in Cards |-> ""]
  /\ next = [c \in Cards |-> None]
  /\ by = [c \in Cards |-> ""]
  /\ tapLate = [c \in Cards |-> FALSE]
  /\ oldFile = [c \in Cards |-> FALSE]
  /\ job = [c \in Cards |-> "idle"]
  /\ owes = [c \in Cards |-> FALSE]
  /\ went = [c \in Cards |-> 0]
  /\ wentDoc = [c \in Cards |-> 0]
  /\ look = [c \in Cards |-> ""]
  /\ pending = None
  /\ latestDoc = 1
  /\ account = "ok"
  /\ signedAs = "A" /\ label = "A" /\ gen = 0
  /\ cardAs = [c \in Cards |-> ""] /\ cardGen = [c \in Cards |-> 0] /\ wentAs = [c \in Cards |-> ""]
  /\ asks = 0 /\ restarts = 0 /\ remakes = 0 /\ expiries = 0 /\ errors = 0 /\ switches = 0 /\ revokes = 0

(* signedInAsShown (ConnectionsService.ts): the card's account and generation are the
   connection's now. Before this change nothing compared them. *)
AsShown(c) == (cardAs[c] = label /\ cardGen[c] = gen) \/ Broken \in {"old-reconnect", "no-account-bind"}

Olds(c) == {o \in Cards : o # c /\ card[o] = "open"}

(* connections/ConnectionsService.ts askFor: prepareMail reads the invoice's current file, the ask
   row is inserted and levelGate.ask posts the card; its bind (replaceOlder) marks the older open
   cards stale in the card's own transaction. On a member's personal mailbox, askFor refuses
   money-carrying mail before any ask is stored (unless broken variant "personal-member-money"). *)
AgentAsks ==
  /\ asks < MaxAsks /\ pending = None /\ Free # {}
  /\ ~(mailbox = "personal_member" /\ money /\ Broken # "personal-member-money")
  /\ LET c == NewCard(Free) IN
       /\ text' = [text EXCEPT ![c] = asks + 1]
       /\ doc' = [doc EXCEPT ![c] = latestDoc]
       /\ cardAs' = [cardAs EXCEPT ![c] = label]
       /\ cardGen' = [cardGen EXCEPT ![c] = gen]
       /\ IF Broken \in {"no-replace", "replace-after-post"}
            THEN /\ card' = [card EXCEPT ![c] = "open"]
                 /\ pending' = IF Broken = "replace-after-post" /\ Olds(c) # {} THEN c ELSE None
                 /\ UNCHANGED <<look, why, next>>
            ELSE /\ card' = [o \in Cards |-> IF o = c THEN "open"
                                            ELSE IF o \in Olds(c) THEN "stale" ELSE card[o]]
                 /\ why' = [o \in Cards |-> IF o \in Olds(c) THEN "replaced" ELSE why[o]]
                 /\ next' = [o \in Cards |-> IF o \in Olds(c) THEN c ELSE next[o]]
                 /\ pending' = None
  /\ asks' = asks + 1
  /\ UNCHANGED <<look, by, tapLate, oldFile, job, owes, went, wentDoc, latestDoc, account, restarts,
                 remakes, expiries, errors, signedAs, label, gen, wentAs, switches, auth>>

(* Only in the variant "replace-after-post", as the code was before: a later statement. *)
AgentReplacesOlder ==
  /\ pending # None
  /\ card' = [o \in Cards |-> IF o \in Olds(pending) THEN "stale" ELSE card[o]]
  /\ why' = [o \in Cards |-> IF o \in Olds(pending) THEN "replaced" ELSE why[o]]
  /\ next' = [o \in Cards |-> IF o \in Olds(pending) THEN pending ELSE next[o]]
  /\ pending' = None
  /\ UNCHANGED <<look, text, doc, by, tapLate, oldFile, job, owes, went, wentDoc, latestDoc, account, asks,
                 restarts, remakes, expiries, errors, acct, auth>>

NewerShowing(c) == \E n \in Cards : card[n] # "none" /\ text[n] > text[c]

(* All cards here concern the same invoice and audience. Card order stands for the order of
   earlier settled tries that earlierGone searches; a newer known result supersedes the warning.
   An unknown try whose look in Sent found nothing, as persisted, stands aside: the rule. *)
Missing(o) == why[o] = "unknown" /\ look[o] = "missing"
MayHaveGone(c) ==
  \E o \in Cards : o < c /\ why[o] = "unknown" /\ ~Missing(o)
    /\ ~\E n \in Cards : o < n /\ n < c /\ card[n] \in {"sent", "failed"} /\ ~Missing(n)

(* earlierGone as the code reads it. "no-persisted-miss": no look yet, or an unreadable one,
   clears the warning too; "newest-miss-wins": a newer try not found hides every older one. *)
Clears(o) ==
  /\ why[o] = "unknown"
  /\ \/ look[o] = "missing"
     \/ Broken = "no-persisted-miss" /\ look[o] \in {"", "unreadable"}
Warns(c) ==
  \E o \in Cards : o < c /\ why[o] = "unknown" /\ ~Clears(o)
    /\ ~\E n \in Cards : o < n /\ n < c /\ card[n] \in {"sent", "failed"}
                         /\ (Broken = "newest-miss-wins" \/ ~Clears(n))

(* connections/ConnectionsService.ts answerAsk, in the tap's transaction (work/cardAnswers.ts
   answerChoice), then sql.afterCommit forks sendAsked. *)
TapConfirm(p, c, checked) ==
  /\ card[c] # "none"
  /\ \/ /\ ~TapAllowed(p)
        /\ UNCHANGED vars
     \/ /\ TapAllowed(p)
        /\ \/ /\ card[c] # "open" /\ ~(Broken = "no-answered-check" /\ card[c] = "sending")
              /\ UNCHANGED vars
           \/ /\ card[c] = "open" \/ (Broken = "no-answered-check" /\ card[c] = "sending")
              /\ \/ /\ account = "expired"
                    /\ UNCHANGED vars
                 \/ /\ account = "ok" /\ ~AsShown(c)
                    /\ card' = [card EXCEPT ![c] = "stale"]
                    /\ why' = [why EXCEPT ![c] = "account"]
                    /\ job' = [job EXCEPT ![c] = "fresh"]
                    /\ owes' = [owes EXCEPT ![c] = TRUE]
                    /\ UNCHANGED <<look, text, doc, next, by, tapLate, oldFile, went, wentDoc, pending, latestDoc,
                                   account, asks, restarts, remakes, expiries, errors, acct, auth>>
                 \/ /\ account = "ok" /\ AsShown(c) /\ doc[c] # latestDoc /\ Broken # "no-file-check"
                    /\ card' = [card EXCEPT ![c] = "stale"]
                    /\ why' = [why EXCEPT ![c] = "doc"]
                    /\ job' = [job EXCEPT ![c] = "fresh"]
                    /\ owes' = [owes EXCEPT ![c] = TRUE]
                    /\ UNCHANGED <<look, text, doc, next, by, tapLate, oldFile, went, wentDoc, pending, latestDoc,
                                   account, asks, restarts, remakes, expiries, errors, acct, auth>>
                 \/ /\ account = "ok" /\ AsShown(c) /\ (doc[c] = latestDoc \/ Broken = "no-file-check")
                    /\ ~(FullMode /\ p = "coowner" /\ c > 1)
                    /\ checked \/ ~Warns(c) \/ Broken = "no-sent-check"
                    /\ why' = IF ~checked /\ MayHaveGone(c)
                                  THEN [why EXCEPT ![c] = "unchecked"] ELSE why
                    /\ card' = [card EXCEPT ![c] = "sending"]
                    /\ by' = [by EXCEPT ![c] = p]
                    /\ tapLate' = [tapLate EXCEPT ![c] = tapLate[c] \/ NewerShowing(c)]
                    /\ oldFile' = [oldFile EXCEPT ![c] = oldFile[c] \/ doc[c] # latestDoc]
                    /\ job' = [job EXCEPT ![c] = "queued"]
                    /\ UNCHANGED <<look, text, doc, next, owes, went, wentDoc, pending, latestDoc, account,
                                   asks, restarts, remakes, expiries, errors, acct, auth>>

TapCancel(p, c) ==
  /\ card[c] = "open" /\ TapAllowed(p)
  /\ ~(FullMode /\ p = "coowner")
  /\ card' = [card EXCEPT ![c] = "declined"]
  /\ UNCHANGED <<look, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
                 latestDoc, account, asks, restarts, remakes, expiries, errors, acct, auth>>

(* connections/ConnectionsService.ts sendAsk transactional claim: checks state='sending' and
   dispatched_at IS NULL, re-checks confirmRefusal, signInLapsed, and askBlocked (signedInAsShown,
   attachmentsCurrent), then atomically sets dispatched_at before calling the provider. A concurrent
   sendAsk sees dispatched_at IS NOT NULL and returns without dispatching (unless "no-claim-guard"). *)
ClaimSend(c) ==
  /\ card[c] = "sending"
  /\ \/ /\ job[c] = "queued"
        /\ \/ /\ ~MayConfirm(by[c])
              /\ ~(Broken = "no-dispatch-auth-check" /\ ~money)
              /\ ~(Broken = "no-dispatch-money-auth-check" /\ money)
              /\ Broken \notin {"member-confirms", "owner-confirms-personal",
                                "holder-confirms-money", "personal-member-money"}
              /\ card' = [card EXCEPT ![c] = "failed"]
              /\ why' = [why EXCEPT ![c] = "revoked"]
              /\ job' = [job EXCEPT ![c] = "idle"]
              /\ owes' = [owes EXCEPT ![c] = FALSE]
              /\ UNCHANGED <<badAuthSend, badMoneyAuthSend>>
           \/ /\ (MayConfirm(by[c])
                  \/ (Broken = "no-dispatch-auth-check" /\ ~money)
                  \/ (Broken = "no-dispatch-money-auth-check" /\ money)
                  \/ Broken \in {"member-confirms", "owner-confirms-personal",
                                 "holder-confirms-money", "personal-member-money"})
              /\ \/ /\ account = "expired"
                    /\ card' = [card EXCEPT ![c] = "failed"]
                    /\ why' = [why EXCEPT ![c] = "signin"]
                    /\ job' = [job EXCEPT ![c] = "fresh"]
                    /\ owes' = [owes EXCEPT ![c] = TRUE]
                    /\ UNCHANGED <<badAuthSend, badMoneyAuthSend>>
                 \/ /\ account = "ok" /\ ~AsShown(c)
                    /\ card' = [card EXCEPT ![c] = "failed"]
                    /\ why' = [why EXCEPT ![c] = "moved"]
                    /\ job' = [job EXCEPT ![c] = "fresh"]
                    /\ owes' = [owes EXCEPT ![c] = TRUE]
                    /\ UNCHANGED <<badAuthSend, badMoneyAuthSend>>
                 \/ /\ account = "ok" /\ AsShown(c) /\ doc[c] # latestDoc /\ Broken # "no-file-check"
                    /\ card' = [card EXCEPT ![c] = "failed"]
                    /\ why' = [why EXCEPT ![c] = "doc"]
                    /\ job' = [job EXCEPT ![c] = "fresh"]
                    /\ owes' = [owes EXCEPT ![c] = TRUE]
                    /\ UNCHANGED <<badAuthSend, badMoneyAuthSend>>
                 \/ /\ account = "ok" /\ AsShown(c) /\ (doc[c] = latestDoc \/ Broken = "no-file-check")
                    /\ badAuthSend' = (badAuthSend \/ ~MayConfirm(by[c]))
                    /\ badMoneyAuthSend' = (badMoneyAuthSend \/ (money /\ ~LiveOwnerLevel(by[c])))
                    /\ job' = [job EXCEPT ![c] = "claimed"]
                    /\ UNCHANGED <<card, why, owes>>
     \/ \* Concurrent sendAsk racing an already-claimed send: no-op unless "no-claim-guard" is broken.
        /\ Dispatched(c) /\ job[c] = "went" /\ Broken = "no-claim-guard"
        /\ job' = [job EXCEPT ![c] = "claimed"]
        /\ UNCHANGED <<card, why, owes, badAuthSend, badMoneyAuthSend>>
  /\ UNCHANGED <<look, text, doc, next, by, tapLate, oldFile, went, wentDoc, pending, latestDoc,
                 account, asks, restarts, remakes, expiries, errors, acct,
                 mailbox, money, authRevoked, revokes>>

(* sendAsk: only a claimed ask in 'sending'; withSignIn calls the provider with the card's own files
   (Sending.ts sendMail, filesOf by attachmentId and sha256), after asShown reads the connection
   again with the token in hand. *)
ProviderSends(c) ==
  /\ job[c] = "claimed" /\ card[c] = "sending"
  /\ \/ /\ account = "expired"
        /\ job' = [job EXCEPT ![c] = "signin"]
        /\ UNCHANGED <<look, went, wentDoc, wentAs, errors>>
     \/ /\ account = "ok" /\ ~AsShown(c)
        /\ job' = [job EXCEPT ![c] = "moved"]
        /\ UNCHANGED <<look, went, wentDoc, wentAs, errors>>
     \/ /\ account = "ok" /\ AsShown(c)
        /\ went' = [went EXCEPT ![c] = went[c] + 1]
        /\ wentDoc' = [wentDoc EXCEPT ![c] = IF Broken = "send-latest-file" THEN latestDoc ELSE doc[c]]
        /\ wentAs' = [wentAs EXCEPT ![c] = signedAs]
        /\ job' = [job EXCEPT ![c] = "went"]
        /\ UNCHANGED errors
     \/ /\ account = "ok" /\ AsShown(c) /\ errors < 1 /\ Calm
        /\ \/ /\ job' = [job EXCEPT ![c] = "error"]
              /\ UNCHANGED <<look, went, wentDoc, wentAs>>
           \/ /\ job' = [job EXCEPT ![c] = "unknown"]
              /\ \/ UNCHANGED <<look, went, wentDoc, wentAs>>
                 \/ /\ went' = [went EXCEPT ![c] = went[c] + 1]
                    /\ wentDoc' = [wentDoc EXCEPT ![c] = doc[c]]
                    /\ wentAs' = [wentAs EXCEPT ![c] = signedAs]
        /\ errors' = errors + 1
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, owes, pending, latestDoc, account,
                 asks, restarts, remakes, expiries, signedAs, label, gen, cardAs, cardGen, switches, auth>>

(* sendAsk's finish: sent, or failed with the same mail returned for a fresh card; owes_card is set
   in the same UPDATE as the failure. *)
SendRecorded(c) ==
  /\ job[c] \in {"went", "signin", "error", "moved", "unknown"}
  /\ card' = [card EXCEPT ![c] = IF job[c] = "went" THEN "sent" ELSE "failed"]
  /\ why' = [why EXCEPT ![c] = IF job[c] = "went" THEN "" ELSE job[c]]
  /\ job' = [job EXCEPT ![c] = IF job[c] = "went" \/ (job[c] = "error" /\ Broken = "error-loses-mail")
                                THEN "idle" ELSE "fresh"]
  /\ owes' = [owes EXCEPT ![c] = job'[c] = "fresh"]
  /\ UNCHANGED <<look, text, doc, next, by, tapLate, oldFile, went, wentDoc, pending, latestDoc, account, asks,
                 restarts, remakes, expiries, errors, acct, auth>>

Newer(c) == {n \in Cards : card[n] # "none" /\ text[n] > text[c]}

(* cardAnswers.ts showOutcome: freshAsk inserts the same mail with the current files and chat.ask
   posts it, unless the agent asked for this mail again since (superseded): then that card stands.
   Either way the failed ask owes no card any more (bind, or freshAsk on superseded). chat.ask is
   idempotent on its clientMessageId, so a restart between posting and binding re-binds the same
   card rather than posting a second one. *)
FreshCard(c) ==
  /\ job[c] = "fresh"
  /\ IF Newer(c) # {} /\ Broken # "copy-beside-correction"
       THEN /\ next' = [next EXCEPT ![c] = CHOOSE n \in Newer(c) : TRUE]
            /\ UNCHANGED <<look, card, text, doc, cardAs, cardGen>>
       ELSE /\ Free # {}
            /\ LET n == NewCard(Free) IN
                 /\ card' = [card EXCEPT ![n] = "open"]
                 /\ text' = [text EXCEPT ![n] = text[c]]
                 /\ doc' = [doc EXCEPT ![n] = latestDoc]
                 /\ cardAs' = [cardAs EXCEPT ![n] = label]
                 /\ cardGen' = [cardGen EXCEPT ![n] = gen]
                 /\ next' = [next EXCEPT ![c] = n]
  /\ job' = [job EXCEPT ![c] = "idle"]
  /\ owes' = [owes EXCEPT ![c] = FALSE]
  /\ UNCHANGED <<look, why, by, tapLate, oldFile, went, wentDoc, pending, latestDoc, account, asks, restarts,
                 remakes, expiries, errors, signedAs, label, gen, wentAs, switches, auth>>

(* The server stops and starts: forked after-tap fibers are gone; every row stays. layer.ts then
   runs resumeInterruptedSends for asks still sending from before the start, and for failed asks
   that still owe their new card (interruptedSends, owes_card). Any ask with dispatched_at set
   before the crash ends with unknown delivery (MAY_HAVE_GONE), never resent on its own. *)
Restart ==
  /\ restarts < 1 /\ Calm
  /\ restarts' = restarts + 1
  /\ job' = [c \in Cards |-> IF card[c] = "sending" /\ Broken # "no-resume"
                               THEN IF Dispatched(c) /\ Broken # "restart-forgets-dispatch"
                                      THEN "recover-unknown" ELSE "recover"
                            ELSE IF owes[c] /\ Broken # "no-owed-card" THEN "fresh" ELSE "idle"]
  /\ pending' = None
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, owes, went, wentDoc, latestDoc,
                 account, asks, remakes, expiries, errors, acct, auth>>

(* interruptedSends: failed, "may or may not have gone" when dispatched_at IS NOT NULL, the same
   mail on a fresh card. *)
Recovered(c) ==
  /\ job[c] \in {"recover", "recover-unknown"} /\ card[c] = "sending"
  /\ card' = [card EXCEPT ![c] = "failed"]
  /\ why' = [why EXCEPT ![c] = IF job[c] = "recover-unknown" THEN "unknown" ELSE "restart"]
  /\ job' = [job EXCEPT ![c] = "fresh"]
  /\ owes' = [owes EXCEPT ![c] = TRUE]
  /\ UNCHANGED <<look, text, doc, next, by, tapLate, oldFile, went, wentDoc, pending, latestDoc, account, asks,
                 restarts, remakes, expiries, errors, acct, auth>>

(* connections/ConnectionsService.ts lookInSent, five minutes after an unknown try: one read of
   that mailbox's Sent, under its fence, and one write of what it saw on the try. It sends nothing;
   in the variant "look-sends", a look that finds nothing confirms the mail's new card itself. *)
LookInSent(c) ==
  /\ why[c] = "unknown" /\ look[c] = ""
  /\ \E seen \in {"found", "missing", "unreadable"} :
       /\ look' = [look EXCEPT ![c] = seen]
       /\ IF Broken = "look-sends" /\ seen = "missing" /\ next[c] # None /\ card[next[c]] = "open"
            THEN /\ card' = [card EXCEPT ![next[c]] = "sending"]
                 /\ job' = [job EXCEPT ![next[c]] = "claimed"]
            ELSE UNCHANGED <<card, job>>
  /\ UNCHANGED <<text, doc, why, next, by, tapLate, oldFile, owes, went, wentDoc, pending, latestDoc,
                 account, asks, restarts, remakes, expiries, errors, acct, auth>>

(* A co-owner is demoted to member, a teammate's mailbox handover is revoked, or a member is
   removed from the team while a card waits or after Confirm before sendAsk claims it. *)
RevokeAuthority ==
  /\ ~authRevoked /\ revokes < 1 /\ Calm
  /\ IF FullMode
       THEN \E c \in Cards : card[c] = "sending" /\ by[c] = "coowner" /\ job[c] = "queued"
       ELSE \E c \in Cards : card[c] \in {"open", "sending"}
  /\ ~(mailbox = "personal_member" /\ money)
  /\ authRevoked' = TRUE /\ revokes' = revokes + 1
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc,
                 pending, latestDoc, account, asks, restarts, remakes, expiries, errors, acct,
                 mailbox, money, badAuthSend, badMoneyAuthSend>>

SignInExpires ==
  /\ account = "ok" /\ expiries < 1 /\ Calm
  /\ account' = "expired" /\ expiries' = expiries + 1
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
                 latestDoc, asks, restarts, remakes, errors, acct, auth>>

SignInAgain ==
  /\ account = "expired" /\ account' = "ok"
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
                 latestDoc, asks, restarts, remakes, expiries, errors, acct, auth>>

(* ConnectionsService.ts signInFinish, again: the mail account is signed in again as someone
   else, and Google's profile lookup may fail so Avalon can't read who. A known other account is
   refused (#350); an unreadable one is now refused too, before any token is kept. In the variants,
   as the code was, it is kept: under the old label ("old-reconnect"), or moving the generation as
   a sign-in to a service that names no account does ("no-account-bind", with no check after). *)
SignInAsOther(readable) ==
  /\ switches < 1 /\ Calm /\ signedAs = "A"
  /\ ~readable /\ Broken \in {"old-reconnect", "no-account-bind"}
  /\ signedAs' = "B" /\ account' = "ok" /\ switches' = switches + 1
  /\ gen' = IF Broken = "no-account-bind" THEN gen + 1 ELSE gen
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
                 latestDoc, asks, restarts, remakes, expiries, errors, label, cardAs, cardGen, wentAs, auth>>

InvoiceRemade ==
  /\ remakes < 1 /\ Calm
  /\ latestDoc' = latestDoc + 1 /\ remakes' = remakes + 1
  /\ UNCHANGED <<look, card, text, doc, why, next, by, tapLate, oldFile, job, owes, went, wentDoc, pending,
                 account, asks, restarts, expiries, errors, acct, auth>>

Next ==
  \/ AgentAsks \/ AgentReplacesOlder
  \/ \E p \in People, c \in Cards, checked \in BOOLEAN : TapConfirm(p, c, checked) \/ TapCancel(p, c)
  \/ \E c \in Cards : ClaimSend(c) \/ ProviderSends(c) \/ SendRecorded(c) \/ FreshCard(c)
                    \/ Recovered(c) \/ LookInSent(c)
  \/ Restart \/ RevokeAuthority \/ SignInExpires \/ SignInAgain \/ InvoiceRemade
  \/ \E readable \in BOOLEAN : SignInAsOther(readable)

Fair == /\ WF_vars(AgentReplacesOlder)
        /\ \A c \in Cards : WF_vars(ClaimSend(c)) /\ WF_vars(ProviderSends(c))
                            /\ WF_vars(SendRecorded(c)) /\ WF_vars(FreshCard(c))
                            /\ WF_vars(Recovered(c))
        /\ WF_vars(SignInAgain)

Spec == Init /\ [][Next]_vars /\ Fair

------------------------------------------------------------------------------------------------
RetryNeedsSentCheck == \A c \in Cards : why[c] # "unchecked"
SentAtMostOnce == \A c \in Cards : went[c] <= 1
MemberNeverSends ==
  /\ ~badAuthSend
  /\ \A c \in Cards :
       went[c] > 0 =>
         /\ by[c] # ""
         /\ (money => by[c] \in OwnerLevel)
         /\ (mailbox = "shared" /\ ~money => by[c] \in OwnerLevel \/ by[c] = "holder")
         /\ (mailbox = "personal_coowner" => by[c] = "coowner")
         /\ (mailbox = "personal_member" => by[c] = "member" /\ ~money)
MoneyNeedsOwner ==
  /\ ~badMoneyAuthSend
  /\ \A c \in Cards : (went[c] > 0 /\ money) => by[c] \in OwnerLevel
PersonalMailboxIsolated ==
  \A c \in Cards :
    went[c] > 0 =>
      /\ (mailbox = "personal_coowner" => by[c] = "coowner")
      /\ (mailbox = "personal_member" => by[c] = "member")
DispatchCrashMarkedUnknown ==
  \A c \in Cards : (card[c] = "failed" /\ went[c] > 0) => why[c] = "unknown"
SentAsShown == \A c \in Cards : went[c] > 0 => wentDoc[c] = doc[c]
ReplacedNeverSends == \A c \in Cards : went[c] > 0 => ~tapLate[c] /\ why[c] # "replaced"
\* A CONSTRAINT: a broken variant can send without end; TLC stops exploring past two sends.
SendsBounded == \A c \in Cards : went[c] <= 2
OutdatedNeverSends == \A c \in Cards : went[c] > 0 => ~oldFile[c]
ModelHasRoom == \A c \in Cards : job[c] = "fresh" => Free # {}
SentFromShownAccount == \A c \in Cards : went[c] > 0 => wentAs[c] = cardAs[c]

ConfirmedSettles == \A c \in Cards : card[c] = "sending" ~> card[c] \in {"sent", "failed"}
\* "Comes back": on a new card, or on the newer card the agent itself put up for this mail.
\* Authority revocation at dispatch closes the ask without re-offering a fresh card (owes_card = 0).
FailureComesBack ==
  \A c \in Cards : ((card[c] = "failed" /\ why[c] # "revoked") \/ (card[c] = "stale" /\ why[c] \in {"doc", "account"}))
                    ~> (next[c] # None \/ Newer(c) # {})
=============================================================================
