---------------------------- MODULE Social ----------------------------
(* A week of social posts: Social drafts and shows them on one card per group, the owner removes
   and taps Confirm, Kin hands each post to the posting service, Social may edit a scheduled post
   before it starts publishing (taking it back and reopening Confirm), the owner may Undo or Retry,
   the service posts or fails, accounts move, keys change and Kin restarts. Each action names the
   code it stands for (paths under apps/server/src/kin/social). One action is one transaction, or
   one step of the scheduler's pass. *)
EXTENDS Naturals, FiniteSets

CONSTANTS Broken, Posts

\* Post 3 is a client's; the others are the company's own. Post 2 is a second post on the company's
\* card that is only shown, removed or confirmed, never handed over, and "gone" once the card is
\* confirmed: it keeps the state space small.
Grp(p) == IF p = 3 THEN "client" ELSE "own"
Full == Posts \ {2}
Groups == {"own", "client"}
Accounts == {"a1", "a2"}
\* The accounts each group's profile held when it was connected (kin_social_groups.accounts_json).
Home == [a \in Accounts |-> IF a = "a1" THEN "own" ELSE "client"]
\* Idempotency keys one post can use: one per Confirm (1 before edit, 2 after an in-place edit or
\* in the broken new-key-per-attempt variant).
Keys == {1, 2}
After == {"due", "late"}

VARIABLES
  st,          \* kin_social_posts.state; "none" before Social drafts it, "gone" for post 2 (above)
  ver,         \* the post's wording and time: 2 after an edit
  acct,        \* kin_social_posts.account_id
  shown,       \* the version the group's card showed for it (its digest)
  removedEver, \* the owner removed it from a card
  drawn, replaced, confirmed, \* per group: the week card
  conShown,    \* the version Confirm signed for it
  attempted,   \* kin_social_posts.attempt_at: a schedule call may have reached the service
  sid,         \* kin_social_posts.service_post_id is saved
  pc,          \* the pass's step for this post: "called" while the service's answer is unsaved
  lateOk,      \* confirmed_at is after its time: the owner's Retry allows posting late
  retried, reason, tried,
  svc,         \* the posting service's entries for this post, one per idempotency key
  svcVer, svcProf, calls,
  prof,        \* which group's profile each account is in at the service now
  reach,       \* the profiles each group's key reaches now
  clock,       \* "before" the Undo window closes, "closing", "due", "late" (Kin was off at its time)
  edits, restarts, errors, moves, widens

post == <<st, ver, acct, shown, removedEver, conShown, attempted, sid, pc, lateOk,
          retried, reason, tried>>
card == <<drawn, replaced, confirmed>>
service == <<svc, svcVer, svcProf, calls, prof, reach>>
trouble == <<edits, restarts, errors, moves, widens>>
vars == <<post, card, service, clock, trouble>>

\* The bound: at most two kinds of trouble in one run, each at most once.
Trouble == restarts + errors + moves + widens
Calm == Trouble < 2
Idle == \A q \in Posts : pc[q] = "idle"
Key(p) == IF calls[p] = 0 THEN (IF ver[p] = 0 THEN 1 ELSE ver[p]) ELSE calls[p]

\* A post that ends posted or cancelled is never handed over, read, retried or cancelled again, so
\* what only those steps read is cleared: the end state keeps no copy for each path that led there.
Pass == <<attempted, sid, calls, lateOk, retried, tried>>
EndPass(p) ==
  /\ attempted' = [attempted EXCEPT ![p] = FALSE] /\ sid' = [sid EXCEPT ![p] = FALSE]
  /\ calls' = [calls EXCEPT ![p] = 0] /\ lateOk' = [lateOk EXCEPT ![p] = FALSE]
  /\ retried' = [retried EXCEPT ![p] = FALSE] /\ tried' = [tried EXCEPT ![p] = FALSE]

Init ==
  /\ st = [p \in Posts |-> "none"] /\ ver = [p \in Posts |-> 0] /\ acct = [p \in Posts |-> ""]
  /\ shown = [p \in Posts |-> 0] /\ removedEver = [p \in Posts |-> FALSE]
  /\ drawn = [g \in Groups |-> FALSE] /\ replaced = [g \in Groups |-> FALSE]
  /\ confirmed = [g \in Groups |-> FALSE]
  /\ conShown = [p \in Posts |-> 0]
  /\ attempted = [p \in Posts |-> FALSE] /\ sid = [p \in Posts |-> FALSE]
  /\ pc = [p \in Posts |-> "idle"] /\ lateOk = [p \in Posts |-> FALSE]
  /\ retried = [p \in Posts |-> FALSE] /\ reason = [p \in Posts |-> ""]
  /\ tried = [p \in Posts |-> FALSE]
  /\ svc = [p \in Posts |-> [k \in Keys |-> "none"]]
  /\ svcVer = [p \in Posts |-> [k \in Keys |-> 0]]
  /\ svcProf = [p \in Posts |-> [k \in Keys |-> ""]]
  /\ calls = [p \in Posts |-> 0]
  /\ prof = Home /\ reach = [g \in Groups |-> {g}]
  /\ clock = "before"
  /\ edits = 0 /\ restarts = 0 /\ errors = 0 /\ moves = 0 /\ widens = 0

(* SocialService.ts draft: Kin refuses an account outside the post's group. *)
AgentDrafts(p, a) ==
  /\ st[p] = "none" /\ Home[a] = Grp(p)
  /\ st' = [st EXCEPT ![p] = "draft"] /\ ver' = [ver EXCEPT ![p] = 1]
  /\ acct' = [acct EXCEPT ![p] = a]
  /\ UNCHANGED <<shown, removedEver, conShown, attempted, sid, pc, lateOk, retried,
                 reason, tried, card, service, clock, trouble>>

(* SocialService.ts draft with postId: a draft or proposed post changes (a proposed post goes back
   to draft and marks its card replaced). Editing a scheduled post before it starts publishing
   first marks the row unconfirmed (reason = "edit-unknown"), then cancels at the service
   (EditCancels) and saves back to proposed on the same card with Confirm reopened (EditSaves);
   if the post was already gone at the service, no cancel is needed. Editing a post that is
   publishing or posted is refused (broken variant edit-after-confirm). *)
AgentEdits(p) ==
  /\ edits < 1
  /\ \/ /\ st[p] \in {"draft", "proposed"}
        /\ ver' = [ver EXCEPT ![p] = 2]
        /\ IF st[p] = "proposed" /\ Broken # "no-replace-no-digest"
             THEN /\ st' = [st EXCEPT ![p] = "draft"]
                  /\ replaced' = [replaced EXCEPT ![Grp(p)] = TRUE]
             ELSE UNCHANGED <<st, replaced>>
        /\ UNCHANGED <<shown, conShown, attempted, sid, pc, calls, lateOk, retried, reason, tried,
                       confirmed, svc>>
     \/ /\ st[p] = "scheduled" /\ sid[p] /\ clock \notin After /\ Idle
        /\ svc[p][Key(p)] = "scheduled"
        /\ reason' = [reason EXCEPT ![p] = IF Broken = "edit-no-claim" THEN "" ELSE "edit-unknown"]
        /\ pc' = [pc EXCEPT ![p] = "edit-claimed"]
        /\ UNCHANGED <<st, ver, shown, conShown, attempted, sid, calls, lateOk, retried, tried,
                       replaced, confirmed, svc>>
     \/ /\ st[p] = "scheduled" /\ sid[p] /\ clock \notin After /\ Idle
        /\ svc[p][Key(p)] = "cancelled"
        /\ ver' = [ver EXCEPT ![p] = 2]
        /\ st' = [st EXCEPT ![p] = "proposed"]
        /\ shown' = [shown EXCEPT ![p] = 2]
        /\ confirmed' = [confirmed EXCEPT ![Grp(p)] = FALSE]
        /\ conShown' = [conShown EXCEPT ![p] = 0]
        /\ reason' = [reason EXCEPT ![p] = ""]
        /\ EndPass(p)
        /\ UNCHANGED <<pc, replaced, svc>>
     \/ /\ Broken = "edit-after-confirm"
        /\ (st[p] \in {"scheduling", "posted"} \/ (st[p] = "scheduled" /\ clock \in After))
        /\ ver' = [ver EXCEPT ![p] = 2]
        /\ IF st[p] = "scheduling"
             THEN UNCHANGED conShown
             ELSE conShown' = [conShown EXCEPT ![p] = 0]
        /\ UNCHANGED <<st, shown, attempted, sid, pc, calls, lateOk, retried, reason, tried,
                       replaced, confirmed, svc>>
  /\ edits' = edits + 1
  /\ UNCHANGED <<acct, removedEver, drawn, svcVer, svcProf, prof, reach, clock,
                 restarts, errors, moves, widens>>

(* SocialService.ts draft: cancel the scheduled post at the service after the claim is written.
   Only a post still scheduled (or already gone/cancelled) is taken back; if the service has
   already published or failed it, DELETE is refused and the claim is restored. *)
EditCancels(p) ==
  /\ pc[p] = "edit-claimed"
  /\ IF svc[p][Key(p)] \in {"scheduled", "cancelled"}
       THEN /\ svc' = [svc EXCEPT ![p][Key(p)] = "cancelled"]
            /\ pc' = [pc EXCEPT ![p] = "editing"]
            /\ UNCHANGED reason
       ELSE /\ pc' = [pc EXCEPT ![p] = "idle"]
            /\ reason' = [reason EXCEPT ![p] = IF st[p] = "scheduled" THEN "" ELSE reason[p]]
            /\ UNCHANGED svc
  /\ UNCHANGED <<st, ver, acct, shown, removedEver, conShown, attempted, sid, lateOk, retried,
                 tried, card, svcVer, svcProf, calls, prof, reach, clock, trouble>>

(* SocialService.ts draft saveEdit: guarded UPDATE matching state = 'scheduled' plus card refresh. *)
EditSaves(p) ==
  /\ pc[p] = "editing"
  /\ IF st[p] = "scheduled"
       THEN /\ ver' = [ver EXCEPT ![p] = 2]
            /\ st' = [st EXCEPT ![p] = "proposed"]
            /\ shown' = [shown EXCEPT ![p] = 2]
            /\ confirmed' = [confirmed EXCEPT ![Grp(p)] = FALSE]
            /\ conShown' = [conShown EXCEPT ![p] = 0]
            /\ reason' = [reason EXCEPT ![p] = ""]
            /\ EndPass(p)
       ELSE UNCHANGED <<ver, st, shown, confirmed, conShown, reason, Pass>>
  /\ pc' = [pc EXCEPT ![p] = "idle"]
  /\ UNCHANGED <<acct, removedEver, drawn, replaced, svc, svcVer, svcProf, prof, reach, clock,
                 trouble>>

(* SocialService.ts draft: cancel reply lost after DELETE landed; keeps unconfirmed mark for read. *)
EditCancelLost(p) ==
  /\ pc[p] = "editing" /\ Calm
  /\ pc' = [pc EXCEPT ![p] = "idle"] /\ errors' = errors + 1
  /\ reason' = [reason EXCEPT ![p] =
                 IF st[p] = "scheduled" /\ Broken # "edit-no-claim" THEN "edit-unknown" ELSE reason[p]]
  /\ UNCHANGED <<st, ver, acct, shown, removedEver, conShown, attempted, sid, lateOk, retried,
                 tried, card, service, clock, edits, restarts, moves, widens>>

(* SocialService.ts draft: saveEdit failed after DELETE succeeded; fallback marks it cancelled. *)
EditSaveFailed(p) ==
  /\ pc[p] = "editing" /\ Calm
  /\ pc' = [pc EXCEPT ![p] = "idle"] /\ errors' = errors + 1
  /\ IF st[p] = "scheduled" /\ Broken # "edit-no-claim"
       THEN /\ st' = [st EXCEPT ![p] = "cancelled"]
            /\ reason' = [reason EXCEPT ![p] = ""]
            /\ EndPass(p)
       ELSE UNCHANGED <<st, reason, Pass>>
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, card, svc, svcVer, svcProf, prof, reach,
                 clock, edits, restarts, moves, widens>>

(* SocialService.ts week and cards.ts writeWeekCard: the group's drafts still to come, on one
   card that shows each post as it is now. *)
ShowWeek(g) ==
  /\ ~drawn[g] \/ replaced[g]
  /\ LET ds == {p \in Posts : Grp(p) = g /\ st[p] \in {"draft", "proposed"}} IN
       /\ ds # {}
       /\ st' = [p \in Posts |-> IF p \in ds THEN "proposed" ELSE st[p]]
       /\ shown' = [p \in Posts |-> IF p \in ds THEN ver[p] ELSE shown[p]]
  /\ drawn' = [drawn EXCEPT ![g] = TRUE] /\ replaced' = [replaced EXCEPT ![g] = FALSE]
  /\ confirmed' = [confirmed EXCEPT ![g] = FALSE]
  /\ UNCHANGED <<ver, acct, removedEver, conShown, attempted, sid, pc, lateOk,
                 retried, reason, tried, service, clock, trouble>>

(* cards.ts applyWeekTap "remove". *)
OwnerRemoves(p) ==
  /\ st[p] = "proposed" /\ ~replaced[Grp(p)]
  /\ st' = [st EXCEPT ![p] = "removed"] /\ removedEver' = [removedEver EXCEPT ![p] = TRUE]
  /\ UNCHANGED <<ver, acct, shown, conShown, attempted, sid, pc, lateOk, retried,
                 reason, tried, card, service, clock, trouble>>

(* cards.ts applyWeekTap "confirm": refused on a replaced card, or when the rows no longer match
   the digest the card showed; then every post still proposed is confirmed. The company's card is
   never drawn again, so post 2 has nothing left to do: Confirm clears it to "gone", and no later
   state keeps a copy for each way it ended. A removed post 2 that Confirm took stays as it is,
   because that breaks RemovedNeverScheduled. *)
OwnerConfirms(g) ==
  /\ drawn[g] /\ ~confirmed[g] /\ ~replaced[g]
  /\ LET ps == {p \in Posts : Grp(p) = g /\ st[p] = "proposed"}
         on == IF Broken = "confirm-all-on-card"
                 THEN ps \cup {p \in Posts : Grp(p) = g /\ st[p] = "removed"}
                 ELSE ps
         gone == {p \in Posts : p = 2 /\ g = "own" /\ ~(p \in on /\ removedEver[p])}
     IN /\ ps # {}
        /\ (\A p \in ps : shown[p] = ver[p]) \/ Broken = "no-replace-no-digest"
        /\ st' = [p \in Posts |->
                   IF p \in gone THEN "gone" ELSE IF p \in on THEN "scheduling" ELSE st[p]]
        /\ ver' = [p \in Posts |-> IF p \in gone THEN 0 ELSE ver[p]]
        /\ acct' = [p \in Posts |-> IF p \in gone THEN "" ELSE acct[p]]
        /\ shown' = [p \in Posts |-> IF p \in gone THEN 0 ELSE shown[p]]
        /\ removedEver' = [p \in Posts |-> IF p \in gone THEN FALSE ELSE removedEver[p]]
        /\ conShown' = [p \in Posts |->
                         IF p \in gone THEN 0 ELSE IF p \in on THEN shown[p] ELSE conShown[p]]
  /\ confirmed' = [confirmed EXCEPT ![g] = TRUE]
  /\ UNCHANGED <<attempted, sid, pc, lateOk, retried, reason, tried, drawn, replaced, service,
                 clock, trouble>>

