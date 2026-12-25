--------------------------- MODULE SpaceVersion ---------------------------
(* Life of a Space's version: draft, background check, passed or bad report, host-written publish
   card (1 or 2 steps, with owner question), owner tap (and a second owner publishing or tapping
   concurrently), atomic swap, live records written meanwhile, going back to an earlier version,
   pause/resume, archive and bring back, server crash at every point (with optional engine upgrade
   on restart), and two offline devices queuing edits and arriving late (including lost replies
   and retries across pause/swap/crash).

   Each action's comment names the code under apps/server/src/avalon/spaceEngine/ it models.
   Broken = "none" is the intended design (promises hold); any other Broken name injects either
   a real defect found in the code or a classic concurrency/crash bug that TLC must catch. *)
EXTENDS Integers, FiniteSets

CONSTANTS Broken, MaxVer, MaxRev, MaxDef, Troubles

Bodies == {"v1", "v2"}
Vals == {"both", "v1only", "v2only"}
Devices == {1, 2}

(* Whether a record value and the linked record in the other Space satisfy body b's rules.
   v1 allows "both" and "v1only"; v2 allows "both" and "v2only"; both require linkedOk. *)
Fits(b, val, linkOk) ==
  val = "none" \/ (linkOk /\ (val = "both" \/ (b = "v1" /\ val = "v1only") \/ (b = "v2" /\ val = "v2only")))

NoChk == [res |-> "none", rev |-> 0, body |-> "none", def |-> 0, eng |-> 0, other |-> 0]
NoCard == [active |-> FALSE, rev |-> 0, def |-> 0, eng |-> 0, other |-> 0,
           body |-> "none", back |-> 0, need |-> 1, tapped |-> 0]
NoStale == [has |-> FALSE, body |-> "none", back |-> 0]
NoPending == [has |-> FALSE, body |-> "none", back |-> 0, def |-> 0, valid |-> FALSE, holds |-> FALSE, owners |-> 0]
NoRestore == [has |-> FALSE, ver |-> 0, over |-> 0, other |-> 0, eng |-> 0]
NoWrite == [has |-> FALSE, d |-> 1, val |-> "both", req |-> 0, base |-> 0]

