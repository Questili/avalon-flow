import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { calendarTimeMillis } from "@t3tools/contracts/avalonMoney";
import { type PersonIdentity, AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { holds } from "../people/handoverRows.ts";
import { TapHandover } from "./tapHandover.ts";
import { ownerLevel, requireOwnerLevel } from "../people/AvalonAccess.ts";
import type { Writer } from "../docs/writer.ts";
import { ownerOnly, workFailure } from "./recordRows.ts";
import { placesOf } from "./teamView.ts";
export { ownerOnly } from "./recordRows.ts";

export const theOwner = Effect.fn("AvalonWork.owner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  handover?: AvalonHandoverThing,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  yield* ownerAtSave(person, (yield* AvalonIdentity).owner, handover);
  return person;
});

/** The caller in this org, and whether they are a teammate rather than owner-level. */
export const viewerOf = Effect.fn("AvalonWork.viewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { owner } = yield* AvalonIdentity;
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  const tapped = yield* TapHandover;
  return {
    person,
    teammate:
      person.orgId !== owner.orgId ||
      !(
        (yield* ownerLevel(orgId, person.personId).pipe(Effect.mapError(() => ownerOnly))) ||
        (tapped !== undefined && (yield* holds(orgId, person.personId, tapped).pipe(workFailure)))
      ),
  };
});

export type Viewer = Effect.Success<ReturnType<typeof viewerOf>>;

/**
 * The places the host refuses the caller: none for the owner level, else each one `placesOf` says
 * they don't reach. Money's gate and `avalon.access.me` answer from this.
 */
export const placeRefusals = Effect.fn("AvalonWork.placeRefusals")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  // Files, and every doc in it, is everyone's: `docs` stays on the wire, never refused.
  if (!viewer.teammate) return { viewer, refused: { money: false, docs: false } };
  const { money } = yield* placesOf(orgId, viewer.person.personId).pipe(workFailure);
  return { viewer, refused: { money: !money, docs: false } };
});

export const writerOf = (viewer: Viewer): Writer =>
  viewer.teammate ? { ...ownerWriter(viewer.person), teammate: true } : ownerWriter(viewer.person);

export const ownerAtSave = Effect.fn("AvalonWork.ownerAtSave")(function* (
  person: PersonIdentity,
  owner: PersonIdentity,
  handover?: AvalonHandoverThing,
) {
  if (person.orgId !== owner.orgId) return yield* ownerOnly;
  const granted = handover ?? (yield* TapHandover);
  if (granted === undefined)
    return yield* requireOwnerLevel(person.orgId, person.personId, ownerOnly).pipe(workFailure);
  if (!(yield* holds(person.orgId, person.personId, granted).pipe(workFailure)))
    return yield* ownerOnly;
});

/** The write and its answer run in one transaction; an owner-level caller is asked again inside it. */
export const asViewer = Effect.fn("AvalonWork.asViewer")(function* <A, R>(
  viewer: Viewer | PersonIdentity,
  write: Effect.Effect<A, { readonly _tag: string }, R>,
  handover?: AvalonHandoverThing,
) {
  const sql = yield* SqlClient.SqlClient;
  const person = "person" in viewer ? viewer.person : viewer;
  const guard =
    "teammate" in viewer && viewer.teammate
      ? Effect.void
      : Effect.flatMap(AvalonIdentity, ({ owner }) => ownerAtSave(person, owner, handover));
  return yield* guard.pipe(Effect.andThen(write), sql.withTransaction, workFailure);
});

export const millis = (value: string, field: string) => {
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms)
    ? Effect.succeed(ms)
    : Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: `${field} is not a time.` }),
      );
};

export const ownerWriter = (person: PersonIdentity): Writer => ({
  actor: { _tag: "person", personId: person.personId },
  via: "owner",
  askedBy: person.personId,
});
