--------------------------- MODULE SpaceVersion ---------------------------
(* Life of a Space's version: draft, background check (or a kept pass that answers it), publish card,
   owner tap (and a second owner publishing or tapping at the same time), atomic swap with the
   records Settings moves, changes of looks that go live at once, live records written, removed and
   put back meanwhile, going back, pause/resume, archive or put to sleep and bring back, a waiting
   card that is checked again, server crash at every point (with optional engine upgrade on
   restart), and two offline devices queuing edits and arriving late.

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
FitsVal(b, val) == val = "both" \/ (b = "v1" /\ val = "v1only") \/ (b = "v2" /\ val = "v2only")
Fits(b, val, linkOk) == val = "none" \/ (linkOk /\ FitsVal(b, val))

NoChk == [res |-> "none", rev |-> 0, body |-> "none", def |-> 0, live |-> 0, eng |-> 0,
          other |-> 0, own |-> TRUE]
NoCard == [active |-> FALSE, rev |-> 0, live |-> 0, says |-> 0, eng |-> 0, other |-> 0,
           body |-> "none", back |-> 0, moves |-> FALSE]
NoStale == [has |-> FALSE, body |-> "none", back |-> 0]
NoPending == [has |-> FALSE, body |-> "none", back |-> 0, def |-> 0, valid |-> FALSE,
              holds |-> FALSE, owners |-> 0, moved |-> FALSE]
NoWrite == [has |-> FALSE, d |-> 1, val |-> "both", req |-> 0, base |-> 0]

VARIABLES
  up,              \* server running (FALSE after Crash until Recover)
  eng,             \* engine version (1 -> 2 on restart upgrade; invalidates old checks & fast bring-back)
  defNum,          \* avalon_engine_companies.definition: bumps on every publish, archive, sleep and pause
  otherVer,        \* live version of another Space linked to ours (0 -> 1 when a second owner publishes it)
  troubles,        \* bound on disruptions (crashes, pauses, other publishes, removals)

  liveVer,         \* 0 if never published or archived; else version number in 1..MaxVer
  verBody,         \* immutable avalon_engine_versions: [1..MaxVer -> "none" | Bodies]
  verPassed,       \* whether what version v does passed a full check of it (its looks may be newer)
  paused,          \* avalon_engine_spaces.paused for our Space
  asleep,          \* put away while other Spaces still name it: live, and met by nobody (asleep.ts)
  archVer,         \* 0 if not archived; else newest published version when archived
  archOther,       \* otherVer saved in the archive note's `beside`
  archEng,         \* engine saved in the archive note
  archPaused,      \* paused flag saved in the archive note

  draftRev,        \* which save of a draft it is (`markOf`: rev and moment), never used twice
  draftBody,       \* "none" when there is no draft | Bodies
  draftBack,       \* 0 for ordinary draft; > 0 when created by goBack(version)
  draftMoves,      \* made in Settings with a plan that moves records out of what goes away (adjust)
  running,         \* in-memory joinedChecks: set of [rev, body, def, live, eng, other]
  chk,             \* persisted draft.check: what it was a check of, and whether the pass is its own
  card,            \* persisted draft.asked (NoCard when there is none, or it is `lost`)
  staleCard,       \* an older card left in chat after its draft or company moved
  passes,          \* kept passes, only in kept-pass-of-another: with the right key one answers as its search did

  recVal,          \* "none" | Vals (the Space's record)
  recRev,          \* record revision (0..3, bumped on every committed change)
  gone,            \* the record was removed; an Undo can put it back just as it was
  linkedOk,        \* linked record in the other Space; our Space's rules require linkedOk = TRUE
  reqTable,        \* avalon_engine_requests: set of committed request ids
  devSt,           \* [Devices -> "idle" | "pending" | "acked" | "refused"]
  devReq,          \* [Devices -> 0..4] current requestId held by device
  devBase,         \* [Devices -> 0..3] record rev read by device before going offline
  dev1Val,         \* "v1only" | "v2only": value device 1 wants to write (device 2 always writes "both")
  devApplied,      \* [Devices -> 0..2] times device's logical write actually mutated recVal

  \* Ghost / fault-detection & two-step race state:
  pendingTap,      \* only in variants that split a tap in two
  inflightWrite,   \* only in write-checked-on-old-version
  forgot,          \* only in restart-forgets-recheck
  livePassedOk,    \* TRUE iff what is live went live with a valid pass for its exact version/beside/engine
  staleTapMoved,   \* TRUE if a tap ever published what its card didn't say
  cardHiddenFail,  \* TRUE if tapping marked card done while publish failed or crashed uncommitted
  checkClobbered,  \* TRUE if a slower check of an older company overwrote a newer one or a good card
  clobberedWrite,  \* TRUE if a late offline device silently overwrote a newer record revision
  lostAckedWrite,  \* TRUE if an acknowledged write was lost across a crash/swap/archive
  versionMutated,  \* TRUE if an already-published version's body was ever overwritten
  movedAlone       \* TRUE if records Settings moves changed and the new version didn't go live

hostVars == <<up, eng, defNum, otherVer, troubles>>
spaceVars == <<liveVer, verBody, verPassed, paused, asleep, archVer, archOther, archEng, archPaused>>
draftVars == <<draftRev, draftBody, draftBack, draftMoves, running, chk, card, staleCard, passes>>
devVars == <<reqTable, devSt, devReq, devBase, dev1Val, devApplied>>
recVars == <<recVal, recRev, gone, linkedOk, devVars>>
ghostVars == <<pendingTap, inflightWrite, forgot, livePassedOk, staleTapMoved, cardHiddenFail,
               checkClobbered, clobberedWrite, lostAckedWrite, versionMutated, movedAlone>>
vars == <<hostVars, spaceVars, draftVars, recVars, ghostVars>>

HasDraft == draftBody # "none"
LiveBody == IF liveVer = 0 THEN "none" ELSE verBody[liveVer]
MaxPublished ==
  LET published == {v \in 1..MaxVer : verBody[v] # "none"}
  IN IF published = {} THEN 0 ELSE CHOOSE m \in published : \A k \in published : m >= k
NextVerNum == MaxPublished + 1

(* build.ts `current`: a check stands for as long as what it was about does (`standsOn`: the text of
   this Space and every linked one, live and as they would be), however far the definition moved. *)
CurrentCheck ==
  /\ chk.res # "none" /\ HasDraft /\ ~asleep
  /\ chk.rev = draftRev
  /\ chk.live = liveVer
  /\ (Broken = "check-ignores-engine" \/ chk.eng = eng)
  /\ chk.other = otherVer

(* build.ts `askedNow`. *)
CardCurrent ==
  /\ card.active
  /\ CurrentCheck /\ chk.res = "passed"
  /\ card.rev = chk.rev /\ card.live = chk.live /\ card.eng = chk.eng /\ card.other = chk.other

(* build.ts `waits`: a tap on it says it is being checked again. *)
CardWaits == card.active /\ HasDraft /\ ~asleep /\ ~CardCurrent

SaveStale ==
  IF card.active
  THEN [has |-> TRUE,
        body |-> IF Broken = "stale-tap-publishes" THEN card.body ELSE "none",
        back |-> IF Broken = "stale-tap-publishes" THEN card.back ELSE 0]
  ELSE staleCard

(* What the record comes to once Settings' planned moves ran, under the live rules (movingFor). *)
Moved(body, moves) ==
  IF moves /\ ~paused /\ ~gone /\ recVal # "none" /\ ~FitsVal(body, recVal) THEN "both" ELSE recVal
(* store/fits.ts `unfit`: a new version is held only to the records that are here. *)
HoldsHere(body, moves) == gone \/ Fits(body, Moved(body, moves), linkedOk)

Init ==
  /\ up = TRUE /\ eng = 1 /\ defNum = 0 /\ otherVer = 0 /\ troubles = 0
  /\ liveVer = 0
  /\ verBody = [v \in 1..MaxVer |-> "none"]
  /\ verPassed = [v \in 1..MaxVer |-> FALSE]
  /\ paused = FALSE /\ asleep = FALSE
  /\ archVer = 0 /\ archOther = 0 /\ archEng = 0 /\ archPaused = FALSE
  /\ draftRev = 0 /\ draftBody = "none" /\ draftBack = 0 /\ draftMoves = FALSE
  /\ running = {} /\ passes = {}
  /\ chk = NoChk /\ card = NoCard /\ staleCard = NoStale
  /\ recVal = "none" /\ recRev = 0 /\ gone = FALSE /\ linkedOk = TRUE /\ reqTable = {}
  /\ devSt = [d \in Devices |-> "idle"]
  /\ devReq = [d \in Devices |-> 0]
  /\ devBase = [d \in Devices |-> 0]
  /\ dev1Val = "v1only"
  /\ devApplied = [d \in Devices |-> 0]
  /\ pendingTap = NoPending /\ inflightWrite = NoWrite /\ forgot = FALSE
  /\ livePassedOk = TRUE /\ staleTapMoved = FALSE /\ cardHiddenFail = FALSE
  /\ checkClobbered = FALSE /\ clobberedWrite = FALSE /\ lostAckedWrite = FALSE
  /\ versionMutated = FALSE /\ movedAlone = FALSE

(* The draft slot after a save: its check and card go with the words they were about, and a check
   still running is of a draft that is no more (`markOf`). *)
NewDraft(b, back, moves) ==
  /\ draftRev' = draftRev + 1
  /\ draftBody' = b /\ draftBack' = back /\ draftMoves' = moves
  /\ running' = IF Broken = "check-lands-on-next-draft" /\ ~HasDraft THEN running ELSE {}
  /\ chk' = NoChk
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ UNCHANGED <<hostVars, spaceVars, passes, recVars, ghostVars>>

(* SpaceBuild.save, or adjust `apply` with a plan for the records in what goes away. *)
DraftSave(b, moves) ==
  /\ up /\ draftRev < MaxRev /\ ~pendingTap.has
  /\ (draftRev = 0 => b = "v1") \* symmetry: v1 and v2 are isomorphic as the first draft
  /\ b # draftBody
  /\ (moves => liveVer > 0 /\ ~asleep /\ b # LiveBody)
  /\ NewDraft(b, 0, moves)

(* SpaceGovern.goBack: drafts an earlier published version v with back = v. *)
GoBackDraft(v) ==
  /\ up /\ ~asleep /\ draftRev < MaxRev /\ ~pendingTap.has
  /\ v \in 1..MaxVer /\ verBody[v] # "none"
  /\ verBody[v] # LiveBody
  /\ ~(draftBody = verBody[v] /\ draftBack = v)
  /\ NewDraft(verBody[v], v, FALSE)

(* SpaceBuild.discard: a draft made after it is another one, even at the same rev. *)
DraftDiscard ==
  /\ up /\ HasDraft /\ draftBody # LiveBody /\ ~pendingTap.has
  /\ draftBody' = "none" /\ draftBack' = 0 /\ draftMoves' = FALSE
  /\ running' = IF Broken = "check-lands-on-next-draft"
                THEN {[job EXCEPT !.rev = draftRev + 1] : job \in running} ELSE {}
  /\ chk' = NoChk
  /\ staleCard' = SaveStale
  /\ card' = NoCard
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, passes, recVars, ghostVars>>

(* SpaceBuild.check + makeJoinedChecks: starts a background check of the current draft against the
   company as it is. Whoever asks for the same one meanwhile hears the one that is running
   (`checkKeyOf`); a linked Space or this one going live makes it another check. *)
CheckStart ==
  /\ up /\ HasDraft /\ ~asleep /\ ~pendingTap.has
  /\ ~CurrentCheck
  /\ Cardinality(running) < 2
  /\ \A job \in running : ~(job.live = liveVer /\ job.other = otherVer /\ job.eng = eng)
  /\ running' = running \cup {[rev |-> draftRev, body |-> draftBody, def |-> defNum,
                               live |-> liveVer, eng |-> eng, other |-> otherVer]}
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, draftMoves, chk, card,
                 staleCard, passes, recVars, ghostVars>>

(* SpaceBuild.remember: a check finishes with "passed" or "bad" (failed/unfinished). It is written
   down only while what it was about still stands and no check of a newer company was. A card
   outlives a pass, and answers again once found to say the same (AskToPublish); it is lost
   otherwise. checker/full.ts `answering`: a kept pass answers in place of a search only when it is
   of this very question (what the Spaces do, over what, by this search), so it adds no step here.
   Broken "kept-pass-of-another": one of the same Space over another company or engine answers. *)
CheckFinish ==
  /\ up /\ running # {}
  /\ \E job \in running, res \in {"passed", "bad"} :
       LET q == [body |-> job.body, live |-> job.live, eng |-> job.eng, other |-> job.other]
           others == {p \in passes : p.body = job.body /\ p # q}
           moved == job.live # liveVer \/ job.other # otherVer \/ job.eng # eng
           older == chk.res # "none" /\ chk.rev = job.rev /\ chk.def > job.def
           misfits == (draftBack > 0 \/ archVer > 0 \/ liveVer > 0) /\ ~HoldsHere(job.body, draftMoves)
           actualRes == IF misfits THEN "bad" ELSE res
           writes ==
             /\ HasDraft /\ job.rev = draftRev
             /\ (Broken = "stale-check-overwrites" \/ (~moved /\ ~older))
       IN
       /\ running' = running \ {job}
       /\ passes' = IF Broken = "kept-pass-of-another" /\ actualRes = "passed"
                    THEN passes \cup {q} ELSE passes
       /\ IF writes
          THEN /\ chk' = [res |-> actualRes, rev |-> job.rev, body |-> job.body, def |-> job.def,
                          live |-> job.live, eng |-> job.eng, other |-> job.other,
                          own |-> others = {}]
               /\ IF actualRes = "passed"
                  THEN UNCHANGED <<card, staleCard>>
                  ELSE staleCard' = SaveStale /\ card' = NoCard
               /\ checkClobbered' = (checkClobbered \/ moved \/ older \/ CardCurrent)
          ELSE UNCHANGED <<chk, card, staleCard, checkClobbered>>
       /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, draftMoves, recVars,
                      pendingTap, inflightWrite, forgot, livePassedOk, staleTapMoved,
                      cardHiddenFail, clobberedWrite, lostAckedWrite, versionMutated, movedAlone>>

(* SpaceBuild.askToPublish + postCards: a card only after a passing check of this exact draft over
   the company as it is. Asked again after another check, one that says the same stays the card it
   is; when what is live under it changed, another takes its place (`redrawIn`). *)
AskToPublish ==
  /\ up /\ HasDraft /\ ~asleep /\ ~CardCurrent /\ ~pendingTap.has
  /\ \/ (CurrentCheck /\ chk.res = "passed")
     \/ (Broken = "publish-without-pass" /\ ~card.active /\ chk.res \in {"bad", "none"})
  /\ LET same == card.active /\ (card.live = liveVer \/ Broken = "recheck-keeps-old-words")
     IN /\ card' = [active |-> TRUE, rev |-> draftRev, live |-> liveVer,
                    says |-> IF same THEN card.says ELSE liveVer,
                    eng |-> IF CurrentCheck THEN chk.eng ELSE eng,
                    other |-> otherVer, body |-> draftBody, back |-> draftBack,
                    moves |-> draftMoves]
        /\ staleCard' = IF same THEN staleCard ELSE SaveStale
  /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, draftMoves, running, chk,
                 passes, recVars, ghostVars>>

(* SpaceBuild.recheck, started by followPublishCards: nobody has to ask for it. *)
Recheck == CardWaits /\ ~forgot /\ CheckStart
AskAgain == CardWaits /\ ~forgot /\ AskToPublish

(* Commit a version swap inside SqlSpaceStore.publish's write transaction, with the records that
   move for it (`settled`). All of it or nothing. *)
CommitSwap(body, isValidPass, enforceHolds, overMatches, moves) ==
  /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ LET v == NextVerNum
     IN
     IF ~overMatches \/ (enforceHolds /\ ~HoldsHere(body, moves))
     THEN UNCHANGED <<defNum, liveVer, verBody, verPassed, paused, archVer, archOther, archEng,
                      archPaused, recVal, recRev, livePassedOk, versionMutated>>
     ELSE /\ defNum' = defNum + 1
          /\ liveVer' = v
          /\ verBody' = [verBody EXCEPT ![v] = body]
          /\ verPassed' = [verPassed EXCEPT ![v] = isValidPass]
          /\ paused' = IF liveVer = 0 THEN FALSE ELSE paused
          /\ archVer' = 0 /\ archOther' = 0 /\ archEng' = 0 /\ archPaused' = FALSE
          /\ recVal' = Moved(body, moves)
          /\ recRev' = IF Moved(body, moves) # recVal THEN recRev + 1 ELSE recRev
          /\ livePassedOk' = isValidPass
          /\ versionMutated' = (versionMutated \/ verBody[v] # "none")

(* SpaceBuild.publish + SqlSpaceStore.publish. The draft and its card are never written here, so a
   refusal leaves the card as it was. *)
TapCard ==
  /\ up /\ ~asleep /\ NextVerNum <= MaxVer /\ defNum < MaxDef /\ ~pendingTap.has
  /\ \/ CardCurrent
     \/ (Broken = "publish-without-pass" /\ card.active /\ card.rev = draftRev /\ card.live = liveVer)
  /\ LET isValidPass ==
           /\ chk.res = "passed" /\ chk.own /\ chk.body = card.body /\ chk.rev = card.rev
           /\ chk.live = liveVer /\ chk.eng = eng /\ chk.other = otherVer
         enforceHolds ==
           IF Broken = "upgrade-skips-holds"
           THEN (card.back > 0 \/ archVer > 0)
           ELSE (card.back > 0 \/ archVer > 0 \/ liveVer > 0)
         movesFirst == Broken = "moves-before-swap" /\ Moved(card.body, card.moves) # recVal
     IN
     IF Broken = "tap-marks-before-publish" \/ movesFirst
     THEN \* The card, or the records, are written BEFORE store.publish runs!
       /\ card' = IF movesFirst THEN card ELSE NoCard
       /\ pendingTap' = [has |-> TRUE, body |-> card.body, back |-> card.back, def |-> defNum,
                         valid |-> isValidPass, holds |-> enforceHolds, owners |-> 1,
                         moved |-> movesFirst]
       /\ IF movesFirst THEN recVal' = "both" /\ recRev' = recRev + 1 ELSE UNCHANGED <<recVal, recRev>>
       /\ UNCHANGED <<hostVars, spaceVars, draftRev, draftBody, draftBack, draftMoves, running, chk,
                      staleCard, passes, gone, linkedOk, devVars, inflightWrite, forgot,
                      livePassedOk, staleTapMoved, cardHiddenFail, checkClobbered, clobberedWrite,
                      lostAckedWrite, versionMutated, movedAlone>>
     ELSE IF Broken = "second-owner-double-swap"
     THEN \* Both owners pass loaded() concurrently before either commits store.publish
       /\ pendingTap' = [has |-> TRUE, body |-> card.body, back |-> card.back, def |-> defNum,
                         valid |-> isValidPass, holds |-> enforceHolds, owners |-> 2, moved |-> FALSE]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVars, inflightWrite, forgot,
                      livePassedOk, staleTapMoved, cardHiddenFail, checkClobbered, clobberedWrite,
                      lostAckedWrite, versionMutated, movedAlone>>
     ELSE
       /\ CommitSwap(card.body, isValidPass, enforceHolds, TRUE, card.moves)
       /\ IF ~enforceHolds \/ HoldsHere(card.body, card.moves)
          THEN /\ staleCard' = SaveStale /\ card' = NoCard /\ chk' = NoChk
               /\ staleTapMoved' = (staleTapMoved \/ card.says # liveVer \/ card.rev # draftRev)
          ELSE UNCHANGED <<card, staleCard, chk, staleTapMoved>>
       /\ UNCHANGED <<up, eng, otherVer, troubles, asleep, draftRev, draftBody, draftBack,
                      draftMoves, running, passes, gone, linkedOk, devVars, pendingTap,
                      inflightWrite, forgot, cardHiddenFail, checkClobbered, clobberedWrite,
                      lostAckedWrite, movedAlone>>