VARIABLES
  up,              \* server running (FALSE after Crash until Recover)
  eng,             \* engine version (1 -> 2 on restart upgrade; invalidates old checks & fast bring-back)
  defNum,          \* avalon_engine_companies.definition: bumps on publish, archive, bring-back, pause/resume
  otherVer,        \* another Space's live version (0 -> 1 when second owner publishes it)
  troubles,        \* bound on disruptions (crashes, pauses, archives, other publishes, linked edits)

  liveVer,         \* 0 if never published or archived; else version number in 1..MaxVer
  verBody,         \* immutable avalon_engine_versions: [1..MaxVer -> "none" | Bodies]
  verPassed,       \* whether version v passed a full check for the exact (body, otherVer, eng) it went live with
  paused,          \* avalon_engine_spaces.paused for our Space
  archVer,         \* 0 if not archived; else newest published version when archived
  archOther,       \* otherVer saved in the archive note's `beside`
  archEng,         \* engine saved in the archive note
  archPaused,      \* paused flag saved in the archive note

  draftRev,        \* 0 if no draft; else 1..MaxRev
  draftBody,       \* "none" | Bodies
  draftBack,       \* 0 for ordinary draft; > 0 when created by goBack(version)
  running,         \* in-memory joinedChecks: set of [rev, body, baseDef, eng, other, back]
  chk,             \* persisted draft.check in avalon_engine_drafts (NoChk when cleared)
  card,            \* persisted draft.asked in avalon_engine_drafts (NoCard when inactive)
  restoring,       \* in-memory: an owner's tap on version ver over live version over, being checked beside `other` by `eng`
  staleCard,       \* an older card left in chat after draft/def/engine moved (NoStale or [has, body, back])

  recVal,          \* "none" | Vals (the Space's live record)
  recRev,          \* record revision (0..2, bumped on every committed edit)
  linkedOk,        \* linked record in the other Space; our Space's rules require linkedOk = TRUE
  reqTable,        \* avalon_engine_requests: set of committed request ids
  devSt,           \* [Devices -> "idle" | "pending" | "acked" | "refused"]
  devReq,          \* [Devices -> 0..4] current requestId held by device
  devBase,         \* [Devices -> 0..2] record rev read by device before going offline
  dev1Val,         \* "v1only" | "v2only": value device 1 wants to write (device 2 always writes "both")
  devApplied,      \* [Devices -> 0..2] times device's logical write actually mutated recVal

  \* Ghost / fault-detection & two-step race state:
  pendingTap,      \* only in tap-marks-before-publish / second-owner-double-swap
  inflightWrite,   \* only in write-checked-on-old-version
  livePassedOk,    \* TRUE iff current liveVer went live with a valid pass for its exact version/beside/engine
  staleTapMoved,   \* TRUE if a stale tap ever changed durable live/version/record state
  cardHiddenFail,  \* TRUE if tapping marked card done while publish failed or crashed uncommitted
  checkClobbered,  \* TRUE if a slower older-def check overwrote a newer check or wiped an active card
  clobberedWrite,  \* TRUE if a late offline device silently overwrote a newer record revision
  lostAckedWrite,  \* TRUE if an acknowledged write was lost across a crash/swap/archive
  versionMutated   \* TRUE if an already-published version's body was ever overwritten

hostVars == <<up, eng, defNum, otherVer, troubles>>
spaceVars == <<liveVer, verBody, verPassed, paused, archVer, archOther, archEng, archPaused>>
draftVars == <<draftRev, draftBody, draftBack, running, restoring, chk, card, staleCard>>
recVars == <<recVal, recRev, linkedOk, reqTable, devSt, devReq, devBase, dev1Val, devApplied>>
ghostVars == <<pendingTap, inflightWrite, livePassedOk, staleTapMoved,
               cardHiddenFail, checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>
vars == <<hostVars, spaceVars, draftVars, recVars, ghostVars>>

LiveBody == IF liveVer = 0 THEN "none" ELSE verBody[liveVer]
MaxPublished ==
  LET published == {v \in 1..MaxVer : verBody[v] # "none"}
  IN IF published = {} THEN 0 ELSE CHOOSE m \in published : \A k \in published : m >= k
NextVerNum == MaxPublished + 1

CurrentCheck ==
  /\ chk.res # "none"
  /\ chk.rev = draftRev
  /\ chk.def = defNum
  /\ (Broken = "check-ignores-engine" \/ chk.eng = eng)
  /\ chk.other = otherVer

CardCurrent ==
  /\ card.active
  /\ CurrentCheck
  /\ card.rev = chk.rev
  /\ card.def = chk.def
  /\ card.eng = chk.eng
  /\ card.other = chk.other

SaveStale ==
  IF card.active
  THEN [has |-> TRUE,
        body |-> IF Broken = "stale-tap-publishes" THEN card.body ELSE "none",
        back |-> IF Broken = "stale-tap-publishes" THEN card.back ELSE 0]
  ELSE staleCard

Init ==
  /\ up = TRUE /\ eng = 1 /\ defNum = 0 /\ otherVer = 0 /\ troubles = 0
  /\ liveVer = 0
  /\ verBody = [v \in 1..MaxVer |-> "none"]
  /\ verPassed = [v \in 1..MaxVer |-> FALSE]
  /\ paused = FALSE
  /\ archVer = 0 /\ archOther = 0 /\ archEng = 0 /\ archPaused = FALSE
  /\ draftRev = 0 /\ draftBody = "none" /\ draftBack = 0
  /\ running = {} /\ restoring = NoRestore
  /\ chk = NoChk /\ card = NoCard /\ staleCard = NoStale
  /\ recVal = "none" /\ recRev = 0 /\ linkedOk = TRUE /\ reqTable = {}
  /\ devSt = [d \in Devices |-> "idle"]
  /\ devReq = [d \in Devices |-> 0]
  /\ devBase = [d \in Devices |-> 0]
  /\ dev1Val = "v1only"
  /\ devApplied = [d \in Devices |-> 0]
  /\ pendingTap = NoPending /\ inflightWrite = NoWrite
  /\ livePassedOk = TRUE /\ staleTapMoved = FALSE /\ cardHiddenFail = FALSE
  /\ checkClobbered = FALSE /\ clobberedWrite = FALSE /\ lostAckedWrite = FALSE
  /\ versionMutated = FALSE

(* SpaceBuild.save: an owner saves or edits a draft. Advances draftRev, clears draftBack, stored
   check, and active card; any active card may remain in chat as a staleCard. Old-rev running jobs
   are dropped because drafts.save refuses rev mismatch. *)
DraftSave(b) ==
  /\ up /\ draftRev < MaxRev /\ ~pendingTap.has
  /\ (draftRev = 0 => b = "v1") \* symmetry: v1 and v2 are isomorphic as the first draft
  /\ b # draftBody
  /\ draftRev' = draftRev + 1
  /\ draftBody' = b
  /\ draftBack' = 0
  /\ running' = {}
  /\ chk' = NoChk
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ UNCHANGED <<hostVars, spaceVars, restoring, recVars, ghostVars>>

(* SpaceGovern.goBack: an agent drafts an earlier published version v with back = v. *)
GoBackDraft(v) ==
  /\ up /\ draftRev < MaxRev /\ ~pendingTap.has
  /\ v \in 1..MaxVer /\ verBody[v] # "none"
  /\ verBody[v] # LiveBody
  /\ ~(draftBody = verBody[v] /\ draftBack = v)
  /\ draftRev' = draftRev + 1
  /\ draftBody' = verBody[v]
  /\ draftBack' = v
  /\ running' = {}
  /\ chk' = NoChk
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ UNCHANGED <<hostVars, spaceVars, restoring, recVars, ghostVars>>

(* SpaceBuild.check + makeJoinedChecks: starts a background check of the current draft against
   (defNum, eng, otherVer). If defNum changed while an older check is still running, a second
   check for the same draftRev can run concurrently (matching checkKey in build.ts). *)
CheckStart ==
  /\ up /\ draftRev > 0 /\ ~pendingTap.has
  /\ ~CurrentCheck
  /\ Cardinality(running) < 2
  /\ LET job == [rev |-> draftRev, body |-> draftBody, baseDef |-> defNum,
                 eng |-> eng, other |-> otherVer, back |-> draftBack]
     IN /\ job \notin running
        /\ running' = running \cup {job}
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, restoring, chk, card, staleCard,
                 recVars, ghostVars>>

(* SpaceBuild.remember: a running background check finishes with "passed" or "bad" (failed/unfinished).
   If returning and live records fail Fits, misfits stops it as "bad".
   Clean design: discards stale results whose baseDef < defNum or baseDef < chk.def (Bug #4 fix).
   Broken "stale-check-overwrites": checks only rev == draftRev, overwriting newer check & card. *)
CheckFinish ==
  /\ up /\ running # {}
  /\ \E job \in running, res \in {"passed", "bad"} :
       LET staleDef == job.baseDef < defNum \/ (chk.res # "none" /\ chk.rev = job.rev /\ chk.def > job.baseDef)
           misfits == (job.back > 0 \/ archVer > 0) /\ ~Fits(job.body, recVal, linkedOk)
           actualRes == IF misfits /\ res = "passed" THEN "bad" ELSE res
           writes ==
             /\ job.rev = draftRev
             /\ (Broken = "stale-check-overwrites" \/ (~staleDef /\ job.eng = eng /\ job.other = otherVer))
           clobbers == writes /\ (staleDef \/ card.active)
       IN
       /\ running' = running \ {job}
       /\ IF writes
          THEN /\ chk' = [res |-> actualRes, rev |-> job.rev, body |-> job.body,
                          def |-> job.baseDef, eng |-> job.eng, other |-> job.other]
               /\ staleCard' = SaveStale
               /\ card' = NoCard
               /\ checkClobbered' = (checkClobbered \/ clobbers)
          ELSE UNCHANGED <<chk, card, staleCard, checkClobbered>>
       /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, restoring, recVars,
                      pendingTap, inflightWrite, livePassedOk, staleTapMoved,
                      cardHiddenFail, clobberedWrite, lostAckedWrite, versionMutated>>

(* SpaceBuild.askToPublish + postCards: shows 1- or 2-step publish card only after a passing check
   of this exact draft, definition, engine and beside Spaces. *)
AskToPublish ==
  /\ up /\ draftRev > 0 /\ ~card.active /\ ~pendingTap.has
  /\ \/ (CurrentCheck /\ chk.res = "passed")
     \/ (Broken = "publish-without-pass" /\ chk.res \in {"bad", "none"})
  /\ \E need \in (IF liveVer = 0 THEN {1, 2} ELSE {1}) :
       card' = [active |-> TRUE, rev |-> draftRev, def |-> defNum,
                eng |-> IF CurrentCheck THEN chk.eng ELSE eng,
                other |-> otherVer, body |-> draftBody, back |-> draftBack,
                need |-> need, tapped |-> 0]
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, restoring, chk, staleCard,
                 recVars, ghostVars>>

(* SpaceBuild.publish (Card 1 of 2): persists first card tap; does not swap live version yet. *)
TapFirstCard ==
  /\ up /\ CardCurrent /\ card.need = 2 /\ card.tapped = 0 /\ ~pendingTap.has
  /\ card' = [card EXCEPT !.tapped = 1]
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, restoring, chk, staleCard,
                 recVars, ghostVars>>

(* Commit a version swap inside SqlSpaceStore.publish's write transaction. *)
CommitSwap(body, isValidPass, enforceHolds, overMatches) ==
  /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ LET v == NextVerNum
         fits == Fits(body, recVal, linkedOk)
     IN
     IF ~overMatches \/ (enforceHolds /\ ~fits)
     THEN UNCHANGED <<defNum, liveVer, verBody, verPassed, paused, archVer, archOther, archEng,
                      archPaused, livePassedOk, versionMutated>>
     ELSE /\ defNum' = defNum + 1
          /\ liveVer' = v
          /\ verBody' = [verBody EXCEPT ![v] = body]
          /\ verPassed' = [verPassed EXCEPT ![v] = isValidPass]
          /\ paused' = IF liveVer = 0 THEN FALSE ELSE paused
          /\ archVer' = 0 /\ archOther' = 0 /\ archEng' = 0 /\ archPaused' = FALSE
          /\ livePassedOk' = isValidPass
          /\ versionMutated' = (versionMutated \/ verBody[v] # "none")

(* SpaceBuild.publish (final card) + SqlSpaceStore.publish. *)
TapFinalCard(rightAnswer) ==
  /\ up /\ NextVerNum <= MaxVer /\ defNum < MaxDef /\ ~pendingTap.has
  /\ \/ CardCurrent
     \/ (Broken = "publish-without-pass" /\ card.active /\ card.rev = draftRev /\ card.def = defNum)
  /\ card.tapped = card.need - 1
  /\ (rightAnswer \/ Broken = "wrong-answer-publishes")
  /\ LET isValidPass ==
           /\ chk.res = "passed" /\ chk.rev = card.rev /\ chk.def = card.def
           /\ chk.eng = eng /\ chk.other = otherVer /\ rightAnswer
         enforceHolds ==
           IF Broken = "upgrade-skips-holds"
           THEN (card.back > 0 \/ archVer > 0)
           ELSE (card.back > 0 \/ archVer > 0 \/ liveVer > 0)
     IN
     IF Broken = "tap-marks-before-publish"
     THEN \* Step 1 of Bug #3: drafts.save(tapped) persisted BEFORE store.publish runs!
       /\ card' = [card EXCEPT !.tapped = card.need]
       /\ pendingTap' = [has |-> TRUE, body |-> card.body, back |-> card.back, def |-> card.def,
                         valid |-> isValidPass, holds |-> enforceHolds, owners |-> 1]
       /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, restoring, chk, staleCard,
                      recVars, inflightWrite, livePassedOk, staleTapMoved, cardHiddenFail,
                      checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>
     ELSE IF Broken = "second-owner-double-swap"
     THEN \* Both owners pass loaded() concurrently before either commits store.publish
       /\ pendingTap' = [has |-> TRUE, body |-> card.body, back |-> card.back, def |-> card.def,
                         valid |-> isValidPass, holds |-> enforceHolds, owners |-> 2]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVars,
                      inflightWrite, livePassedOk, staleTapMoved, cardHiddenFail,
                      checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>
     ELSE \* Atomic clean publish (or broken upgrade-skips-holds / wrong-answer-publishes)
       /\ LET fits == Fits(card.body, recVal, linkedOk)
              commits == ~enforceHolds \/ fits
          IN
          /\ CommitSwap(card.body, isValidPass, enforceHolds, card.def = defNum)
          /\ IF commits
             THEN /\ staleCard' = SaveStale
                  /\ card' = NoCard
                  /\ chk' = NoChk
             ELSE UNCHANGED <<card, staleCard, chk>>
          /\ UNCHANGED <<up, eng, otherVer, troubles,
                         draftRev, draftBody, draftBack, running, restoring, recVars,
                         pendingTap, inflightWrite, staleTapMoved, cardHiddenFail,
                         checkClobbered, clobberedWrite, lostAckedWrite>>

(* SpaceBuild.restore: an owner's tap on an earlier version, or on Undo. Records it has no place for
   refuse it at once; else its check runs behind the tap. No draft is made or replaced. *)
RestoreTap(v) ==
  /\ up /\ liveVer > 0 /\ ~restoring.has /\ ~pendingTap.has
  /\ v \in 1..MaxVer /\ verBody[v] # "none" /\ verBody[v] # LiveBody
  /\ Fits(verBody[v], recVal, linkedOk)
  /\ restoring' = [has |-> TRUE, ver |-> v, over |-> liveVer, other |-> otherVer, eng |-> eng]
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, chk, card, staleCard,
                 recVars, ghostVars>>

(* SpaceBuild.restoring: its check ends. A pass beside what is no longer there is checked again, and
   it goes live only over the version the owner tapped on, with the records there are by then. *)
RestoreEnds(passes) ==
  /\ up /\ restoring.has
  /\ LET r == restoring
         sameOver == liveVer = r.over
         sameBeside == r.other = otherVer
         \* What this check says of the Space as it would be live now.
         isValidPass == passes /\ sameBeside /\ r.eng = eng
         stops == ~passes /\ Broken # "restore-ignores-check"
         body == verBody[r.ver]
         holds == Broken # "restore-skips-fits"
         commits == ~holds \/ Fits(body, recVal, linkedOk)
     IN
     IF stops \/ (~sameOver /\ Broken # "restore-over-moved-live")
     THEN /\ restoring' = NoRestore
          /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, chk, card,
                         staleCard, recVars, ghostVars>>
     ELSE IF ~sameBeside /\ Broken # "restore-ignores-beside"
     THEN /\ restoring' = [r EXCEPT !.other = otherVer]
          /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, running, chk, card,
                         staleCard, recVars, ghostVars>>
     ELSE /\ CommitSwap(body, isValidPass, holds, TRUE)
          /\ restoring' = NoRestore
          /\ staleTapMoved' = (staleTapMoved \/ (commits /\ ~sameOver))
          /\ IF commits
             THEN /\ staleCard' = SaveStale
                  /\ card' = NoCard
                  /\ chk' = NoChk
             ELSE UNCHANGED <<card, staleCard, chk>>
          /\ UNCHANGED <<up, eng, otherVer, troubles, draftRev, draftBody, draftBack, running, recVars,
                         pendingTap, inflightWrite, cardHiddenFail, checkClobbered, clobberedWrite,
                         lostAckedWrite>>

(* Step 2 for broken variants "tap-marks-before-publish" and "second-owner-double-swap". *)
FinishPendingTap ==
  /\ up /\ pendingTap.has /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ LET p == pendingTap
         overOk == IF Broken = "second-owner-double-swap" THEN TRUE ELSE (p.def = defNum)
         fits == Fits(p.body, recVal, linkedOk)
         commits == overOk /\ (~p.holds \/ fits)
     IN
     /\ CommitSwap(p.body, p.valid, p.holds, overOk)
     /\ IF Broken = "second-owner-double-swap" /\ p.owners = 2
        THEN /\ pendingTap' = [p EXCEPT !.owners = 1]
             /\ UNCHANGED <<card, staleCard, staleTapMoved, cardHiddenFail>>
        ELSE IF Broken = "second-owner-double-swap" /\ p.owners = 1
        THEN /\ pendingTap' = NoPending
             /\ staleTapMoved' = (staleTapMoved \/ commits)
             /\ staleCard' = SaveStale
             /\ card' = NoCard
             /\ cardHiddenFail' = cardHiddenFail
        ELSE \* tap-marks-before-publish
          /\ pendingTap' = NoPending
          /\ cardHiddenFail' = (cardHiddenFail \/ ~commits)
          /\ staleTapMoved' = staleTapMoved
          /\ IF commits THEN /\ staleCard' = SaveStale /\ card' = NoCard
                        ELSE UNCHANGED <<card, staleCard>>
     /\ UNCHANGED <<up, eng, otherVer, troubles,
                    draftRev, draftBody, draftBack, running, restoring, chk, recVars,
                    inflightWrite, checkClobbered, clobberedWrite, lostAckedWrite>>

(* Tapping an old / stale card still visible in chat.
   Clean design: refuses and changes nothing. Broken "stale-tap-publishes": swaps anyway! *)
TapStaleCard ==
  /\ up /\ staleCard.has /\ Broken = "stale-tap-publishes"
  /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ CommitSwap(staleCard.body, FALSE, FALSE, TRUE)
  /\ staleTapMoved' = TRUE
  /\ UNCHANGED <<up, eng, otherVer, troubles, draftVars, recVars,
                 pendingTap, inflightWrite, cardHiddenFail,
                 checkClobbered, clobberedWrite, lostAckedWrite>>

(* A second owner publishes another Space, bumping defNum and otherVer. *)
SecondOwnerPublishOther ==
  /\ up /\ troubles < Troubles /\ defNum < MaxDef /\ otherVer < 1
  /\ otherVer' = otherVer + 1
  /\ defNum' = defNum + 1
  /\ troubles' = troubles + 1
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ chk' = NoChk
  /\ UNCHANGED <<up, eng, spaceVars, draftRev, draftBody, draftBack, running, restoring,
                 recVars, ghostVars>>

(* SpaceEngine.pause / SqlSpaceStore.pause: bumps defNum, toggles paused on live Space.
   Pausing counts as a disruption; resuming recovers from it. *)
TogglePause ==
  /\ up /\ liveVer > 0 /\ defNum < MaxDef
  /\ (~paused => troubles < Troubles)
  /\ paused' = ~paused
  /\ defNum' = defNum + 1
  /\ troubles' = IF ~paused THEN troubles + 1 ELSE troubles
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ chk' = NoChk
  /\ UNCHANGED <<up, eng, otherVer, liveVer, verBody, verPassed, archVer, archOther, archEng,
                 archPaused, draftRev, draftBody, draftBack, running, restoring, recVars, ghostVars>>

(* SpaceGovern.archive: removes live Space, keeps versions & records, records archive note. *)
Archive ==
  /\ up /\ liveVer > 0 /\ defNum < MaxDef
  /\ archVer' = liveVer /\ archOther' = otherVer /\ archEng' = eng /\ archPaused' = paused
  /\ liveVer' = 0 /\ paused' = FALSE
  /\ defNum' = defNum + 1
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ chk' = NoChk
  /\ UNCHANGED <<up, eng, otherVer, troubles, verBody, verPassed, draftRev, draftBody, draftBack,
                 running, restoring, recVars, ghostVars>>

(* SpaceGovern.bringBack (fast path when beside & engine match archive note).
   Clean design: checks archOther == otherVer, archEng == eng, AND Fits(body, recVal, linkedOk).
   Broken "bringback-was-includes-away" (Bug #2): skips Fits check!
   Broken "bringback-stale-beside": skips archOther == otherVer /\ archEng == eng! *)
BringBackFast ==
  /\ up /\ liveVer = 0 /\ archVer > 0 /\ defNum < MaxDef
  /\ LET exactMatch == (archOther = otherVer /\ archEng = eng)
         body == verBody[archVer]
         fits == Fits(body, recVal, linkedOk)
     IN
     /\ (exactMatch \/ Broken = "bringback-stale-beside")
     /\ (fits \/ Broken = "bringback-was-includes-away")
     /\ liveVer' = archVer /\ paused' = archPaused
     /\ archVer' = 0 /\ archOther' = 0 /\ archEng' = 0 /\ archPaused' = FALSE
     /\ defNum' = defNum + 1
     /\ livePassedOk' = (exactMatch /\ verPassed[archVer])
     /\ staleCard' = SaveStale
     /\ card' = NoCard
     /\ chk' = NoChk
     /\ UNCHANGED <<up, eng, otherVer, troubles, verBody, verPassed,
                    draftRev, draftBody, draftBack, running, restoring, recVars,
                    pendingTap, inflightWrite, staleTapMoved, cardHiddenFail,
                    checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>

(* SpaceGovern.bringBack (slow path when beside or engine changed): drafts archived version. *)
BringBackAsDraft ==
  /\ up /\ liveVer = 0 /\ archVer > 0 /\ draftRev < MaxRev
  /\ (archOther # otherVer \/ archEng # eng)
  /\ GoBackDraft(archVer)

(* Edit to the linked record in the other Space while our Space is archived with a live record
   (cross-Space rule is inactive while archived; restoring linkedOk lets bring-back succeed). *)
LinkedRecordChange ==
  /\ up /\ liveVer = 0 /\ archVer > 0 /\ recVal # "none"
  /\ linkedOk' = ~linkedOk
  /\ UNCHANGED <<hostVars, spaceVars, draftVars,
                 recVal, recRev, reqTable, devSt, devReq, devBase, dev1Val, devApplied, ghostVars>>

(* Offline device d opens record at recRev, goes offline, and queues an edit with fresh reqId.
   Device 1 writes a version-specific value (v1only under v1, v2only under v2); device 2 writes
   "both" to test concurrent offline revision clashes. Symmetry break: device 2 queues after 1. *)
DeviceQueueOffline(d) ==
  /\ up /\ liveVer > 0 /\ devSt[d] = "idle"
  /\ (d = 2 => devSt[1] # "idle")
  /\ devSt' = [devSt EXCEPT ![d] = "pending"]
  /\ devReq' = [devReq EXCEPT ![d] = d]
  /\ devBase' = [devBase EXCEPT ![d] = recRev]
  /\ dev1Val' = IF d = 1 THEN (IF LiveBody = "v2" THEN "v2only" ELSE "v1only") ELSE dev1Val
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk, reqTable, devApplied, ghostVars>>

DevVal(d) == IF d = 1 THEN dev1Val ELSE "both"

(* Offline device d delivers (or retries) its queued write to SpaceEngine.act + SqlSpaceStore.act. *)
DeviceDeliver(d, replyDelivered) ==
  /\ up /\ devSt[d] = "pending" /\ ~inflightWrite.has
  /\ (d = 2 => replyDelivered) \* device 1 covers lost-reply retries; device 2 covers concurrent rev clashes
  /\ LET req == devReq[d]
         val == DevVal(d)
         already == req \in reqTable
         revOk == (devBase[d] = recRev) \/ (Broken = "write-without-rev-check")
         fits == liveVer > 0 /\ Fits(LiveBody, val, linkedOk)
     IN
     IF Broken = "pause-before-dedupe" /\ paused
     THEN \* Bug #5: pausedStep ran BEFORE avalon_engine_requests dedupe!
       /\ devSt' = [devSt EXCEPT ![d] = "refused"]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk, reqTable,
                      devReq, devBase, dev1Val, devApplied, ghostVars>>
     ELSE IF already
     THEN \* Idempotent hit in avalon_engine_requests: never mutates again!
       /\ replyDelivered
       /\ devSt' = [devSt EXCEPT ![d] = "acked"]
       /\ devReq' = [devReq EXCEPT ![d] = 0]
       /\ devBase' = [devBase EXCEPT ![d] = 0]
       /\ reqTable' = reqTable \ {req} \* Forget: acked device never retries this reqId
       /\ dev1Val' = IF d = 1 THEN "v1only" ELSE dev1Val
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk,
                      devApplied, ghostVars>>
     ELSE IF liveVer = 0 \/ paused \/ ~revOk \/ ~fits \/ recRev >= 2
     THEN
       /\ devSt' = [devSt EXCEPT ![d] = "refused"]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk, reqTable,
                      devReq, devBase, dev1Val, devApplied, ghostVars>>
     ELSE IF Broken = "write-checked-on-old-version"
     THEN \* Step 1: checked under LiveBody outside the write transaction
       /\ inflightWrite' = [has |-> TRUE, d |-> d, val |-> val, req |-> req, base |-> devBase[d]]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVars,
                      pendingTap, livePassedOk, staleTapMoved, cardHiddenFail,
                      checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>
     ELSE \* Atomic commit in SqlSpaceStore.act
       /\ recVal' = val
       /\ recRev' = recRev + 1
       /\ devApplied' = [devApplied EXCEPT ![d] = @ + 1]
       /\ clobberedWrite' = (clobberedWrite \/ (devBase[d] # recRev))
       /\ IF replyDelivered
          THEN /\ devSt' = [devSt EXCEPT ![d] = "acked"]
               /\ devReq' = [devReq EXCEPT ![d] = 0]
               /\ devBase' = [devBase EXCEPT ![d] = 0]
               /\ dev1Val' = IF d = 1 THEN "v1only" ELSE dev1Val
               /\ UNCHANGED reqTable
          ELSE /\ reqTable' = reqTable \cup {req}
               /\ UNCHANGED <<devSt, devReq, devBase, dev1Val>>
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, linkedOk,
                      pendingTap, inflightWrite, livePassedOk, staleTapMoved,
                      cardHiddenFail, checkClobbered, lostAckedWrite, versionMutated>>

(* Step 2 of broken "write-checked-on-old-version": commits after a version swap without re-checking! *)
FinishInflightWrite ==
  /\ up /\ inflightWrite.has /\ recRev < 2
  /\ LET w == inflightWrite
     IN
     /\ recVal' = w.val /\ recRev' = recRev + 1
     /\ devApplied' = [devApplied EXCEPT ![w.d] = @ + 1]
     /\ devSt' = [devSt EXCEPT ![w.d] = "acked"]
     /\ devReq' = [devReq EXCEPT ![w.d] = 0]
     /\ devBase' = [devBase EXCEPT ![w.d] = 0]
     /\ dev1Val' = IF w.d = 1 THEN "v1only" ELSE dev1Val
     /\ inflightWrite' = NoWrite
     /\ UNCHANGED <<hostVars, spaceVars, draftVars, linkedOk, reqTable,
                    pendingTap, livePassedOk, staleTapMoved, cardHiddenFail,
                    checkClobbered, clobberedWrite, lostAckedWrite, versionMutated>>

(* After a refusal, makeAvalonEngineTaps clears the old requestId; retrying mints a fresh requestId. *)
DeviceRetryAfterRefusal ==
  /\ up /\ devSt[1] = "refused" /\ devReq[1] = 1
  /\ devSt' = [devSt EXCEPT ![1] = "pending"]
  /\ devReq' = [devReq EXCEPT ![1] = 3]
  /\ devBase' = [devBase EXCEPT ![1] = recRev]
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk, reqTable,
                 dev1Val, devApplied, ghostVars>>

(* Server crash at any point: loses all in-memory state, keeps committed SQLite rows. *)
Crash ==
  /\ up /\ troubles < Troubles
  /\ up' = FALSE /\ troubles' = troubles + 1
  /\ running' = {}
  /\ restoring' = IF Broken = "restore-outlives-engine" THEN restoring ELSE NoRestore
  /\ inflightWrite' = NoWrite
  /\ cardHiddenFail' = (cardHiddenFail \/ (Broken = "tap-marks-before-publish" /\ pendingTap.has))
  /\ pendingTap' = NoPending
  /\ IF Broken = "crash-loses-committed-write" /\ \E d \in Devices : devSt[d] = "acked"
     THEN /\ recVal' = "none" /\ recRev' = 0 /\ reqTable' = {}
          /\ lostAckedWrite' = TRUE
     ELSE UNCHANGED <<recVal, recRev, reqTable, lostAckedWrite>>
  /\ UNCHANGED <<eng, defNum, otherVer, spaceVars,
                 draftRev, draftBody, draftBack, chk, card, staleCard,
                 linkedOk, devSt, devReq, devBase, dev1Val, devApplied,
                 livePassedOk, staleTapMoved, checkClobbered, clobberedWrite, versionMutated>>

(* Server restarts, optionally on a newer engine version (1 -> 2). *)
Recover ==
  /\ ~up
  /\ \E nextEng \in (IF eng < 2 THEN {eng, eng + 1} ELSE {eng}) :
       /\ up' = TRUE
       /\ eng' = nextEng
       /\ IF nextEng # eng
          THEN /\ staleCard' = SaveStale
               /\ card' = NoCard
               /\ chk' = IF Broken = "check-ignores-engine" THEN chk ELSE NoChk
          ELSE UNCHANGED <<card, staleCard, chk>>
  /\ UNCHANGED <<defNum, otherVer, troubles, spaceVars, draftRev, draftBody, draftBack,
                 running, restoring, recVars, ghostVars>>

Next ==
  \/ \E b \in Bodies : DraftSave(b)
  \/ \E v \in 1..MaxVer : GoBackDraft(v)
  \/ CheckStart
  \/ CheckFinish
  \/ AskToPublish
  \/ TapFirstCard
  \/ \E right \in BOOLEAN : TapFinalCard(right)
  \/ \E v \in 1..MaxVer : RestoreTap(v)
  \/ \E passes \in BOOLEAN : RestoreEnds(passes)
  \/ FinishPendingTap
  \/ TapStaleCard
  \/ SecondOwnerPublishOther
  \/ TogglePause
  \/ Archive
  \/ BringBackFast
  \/ BringBackAsDraft
  \/ LinkedRecordChange
  \/ \E d \in Devices : DeviceQueueOffline(d)
  \/ \E d \in Devices, del \in BOOLEAN : DeviceDeliver(d, del)
  \/ FinishInflightWrite
  \/ DeviceRetryAfterRefusal
  \/ Crash
  \/ Recover

Spec == Init /\ [][Next]_vars /\ WF_vars(Recover) /\ WF_vars(CheckFinish)
        /\ WF_vars(\E passes \in BOOLEAN : RestoreEnds(passes))

(* ----------------------------- PROMISES (INVARIANTS) ----------------------------- *)

NeverLiveWithoutPass == liveVer > 0 => livePassedOk

OneLiveVersion ==
  /\ ~versionMutated
  /\ ~(liveVer > 0 /\ archVer > 0)
  /\ (liveVer > 0 => verBody[liveVer] \in Bodies)
  /\ (archVer > 0 => verBody[archVer] \in Bodies)

StaleTapChangesNothing == ~staleTapMoved

RecordsFitLiveRules == liveVer > 0 => Fits(LiveBody, recVal, linkedOk)

NoWriteLostOrDoubled ==
  /\ ~clobberedWrite
  /\ ~lostAckedWrite
  /\ \A d \in Devices : devApplied[d] <= 1

CardSurvivesFailedTap == ~cardHiddenFail

NewerCheckNotClobbered == ~checkClobbered

(* ----------------------------- LIVENESS PROPERTIES ----------------------------- *)

AlwaysRecovers == []<>(up = TRUE)

RunningCheckEnds == []<>(running = {}) /\ []<>(~restoring.has)
=============================================================================
