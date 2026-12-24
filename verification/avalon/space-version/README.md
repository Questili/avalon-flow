# Life of a Space's version (`node scripts/avalon-model.ts space-version`)

Models a dynamic Space's versions and the records written meanwhile: drafting and discarding,
background checks (joined, answered by a kept pass, or slower than a newer one), publish cards that
wait and are checked again when something under them goes live, tapping (stale cards and two owners
racing), the atomic swap with the records Settings moves for it, changes of looks that go live at
once and their Undo, going back, pause and resume, archive or putting away and bringing back,
removing a record and Undo, server crashes at every point (with an optional engine upgrade on
restart), and two offline devices queuing conflicting edits and retrying lost replies.

**Confirmed** against avalon `4e7143e3ba8` with this branch's two fixes to `many/putBack.ts`
(2026-12-25), action by action against the covered code: 830,534 states, all 12 rules hold,
`--variants` 22/22 caught. Three places where the code still differs are under **Still open**.

**Promises (rules).**

- `NeverLiveWithoutPass`: what a Space does never goes live without a passing full check of its own:
  of that exact draft, over what is live, beside Spaces and engine (or a direct bring-back of a
  version that passed whose beside Spaces and engine are unchanged). A change of looks goes live
  with no check, as the product says, and carries the pass of the version whose meaning it keeps.
  _Harm:_ an unchecked, failed, unfinished, borrowed or stale-engine pass runs over company records.
- `OneLiveVersion`: at most one version is live at a time, never live and archived simultaneously,
  and every published version stays immutable. _Harm:_ split-brain rules or rewritten version history.