(* Step 2 for the broken variants that split a tap. *)
FinishPendingTap ==
  /\ up /\ pendingTap.has /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ LET p == pendingTap
         twice == Broken = "second-owner-double-swap"
         overOk == twice \/ p.def = defNum
         commits == overOk /\ (~p.holds \/ HoldsHere(p.body, FALSE))
     IN
     /\ CommitSwap(p.body, p.valid, p.holds, overOk, FALSE)
     /\ pendingTap' = IF p.owners = 2 THEN [p EXCEPT !.owners = 1] ELSE NoPending
     /\ staleTapMoved' = (staleTapMoved \/ (twice /\ p.owners = 1 /\ commits))
     /\ cardHiddenFail' = (cardHiddenFail \/ (Broken = "tap-marks-before-publish" /\ ~commits))
     /\ movedAlone' = (movedAlone \/ (p.moved /\ ~commits))
     /\ IF commits /\ p.owners = 1 THEN staleCard' = SaveStale /\ card' = NoCard
                                   ELSE UNCHANGED <<card, staleCard>>
     /\ UNCHANGED <<up, eng, otherVer, troubles, asleep, draftRev, draftBody, draftBack, draftMoves,
                    running, chk, passes, gone, linkedOk, devVars, inflightWrite, forgot,
                    checkClobbered, clobberedWrite, lostAckedWrite>>

