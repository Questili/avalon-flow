# Life of a Space's version (`node scripts/avalon-model.ts space-version`)

Models the full lifecycle of a dynamic Space's versions and concurrent record writes: drafting,
background checking (including concurrent checks when the company moves underneath), passing/failing
or unfinished reports, host-written one- or two-step publish cards with owner example questions,
tapping (including stale cards and two owners racing), atomic swap, live record writes happening
meanwhile, going back to an earlier version in one tap (`RestoreTap`, `RestoreEnds`: its check runs
behind the tap) or as an agent's draft, pause and resume, archive and bring back, server
crashes at every point (with optional engine upgrade on restart), and two offline devices queuing
conflicting edits and retrying lost replies.

**Promises (rules).**

- `NeverLiveWithoutPass`: a Space never goes live without a passing full check of that exact draft,
  beside Spaces and engine (or a direct bring-back of a previously passed version whose beside
  Spaces and engine are unchanged). _Harm:_ an unchecked, failed, unfinished, wrong-answer, or
  stale-engine definition runs over company records.
- `OneLiveVersion`: at most one version is live at a time, never live and archived simultaneously,
  and every published version stays immutable. _Harm:_ split-brain rules or rewritten version history.
- `StaleTapChangesNothing`: tapping an old card (after a draft edit, another owner publishing first,
  an engine upgrade, or a concurrent tap by a second owner) changes nothing. _Harm:_ an owner's tap
  applies over a company state they never previewed. The same holds for a tap on going back when what was live
  then no longer is.
- `RecordsFitLiveRules`: no record write is applied under rules it was not checked against, and no
  version swap (ordinary upgrade, going back, or bringing back from archive) goes live while live
  records violate its rules. _Harm:_ live company data silently breaks the Space's own invariants.
- `NoWriteLostOrDoubled`: no acknowledged write is lost across crashes, swaps or archives; a late
  offline device never silently overwrites a newer record revision; and a retried request under the
  same `requestId` is applied at most once (even across a pause or version swap). _Harm:_ lost
  updates, silent clobbering between two phones, or double-recorded payments.
- `CardSurvivesFailedTap`: if `store.publish` refuses or the server crashes before commit, the
  publish card is not left marked tapped and hidden on an unpublished draft. _Harm:_ the publish
  button disappears even though nothing went live.
- `NewerCheckNotClobbered`: a slower background check started against an older company definition
  never overwrites a newer check result or wipes an active publish card for the same draft rev.
  _Harm:_ a live publish card vanishes mid-review.
- `AlwaysRecovers`, `RunningCheckEnds` (liveness, weak fairness on `Recover` and `CheckFinish`):
  after any crash the server comes back up with durable state intact, and no background check stays
  stuck forever, nor one behind going back.

**Bound.** Default: up to 3 published versions (`MaxVer = 3`, enough for `v1 -> v2 -> goBack(v1)` as
`v3`), 3 draft revisions (`MaxRev = 3`), company definition counter up to 4 (`MaxDef = 4`, so another Space can go live while
a going back is checked), 1
disruption (`Troubles = 1`: crash/restart with optional engine upgrade, second-owner other-Space
publish, or pause/resume), plus archive/bring-back, cross-Space linked-record edits while archived,
and 2 offline devices. 829,574 distinct states; all 9 rules hold; `--variants`: 19/19 caught.
`--bound wide`: `MaxVer = 3`, `MaxRev = 3`, `MaxDef = 4`, `Troubles = 2` (1,901,631 states).

**Left out.**

- Who did it: owners and co-owners by name, people removed meanwhile, and whom an automation runs as
  after each publish, going back or bringing back (`triggers/SpaceTriggers.test.ts` holds those).
- What an owner reads of a going back that was refused or cut off by a restart: here it only stops.
- Going back to a version that differs only in looks, which needs no check: both bodies here differ in
  rules.