- `StaleTapChangesNothing`: a tap publishes only what its card says; one on an old card (after a
  draft edit, another version going live under it, an engine upgrade, or a second owner's tap)
  changes nothing. _Harm:_ an owner's tap applies over a company state they never previewed.
- `RecordsFitLiveRules`: no record write or Undo is applied under rules it was not checked against,
  and no version swap (upgrade, going back, or bringing back) goes live while live records violate
  its rules. _Harm:_ live company data silently breaks the Space's own invariants.
- `NoRecordOutOfSight`: a Space put away while others still use it keeps no record. _Harm:_ a record
  is saved, or said to be back, where nobody can open it.
- `MovesComeWithSwap`: the records Settings moves out of a step or choice change only in the moment
  the new version goes live. _Harm:_ a refused publish leaves records moved for nothing.
- `NoWriteLostOrDoubled`: no acknowledged write is lost across crashes, swaps or archives; a late
  offline device never silently overwrites a newer record revision; and a retried request under the
  same `requestId` is applied at most once (even across a pause or version swap). _Harm:_ lost
  updates, silent clobbering between two phones, or double-recorded payments.
- `CardSurvivesFailedTap`: if `store.publish` refuses or the server crashes before commit, the
  publish card stays. _Harm:_ the publish button disappears even though nothing went live.
- `NewerCheckNotClobbered`: a slower check started against an older company never overwrites a newer
  result or wipes an active publish card. _Harm:_ a live publish card vanishes mid-review.
- `AlwaysRecovers`, `RunningCheckEnds`, `WaitingCardSettles` (liveness, weak fairness on `Recover`,
  `CheckFinish`, and a waiting card's re-check and re-ask): the server comes back up, no check stays
  stuck, and a card that says it is being checked again is answered. _Harm:_ a publish button that
  says "in a few minutes" forever.

**Bound.** Default: up to 3 published versions (`MaxVer = 3`, enough for `v1 -> v2 -> goBack(v1)`),
3 draft saves (`MaxRev = 3`), 3 moves of the company definition (`MaxDef = 3`) and 1 disruption
(`Troubles = 1`: a crash, another Space going live, a pause, or a record removed), about a minute.
`--bound wide` (`MaxDef = 4`, `Troubles = 2`): 14,609,688 states, the invariants in under 3 min; the
liveness rules were not run there.

**Model choices.**

- A check stands on what the draft and every linked Space say, live and as they would be
  (`standsOn`), not on the definition number: a pause, or a Space linked to nothing here, leaves a
  card good. `otherVer` is one linked Space.
- A kept pass that answers exactly this question is the same step as a search that passes, so only
  the variant `kept-pass-of-another` keeps any. That a pass is keyed by all it depends on is read
  from `checker/full.ts` and tested in `checker/passes.test.ts`, not modelled.
- Publish cards have one step and no example question; the code has neither any more.

**Left out.**

- Individual record fields, formulas, SQL parity, and role sight (`check.ts`, `checker/roleProof.ts`).
- Bundles of two or more new drafts at once, and a new Space taking a sleeping one's name.
- A waiting card that becomes good again only because a change of looks was undone.
- Whether a change is only of looks (`isLooksOnly`); see **Still open**.
- Role-assignment and `space_manage_ask` cards (modelled as their effects: `TogglePause`, `Archive`,
  `BringBack*`).

**Covers**

- `apps/server/src/avalon/spaceEngine/build/build.ts` (drafts, checks, cards, the tap)
- `apps/server/src/avalon/spaceEngine/build/standsOn.ts` (what a check stands on)
- `apps/server/src/avalon/spaceEngine/build/together.ts` (drafts that go live together)
- `apps/server/src/avalon/spaceEngine/build/govern.ts` (go back, archive, put away, bring back)
- `apps/server/src/avalon/spaceEngine/build/drafts.ts` (saves by rev)
- `apps/server/src/avalon/spaceEngine/build/joinedChecks.ts` (shared checks)
- `apps/server/src/avalon/spaceEngine/build/chatCard.ts` (cards in chat, re-checking those that wait)
- `apps/server/src/avalon/spaceEngine/checker/full.ts`
- `apps/server/src/avalon/spaceEngine/checker/passes.ts`
- `apps/server/src/avalon/spaceEngine/checker/keptPasses.ts` (kept passes)
- `apps/server/src/avalon/spaceEngine/adjust/service.ts` (looks at once, Undo, Settings)
- `apps/server/src/avalon/spaceEngine/adjust/migrate.ts` (records that move)
- `apps/server/src/avalon/spaceEngine/asleep.ts` (Spaces put away)
- `apps/server/src/avalon/spaceEngine/many/putBack.ts` (Undo of a removal)
- `apps/server/src/avalon/spaceEngine/store/SqlSpaceStore.ts` (transactional publish, act, dedupe, pause)
- `apps/server/src/avalon/spaceEngine/store/fits.ts` (what a version is held to)
- `apps/server/src/avalon/spaceEngine/service/SpaceEngine.ts` (act's entry)
- `apps/server/src/avalon/spaceEngine/service/memoryStore.ts` (parity)
- `apps/server/src/avalon/spaceEngine/engine.ts` (`decide`)
- `packages/client-runtime/src/avalon/engine/act.ts` (the client's `requestId`)

**Still open** (the code differs; the rule stands).

1. `restart-forgets-recheck` (`build/chatCard.ts`, `followPublishCards`): after a restart, a waiting
   card that was asked for only in the app is not checked again until another Space goes live.
2. `store/SqlSpaceStore.ts` and `service/SpaceEngine.ts`: an edit merged with somebody else's is
   remembered by its merged commands, so the retry of a lost reply is refused though it was saved.
   Nothing is lost or doubled, so no rule here breaks.
3. `adjust/rewrite.ts` (`isLooksOnly`): a rename that makes two labels alike, or no longer alike,
   counts as looks, though the search reads label likeness. No wrong result was shown from it.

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

**Found in code (2026-12-25).** Both in `many/putBack.ts`, fixed.

6. `putback-skips-fit`: a publish holds only the records that are here, and Undo put a removed one
   back at a step or with a choice the live version no longer has.
7. `putback-into-sleeper`: Undo said a record was back in a Space that had been put away since.