(* Tapping an old / stale card still visible in chat.
   Clean design: refuses and changes nothing. Broken "stale-tap-publishes": swaps anyway! *)
TapStaleCard ==
  /\ up /\ staleCard.has /\ Broken = "stale-tap-publishes"
  /\ CommitSwap(staleCard.body, FALSE, FALSE, TRUE, FALSE)
  /\ staleTapMoved' = TRUE
  /\ UNCHANGED <<up, eng, otherVer, troubles, asleep, draftVars, gone, linkedOk, devVars,
                 pendingTap, inflightWrite, forgot, cardHiddenFail, checkClobbered, clobberedWrite,
                 lostAckedWrite, movedAlone>>

(* SpaceAdjust.apply for looks, SpaceAdjust.undoLooks and SpaceGovern.place: a new version that does
   the same (`isLooksOnly`), live at once with no check and no card. A draft's check and card stood
   on the older text, so they wait. Broken "undo-any-version": undo takes any version it is sent. *)
LooksPublish(t) ==
  /\ up /\ liveVer > 0 /\ ~asleep /\ ~pendingTap.has /\ NextVerNum <= MaxVer /\ defNum < MaxDef
  /\ verBody[t] # "none"
  /\ (verBody[t] = LiveBody \/ Broken = "undo-any-version")
  /\ (verBody[t] = LiveBody => t = liveVer) \* which one it reads doesn't matter
  /\ CommitSwap(verBody[t], livePassedOk /\ verBody[t] = LiveBody, FALSE, TRUE, FALSE)
  /\ UNCHANGED <<up, eng, otherVer, troubles, asleep, draftVars, gone, linkedOk, devVars,
                 pendingTap, inflightWrite, forgot, staleTapMoved, cardHiddenFail, checkClobbered,
                 clobberedWrite, lostAckedWrite, movedAlone>>