\* Refused for its account: "nothing was sent" only when no earlier attempt may have reached the service.
AccountReason(p) == IF attempted[p] /\ Broken # "old-account-message" THEN "account-unknown" ELSE "account"

(* SocialService.ts handOver, one step of the pass (single permit, so one post at a time). A post
   handed over before (a Retry of a failed one) is retried at the service. One confirmed for a time
   that passed while Kin was off fails, saying whether an earlier attempt may have reached the
   service. Otherwise the group's key must reach exactly its profile and the account be in it now;
   attempt_at is written before the call, and the call carries the post's idempotency key. *)
KinHandsOver(p) ==
  /\ st[p] = "scheduling" /\ Idle
  /\ ~(Broken = "no-resume" /\ attempted[p])
  /\ IF sid[p] THEN
       /\ svc[p][Key(p)] = "failed"
       /\ svc' = [svc EXCEPT ![p][Key(p)] = "scheduled"]
       /\ st' = [st EXCEPT ![p] = "scheduled"]
       /\ UNCHANGED <<reason, attempted, pc, svcVer, svcProf, calls>>
     ELSE IF clock = "late" /\ ~lateOk[p] THEN
       /\ st' = [st EXCEPT ![p] = "failed"]
       /\ reason' = [reason EXCEPT ![p] =
            IF attempted[p] /\ Broken # "old-late-message" THEN "late-unknown" ELSE "late-unsent"]
       /\ UNCHANGED <<attempted, pc, svc, svcVer, svcProf, calls>>
     ELSE IF Broken # "no-send-check" /\ ~(reach[Grp(p)] = {Grp(p)} /\ prof[acct[p]] = Grp(p)) THEN
       /\ st' = [st EXCEPT ![p] = "failed"] /\ reason' = [reason EXCEPT ![p] = AccountReason(p)]
       /\ UNCHANGED <<attempted, pc, svc, svcVer, svcProf, calls>>
     ELSE IF attempted[p] /\ Broken # "new-key-per-attempt" THEN
       \* recoverId: read the existing entry, never create a second one.
       /\ pc' = [pc EXCEPT ![p] = "called"]
       /\ UNCHANGED <<st, reason, attempted, svc, svcVer, svcProf, calls>>
     ELSE
       LET k == IF Broken = "new-key-per-attempt" THEN calls[p] + 1 ELSE ver[p] IN
       /\ k \in Keys
       /\ attempted' = [attempted EXCEPT ![p] = TRUE]
       /\ calls' = [calls EXCEPT ![p] = k]
       /\ IF prof[acct[p]] \notin reach[Grp(p)]
            \* The service refuses an account the key can't reach.
            THEN /\ st' = [st EXCEPT ![p] = "failed"] /\ reason' = [reason EXCEPT ![p] = AccountReason(p)]
                 /\ UNCHANGED <<pc, svc, svcVer, svcProf>>
            ELSE /\ IF svc[p][k] = "none"
                      THEN /\ svc' = [svc EXCEPT ![p][k] = "scheduled"]
                           /\ svcVer' = [svcVer EXCEPT ![p][k] = ver[p]]
                           /\ svcProf' = [svcProf EXCEPT ![p][k] = prof[acct[p]]]
                      ELSE UNCHANGED <<svc, svcVer, svcProf>>
                 /\ pc' = [pc EXCEPT ![p] = "called"]
                 /\ UNCHANGED <<st, reason>>
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, sid, lateOk, retried, tried,
                 card, prof, reach, clock, trouble>>

(* handOver's end: the service id is saved whatever the post's state now (an Undo may have landed
   during the call), and a post still scheduling becomes scheduled. *)
KinSaves(p) ==
  /\ pc[p] = "called"
  /\ sid' = [sid EXCEPT ![p] = TRUE]
  /\ st' = [st EXCEPT ![p] = IF st[p] = "scheduling" THEN "scheduled" ELSE st[p]]
  /\ pc' = [pc EXCEPT ![p] = "idle"]
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, attempted, lateOk, retried,
                 reason, tried, card, service, clock, trouble>>

(* The service accepted a handover but its answer was lost. The next pass looks it up. *)
AnswerLost(p) ==
  /\ pc[p] = "called" /\ Calm
  /\ pc' = [pc EXCEPT ![p] = "idle"] /\ errors' = errors + 1
  /\ UNCHANGED <<st, ver, acct, shown, removedEver, conShown, attempted, sid, lateOk,
                 retried, reason, tried, card, service, clock, edits, restarts, moves, widens>>

(* Kin restarts: the pass in flight is gone; the rows stay. *)
Restart ==
  /\ Calm
  /\ pc' = [p \in Posts |-> "idle"] /\ restarts' = restarts + 1
  /\ UNCHANGED <<st, ver, acct, shown, removedEver, conShown, attempted, sid, lateOk,
                 retried, reason, tried, card, service, clock, edits, errors, moves, widens>>

(* cards.ts applyWeekTap "undo": while the post is more than 5 minutes away. *)
OwnerUndoes(p) ==
  /\ st[p] \in {"scheduling", "scheduled"} /\ clock = "before"
  /\ st' = [st EXCEPT ![p] = "undoing"] /\ tried' = [tried EXCEPT ![p] = FALSE]
  /\ reason' = [reason EXCEPT ![p] = ""]
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, attempted, sid, pc, lateOk,
                 retried, card, service, clock, trouble>>

(* cancelOne: reconcile a lost reply first. Only cancel a still-scheduled post before its time. *)
KinCancels(p) ==
  /\ st[p] = "undoing" /\ Idle
  /\ LET known == sid[p] \/ (attempted[p] /\ Broken # "no-rederive")
         k == Key(p)
     IN IF Broken = "local-undo" \/ ~known \/ svc[p][k] = "none"
          THEN /\ st' = [st EXCEPT ![p] = "cancelled"] /\ EndPass(p)
               /\ UNCHANGED svc
          ELSE IF svc[p][k] = "posted"
            THEN /\ st' = [st EXCEPT ![p] = "posted"] /\ EndPass(p)
                 /\ UNCHANGED svc
            ELSE IF svc[p][k] = "failed"
              THEN /\ st' = [st EXCEPT ![p] = "failed"]
                   /\ sid' = [sid EXCEPT ![p] = TRUE] /\ tried' = [tried EXCEPT ![p] = FALSE]
                   /\ UNCHANGED <<svc, attempted, calls, lateOk, retried>>
              ELSE /\ clock \notin After
                   /\ svc' = [svc EXCEPT ![p][k] = "cancelled"]
                   /\ st' = [st EXCEPT ![p] = "cancelled"] /\ EndPass(p)
  /\ reason' = [reason EXCEPT ![p] = IF st'[p] = "failed" THEN "platform" ELSE ""]
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, pc, card, svcVer, svcProf,
                 prof, reach, clock, trouble>>

(* onError on an undoing post with an unknown outcome: it stays undoing for the next pass. *)
CancelLost(p) ==
  /\ st[p] = "undoing" /\ ~tried[p] /\ Idle /\ Calm
  /\ tried' = [tried EXCEPT ![p] = TRUE] /\ errors' = errors + 1
  /\ st' = [st EXCEPT ![p] = IF Broken = "assume-scheduled" THEN "scheduled" ELSE "undoing"]
  /\ reason' = [reason EXCEPT ![p] = "undo-unknown"]
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, attempted, sid, pc,
                 lateOk, retried, card, service, clock, edits, restarts, moves, widens>>

(* The pass reads a scheduled post after its time, or earlier when its status is unconfirmed
   (e.g. after an edit cancel lost its reply or crashed), and settles the card. *)
KinReads(p) ==
  /\ st[p] = "scheduled" /\ sid[p] /\ (clock \in After \/ reason[p] # "") /\ Idle
  /\ LET s == svc[p][Key(p)] IN
       \/ /\ s \in {"posted", "failed", "cancelled"}
          /\ st' = [st EXCEPT ![p] = s]
          /\ reason' = [reason EXCEPT ![p] = IF s = "failed" THEN "platform" ELSE ""]
          /\ IF s = "failed" THEN UNCHANGED Pass ELSE EndPass(p)
       \/ /\ s = "scheduled" /\ reason[p] # ""
          /\ reason' = [reason EXCEPT ![p] = ""]
          /\ UNCHANGED <<st, Pass>>
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, pc, card, svc, svcVer,
                 svcProf, prof, reach, clock, trouble>>

(* cards.ts applyWeekTap "retry": back to scheduling, and confirmed_at is now, so a post whose
   time passed goes out now rather than failing as late again. *)
OwnerRetries(p) ==
  /\ st[p] = "failed"
  /\ st' = [st EXCEPT ![p] = "scheduling"] /\ reason' = [reason EXCEPT ![p] = ""]
  /\ retried' = [retried EXCEPT ![p] = TRUE]
  /\ lateOk' = [lateOk EXCEPT ![p] = (Broken # "late-retry-stuck")]
  /\ UNCHANGED <<ver, acct, shown, removedEver, conShown, attempted, sid, pc, tried,
                 card, service, clock, trouble>>

(* The posting service at the post's time. *)
ServicePosts(p, k) ==
  /\ svc[p][k] = "scheduled" /\ clock \in After
  /\ svc' = [svc EXCEPT ![p][k] = "posted"]
  /\ UNCHANGED <<post, card, svcVer, svcProf, calls, prof, reach, clock, trouble>>

ServiceFails(p, k) ==
  /\ svc[p][k] = "scheduled" /\ clock \in After /\ Calm
  /\ svc' = [svc EXCEPT ![p][k] = "failed"] /\ errors' = errors + 1
  /\ UNCHANGED <<post, card, svcVer, svcProf, calls, prof, reach, clock, edits, restarts, moves,
                 widens>>

(* At the service, the owner moves the company's account into the client's profile. *)
AccountMoves ==
  /\ moves = 0 /\ Calm
  /\ prof' = [prof EXCEPT !["a1"] = "client"] /\ moves' = 1
  /\ UNCHANGED <<post, card, svc, svcVer, svcProf, calls, reach, clock, edits, restarts, errors,
                 widens>>

(* At the service, a group's key is changed to reach every profile. *)
KeyWidens(g) ==
  /\ widens = 0 /\ Calm
  /\ reach' = [reach EXCEPT ![g] = Groups] /\ widens' = 1
  /\ UNCHANGED <<post, card, svc, svcVer, svcProf, calls, prof, clock, edits, restarts, errors,
                 moves>>

(* Time. Undo closes 5 minutes before the post's time, and the pass a tap starts runs at once:
   the model lets the time come only after that pass has tried to cancel. "late" is a time that
   passed while Kin was off. *)
Tick ==
  /\ \/ clock = "before" /\ clock' = "closing"
     \/ clock = "closing" /\ (\A p \in Posts : st[p] = "undoing" => tried[p]) /\ clock' = "due"
     \/ clock = "due" /\ restarts > 0 /\ clock' = "late"
  /\ UNCHANGED <<post, card, service, trouble>>

Next ==
  \/ \E p \in Posts, a \in Accounts : AgentDrafts(p, a)
  \/ \E p \in Posts : OwnerRemoves(p)
  \/ \E p \in Full : AgentEdits(p) \/ EditCancels(p) \/ EditSaves(p) \/ EditCancelLost(p)
       \/ EditSaveFailed(p) \/ KinHandsOver(p) \/ KinSaves(p) \/ KinCancels(p)
       \/ AnswerLost(p) \/ OwnerUndoes(p) \/ CancelLost(p) \/ KinReads(p) \/ OwnerRetries(p)
  \/ \E g \in Groups : ShowWeek(g) \/ OwnerConfirms(g) \/ KeyWidens(g)
  \/ \E p \in Full, k \in Keys : ServicePosts(p, k) \/ ServiceFails(p, k)
  \/ Restart \/ AccountMoves \/ Tick

Fair == \A p \in Full : WF_vars(KinHandsOver(p)) /\ WF_vars(KinSaves(p)) /\ WF_vars(KinCancels(p))
                        /\ WF_vars(EditCancels(p)) /\ WF_vars(EditSaves(p))

Spec == Init /\ [][Next]_vars /\ Fair

----------------------------------------------------------------------------
Made(p, k) == svc[p][k] # "none"
Live(p, k) == svc[p][k] \notin {"none", "cancelled"}

\* Nothing goes out (scheduled or posted) with content the owner did not confirm.
ConfirmCovers == \A p \in Posts, k \in Keys : Live(p, k) => conShown[p] > 0 /\ svcVer[p][k] = conShown[p]
\* A post goes only to an account in its own group's profile.
NeverOtherGroup == \A p \in Posts, k \in Keys : Made(p, k) => svcProf[p][k] = Grp(p)
RemovedNeverScheduled == \A p \in Posts : removedEver[p] => st[p] = "removed" /\ \A k \in Keys : ~Live(p, k)
\* Restarts and lost answers never make a second live entry for one post.
AtMostOneEntry == \A p \in Posts : Cardinality({k \in Keys : Live(p, k)}) <= 1
UndoStillUnknown == \A p \in Posts : tried[p] => (st[p] = "undoing" /\ reason[p] = "undo-unknown")
\* Cancelled on the card means nothing at the service can still go out.
CancelledIsTrue == \A p \in Posts : st[p] = "cancelled" => \A k \in Keys : svc[p][k] \in {"none", "cancelled"}
LateIsTrue == \A p \in Posts : (st[p] = "failed" /\ reason[p] = "late-unsent") => \A k \in Keys : ~Live(p, k)
AccountFailIsTrue == \A p \in Posts : (st[p] = "failed" /\ reason[p] = "account") => \A k \in Keys : ~Live(p, k)
PostedIsTrue == \A p \in Posts : st[p] = "posted" => \E k \in Keys : svc[p][k] = "posted"
\* A clean Scheduled on the card means the service still holds a live entry for it.
ScheduledIsTrue == \A p \in Posts : (st[p] = "scheduled" /\ reason[p] = "") => \E k \in Keys : Live(p, k)
RetryNeverLate == \A p \in Posts : retried[p] => ~(st[p] = "failed" /\ reason[p] \in {"late-unsent", "late-unknown"})

\* After Confirm, a post never stays on Scheduling: restarts don't lose it.
ConfirmedSettles == \A p \in Full : st[p] = "scheduling" ~> st[p] # "scheduling"
\* An Undo Kin took cancels the post, unless the service couldn't be reached in time.
UndoCancels == \A p \in Full : st[p] = "undoing" ~> (st[p] = "cancelled" \/ tried[p])
=============================================================================