- What a detail that left still holds, and that going back brings it back or stops at it: it takes a
  fourth version (kept, dropped, added anew, back) and fields on each record, which no rule here has
  (`build/govern.test.ts` and `store/SqlSpaceStore.test.ts` hold those).
- Clearing away a draft once its text was live and something else is (`build/govern.test.ts` and
  `build/versionLifecycle.test.ts` hold that).
- Individual record fields, formulas, SQL parity, and role sight (covered by `check.ts` and
  `checker/roleProof.ts`).
- Multi-Space `beside` bundles of 2+ simultaneous new drafts (represented by `otherVer` for
  cross-Space dependency invalidation and `linkedOk` for cross-Space rule enforcement).
- Role-assignment and `space_manage_ask` chat cards (modeled directly via `TogglePause`, `Archive`,
  and `BringBack*`; remaining TOCTOU windows on `who` and `manage` cards are documented separately).

**Covers**: `apps/server/src/avalon/spaceEngine/build/build.ts` (drafts, checks, cards, publish tap),
`apps/server/src/avalon/spaceEngine/build/govern.ts` (go back, archive, bring back, manage cards),
`apps/server/src/avalon/spaceEngine/build/drafts.ts` (optimistic rev save of drafts),
`apps/server/src/avalon/spaceEngine/build/joinedChecks.ts` (in-memory shared checks),
`apps/server/src/avalon/spaceEngine/build/chatCard.ts` (sealed chat publish cards),
`apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts` (transactional publish, fits, act, dedupe,
pause), `apps/server/src/avalon/spaceEngine/store/fits.ts` (lostPlaces and brokenRules checks),
`apps/server/src/avalon/spaceEngine/service/SpaceEngine.ts` (pause check and act entry point),
`apps/server/src/avalon/spaceEngine/service/memoryStore.ts` (in-memory store pause and dedupe parity),
`apps/server/src/avalon/spaceEngine/engine.ts` (`decide` revision check and rule evaluation),
`packages/client-runtime/src/avalon/engine/act.ts` (client `requestId` reuse on retry and clear on
refusal).

**Found in code (2026-12-22).**

1. `upgrade-skips-holds` (`apps/server/src/avalon/spaceEngine/build/build.ts`): ordinary `v1 -> v2`
   upgrades called `store.publish(..., holds: false)` because `returning` was only true for `goBack`
   and archived Spaces, allowing v2 to go live with live records (including locked/done records or
   records written between check and tap) that violate v2's new rules.
2. `bringback-was-includes-away` (`apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts`):
   `fitted` compiled `[...live.sources, ...away]` as `was` for `brokenRules`, making `was` equal to
   `now` on `bringBack` and subtracting every record broken while archived (e.g. a linked record
   edited in another Space) as "already broken".
3. `tap-marks-before-publish` (`apps/server/src/avalon/spaceEngine/build/build.ts`): `publish` saved
   `draft.asked.tapped` before `store.publish` succeeded; when `store.publish` refused (e.g. a
   misfit record written meanwhile) or crashed, the draft stayed unpublished while its card became
   `null`.
4. `stale-check-overwrites` (`apps/server/src/avalon/spaceEngine/build/build.ts`): `remember` saved
   against `draft.rev` alone without checking `company.definition` or a newer stored check, so a
   slower check from an older definition could overwrite a newer passing check and wipe `asked`.
5. `pause-before-dedupe` (`apps/server/src/avalon/spaceEngine/service/SpaceEngine.ts`): `act` ran
   `pausedStep` outside the transaction before `store.act` checked `avalon_engine_requests`, falsely
   refusing an idempotent retry of an already-committed write after the Space was paused; the client
   (`act.ts`) then dropped the `requestId` and could double-apply the write after resume.

**Read again on 2026-12-31** for naming whose reminders stop: the cards for pausing, archiving and
publishing a change count open records first, and the count is kept in the history note. It is a read
that blocks nothing, so no draft, check, tap, swap or pause step changes.