(* Only the definition and what is live move here: a check and a card are never written. One that
   stood on what changed is out of date by itself, and good again if that comes back. *)
CompanyMoves == UNCHANGED <<draftVars, recVars, ghostVars>>

(* A second owner publishes another Space that ours is linked to. *)
SecondOwnerPublishOther ==
  /\ up /\ troubles < Troubles /\ defNum < MaxDef /\ otherVer < 1
  /\ otherVer' = otherVer + 1
  /\ defNum' = defNum + 1
  /\ troubles' = troubles + 1
  /\ CompanyMoves
  /\ UNCHANGED <<up, eng, spaceVars>>

(* SpaceEngine.pause / SqlSpaceStore.pause: bumps defNum, toggles paused on live Space. No check is
   about it, so a card stays good, as it does when a Space linked to nothing here goes live.
   Pausing counts as a disruption; resuming recovers from it. *)
TogglePause ==
  /\ up /\ liveVer > 0 /\ ~asleep /\ defNum < MaxDef
  /\ (~paused => troubles < Troubles)
  /\ paused' = ~paused
  /\ defNum' = defNum + 1
  /\ troubles' = IF ~paused THEN troubles + 1 ELSE troubles
  /\ CompanyMoves
  /\ UNCHANGED <<up, eng, otherVer, liveVer, verBody, verPassed, asleep, archVer, archOther,
                 archEng, archPaused>>

(* SpaceGovern.archive: removes live Space, keeps versions & records, records archive note. *)
Archive ==
  /\ up /\ liveVer > 0 /\ ~asleep /\ defNum < MaxDef
  /\ archVer' = liveVer /\ archOther' = otherVer /\ archEng' = eng /\ archPaused' = paused
  /\ liveVer' = 0 /\ paused' = FALSE
  /\ defNum' = defNum + 1
  /\ CompanyMoves
  /\ UNCHANGED <<up, eng, otherVer, troubles, verBody, verPassed, asleep>>

(* SpaceGovern.archive when other Spaces still name it and it keeps nothing (`maySleep`): it stays
   live and nobody meets it. SqlSpaceStore.publish looks for a record again under its lock. *)
Sleep ==
  /\ up /\ liveVer > 0 /\ ~asleep /\ defNum < MaxDef /\ ~pendingTap.has
  /\ (recVal = "none" \/ gone \/ Broken = "sleep-ignores-new-record")
  /\ asleep' = TRUE
  /\ defNum' = defNum + 1
  /\ CompanyMoves
  /\ UNCHANGED <<up, eng, otherVer, troubles, liveVer, verBody, verPassed, paused, archVer,
                 archOther, archEng, archPaused>>

(* SpaceGovern.bringBack of one that sleeps: it was live all along, so nothing is checked. *)
Wake ==
  /\ up /\ asleep /\ defNum < MaxDef
  /\ asleep' = FALSE
  /\ defNum' = defNum + 1
  /\ CompanyMoves
  /\ UNCHANGED <<up, eng, otherVer, troubles, liveVer, verBody, verPassed, paused, archVer,
                 archOther, archEng, archPaused>>

(* SpaceGovern.bringBack (fast path when beside & engine match archive note).
   Clean design: checks archOther == otherVer, archEng == eng, AND every record that is here.
   Broken "bringback-was-includes-away" (Bug #2): skips that!
   Broken "bringback-stale-beside": skips archOther == otherVer /\ archEng == eng! *)
BringBackFast ==
  /\ up /\ liveVer = 0 /\ archVer > 0 /\ defNum < MaxDef
  /\ LET exactMatch == (archOther = otherVer /\ archEng = eng)
     IN
     /\ (exactMatch \/ Broken = "bringback-stale-beside")
     /\ (HoldsHere(verBody[archVer], FALSE) \/ Broken = "bringback-was-includes-away")
     /\ liveVer' = archVer /\ paused' = archPaused
     /\ archVer' = 0 /\ archOther' = 0 /\ archEng' = 0 /\ archPaused' = FALSE
     /\ defNum' = defNum + 1
     /\ livePassedOk' = (exactMatch /\ verPassed[archVer])
     /\ UNCHANGED <<up, eng, otherVer, troubles, verBody, verPassed, asleep, draftVars, recVars,
                    pendingTap, inflightWrite, forgot, staleTapMoved, cardHiddenFail,
                    checkClobbered, clobberedWrite, lostAckedWrite, versionMutated, movedAlone>>

(* SpaceGovern.bringBack (slow path when beside or engine changed): drafts archived version. *)
BringBackAsDraft ==
  /\ up /\ liveVer = 0 /\ archVer > 0 /\ draftRev < MaxRev
  /\ (archOther # otherVer \/ archEng # eng)
  /\ GoBackDraft(archVer)

(* Edit to the linked record in the other Space while no rule of ours holds it: our Space is
   archived, or the record of ours that links to it was removed. *)
LinkedRecordChange ==
  /\ up /\ recVal # "none"
  /\ (liveVer = 0 /\ archVer > 0) \/ (liveVer > 0 /\ gone)
  /\ linkedOk' = ~linkedOk
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, devVars, ghostVars>>

(* Somebody removes the record (`reverse`). Counts as a disruption, to bound it. *)
RemoveRecord ==
  /\ up /\ liveVer > 0 /\ ~paused /\ ~asleep /\ troubles < Troubles
  /\ recVal # "none" /\ ~gone
  /\ gone' = TRUE /\ recRev' = recRev + 1 /\ troubles' = troubles + 1
  /\ UNCHANGED <<up, eng, defNum, otherVer, spaceVars, draftVars, recVal, linkedOk, devVars,
                 ghostVars>>

(* many/putBack.ts, under the write lock: the record comes back just as it was, so only where the
   live version has a place for it, its rules hold, and its Space can be opened. *)
PutBack ==
  /\ up /\ liveVer > 0 /\ ~paused /\ gone
  /\ (Fits(LiveBody, recVal, linkedOk) \/ Broken = "putback-skips-fit")
  /\ (~asleep \/ Broken = "putback-into-sleeper")
  /\ gone' = FALSE
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, linkedOk, devVars, ghostVars>>

(* Offline device d opens record at recRev, goes offline, and queues an edit with fresh reqId.
   Device 1 writes a version-specific value (v1only under v1, v2only under v2); device 2 writes
   "both" to test concurrent offline revision clashes. Symmetry break: device 2 queues after 1. *)
DeviceQueueOffline(d) ==
  /\ up /\ liveVer > 0 /\ ~asleep /\ ~gone /\ devSt[d] = "idle"
  /\ (d = 2 => devSt[1] # "idle")
  /\ devSt' = [devSt EXCEPT ![d] = "pending"]
  /\ devReq' = [devReq EXCEPT ![d] = d]
  /\ devBase' = [devBase EXCEPT ![d] = recRev]
  /\ dev1Val' = IF d = 1 THEN (IF LiveBody = "v2" THEN "v2only" ELSE "v1only") ELSE dev1Val
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, linkedOk, reqTable,
                 devApplied, ghostVars>>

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
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, linkedOk, reqTable,
                      devReq, devBase, dev1Val, devApplied, ghostVars>>
     ELSE IF already
     THEN \* Idempotent hit in avalon_engine_requests: never mutates again!
       /\ replyDelivered
       /\ devSt' = [devSt EXCEPT ![d] = "acked"]
       /\ devReq' = [devReq EXCEPT ![d] = 0]
       /\ devBase' = [devBase EXCEPT ![d] = 0]
       /\ reqTable' = reqTable \ {req} \* Forget: acked device never retries this reqId
       /\ dev1Val' = IF d = 1 THEN "v1only" ELSE dev1Val
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, linkedOk,
                      devApplied, ghostVars>>
     ELSE IF liveVer = 0 \/ asleep \/ gone \/ paused \/ ~revOk \/ ~fits \/ recRev >= 2
     THEN
       /\ devSt' = [devSt EXCEPT ![d] = "refused"]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, linkedOk, reqTable,
                      devReq, devBase, dev1Val, devApplied, ghostVars>>
     ELSE IF Broken = "write-checked-on-old-version"
     THEN \* Step 1: checked under LiveBody outside the write transaction
       /\ inflightWrite' = [has |-> TRUE, d |-> d, val |-> val, req |-> req, base |-> devBase[d]]
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVars,
                      pendingTap, forgot, livePassedOk, staleTapMoved, cardHiddenFail,
                      checkClobbered, clobberedWrite, lostAckedWrite, versionMutated, movedAlone>>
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
       /\ UNCHANGED <<hostVars, spaceVars, draftVars, gone, linkedOk,
                      pendingTap, inflightWrite, forgot, livePassedOk, staleTapMoved,
                      cardHiddenFail, checkClobbered, lostAckedWrite, versionMutated, movedAlone>>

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
     /\ UNCHANGED <<hostVars, spaceVars, draftVars, gone, linkedOk, reqTable,
                    pendingTap, forgot, livePassedOk, staleTapMoved, cardHiddenFail,
                    checkClobbered, clobberedWrite, lostAckedWrite, versionMutated, movedAlone>>

(* After a refusal, makeAvalonEngineTaps clears the old requestId; retrying mints a fresh requestId. *)
DeviceRetryAfterRefusal ==
  /\ up /\ devSt[1] = "refused" /\ devReq[1] = 1
  /\ devSt' = [devSt EXCEPT ![1] = "pending"]
  /\ devReq' = [devReq EXCEPT ![1] = 3]
  /\ devBase' = [devBase EXCEPT ![1] = recRev]
  /\ UNCHANGED <<hostVars, spaceVars, draftVars, recVal, recRev, gone, linkedOk, reqTable,
                 dev1Val, devApplied, ghostVars>>

(* Server crash at any point: loses all in-memory state, keeps committed SQLite rows.
   Broken "restart-forgets-recheck": what a waiting card waits for is never started again. *)
Crash ==
  /\ up /\ troubles < Troubles
  /\ up' = FALSE /\ troubles' = troubles + 1
  /\ running' = {}
  /\ inflightWrite' = NoWrite
  /\ forgot' = (Broken = "restart-forgets-recheck")
  /\ cardHiddenFail' = (cardHiddenFail \/ (Broken = "tap-marks-before-publish" /\ pendingTap.has))
  /\ movedAlone' = (movedAlone \/ pendingTap.moved)
  /\ pendingTap' = NoPending
  /\ IF Broken = "crash-loses-committed-write" /\ \E d \in Devices : devSt[d] = "acked"
     THEN /\ recVal' = "none" /\ recRev' = 0 /\ reqTable' = {}
          /\ lostAckedWrite' = TRUE
     ELSE UNCHANGED <<recVal, recRev, reqTable, lostAckedWrite>>
  /\ UNCHANGED <<eng, defNum, otherVer, spaceVars,
                 draftRev, draftBody, draftBack, draftMoves, chk, card, staleCard, passes,
                 gone, linkedOk, devSt, devReq, devBase, dev1Val, devApplied,
                 livePassedOk, staleTapMoved, checkClobbered, clobberedWrite, versionMutated>>

(* Server restarts, optionally on a newer engine version (1 -> 2). A card of the older engine is
   given up in the app, where its draft is checked again when somebody asks. *)
Recover ==
  /\ ~up
  /\ \E nextEng \in (IF eng < 2 THEN {eng, eng + 1} ELSE {eng}) :
       /\ up' = TRUE
       /\ eng' = nextEng
       /\ IF nextEng # eng
          THEN staleCard' = SaveStale /\ card' = NoCard
          ELSE UNCHANGED <<card, staleCard>>
  /\ UNCHANGED <<defNum, otherVer, troubles, spaceVars, draftRev, draftBody, draftBack, draftMoves,
                 running, chk, passes, recVars, ghostVars>>

Next ==
  \/ \E b \in Bodies, moves \in BOOLEAN : DraftSave(b, moves)
  \/ \E v \in 1..MaxVer : GoBackDraft(v)
  \/ DraftDiscard
  \/ CheckStart
  \/ CheckFinish
  \/ AskToPublish
  \/ TapCard
  \/ FinishPendingTap
  \/ TapStaleCard
  \/ \E t \in 1..MaxVer : LooksPublish(t)
  \/ SecondOwnerPublishOther
  \/ TogglePause
  \/ Archive
  \/ Sleep
  \/ Wake
  \/ BringBackFast
  \/ BringBackAsDraft
  \/ LinkedRecordChange
  \/ RemoveRecord
  \/ PutBack
  \/ \E d \in Devices : DeviceQueueOffline(d)
  \/ \E d \in Devices, del \in BOOLEAN : DeviceDeliver(d, del)
  \/ FinishInflightWrite
  \/ DeviceRetryAfterRefusal
  \/ Crash
  \/ Recover

Spec == Init /\ [][Next]_vars /\ WF_vars(Recover) /\ WF_vars(CheckFinish)
             /\ WF_vars(Recheck) /\ WF_vars(AskAgain)

(* ----------------------------- PROMISES (INVARIANTS) ----------------------------- *)

NeverLiveWithoutPass == liveVer > 0 => livePassedOk

OneLiveVersion ==
  /\ ~versionMutated
  /\ ~(liveVer > 0 /\ archVer > 0)
  /\ (liveVer > 0 => verBody[liveVer] \in Bodies)
  /\ (archVer > 0 => verBody[archVer] \in Bodies)

StaleTapChangesNothing == ~staleTapMoved

RecordsFitLiveRules == liveVer > 0 /\ ~gone => Fits(LiveBody, recVal, linkedOk)

NoRecordOutOfSight == asleep => (recVal = "none" \/ gone)

MovesComeWithSwap == ~movedAlone

NoWriteLostOrDoubled ==
  /\ ~clobberedWrite
  /\ ~lostAckedWrite
  /\ \A d \in Devices : devApplied[d] <= 1

CardSurvivesFailedTap == ~cardHiddenFail

NewerCheckNotClobbered == ~checkClobbered

(* ----------------------------- LIVENESS PROPERTIES ----------------------------- *)

AlwaysRecovers == []<>(up = TRUE)

RunningCheckEnds == []<>(running = {})

WaitingCardSettles == CardWaits ~> ~CardWaits
=============================================================================
