import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  KinChatError,
  type KinHandoverThing,
  type KinOrgId,
  calendarTimeMillis,
} from "@t3tools/contracts";
import { type PersonIdentity, KinIdentity } from "../chat/KinIdentity.ts";
import { holds } from "../people/handoverRows.ts";
import { TapHandover } from "./tapHandover.ts";
import { ownerLevel, requireOwnerLevel } from "../people/KinAccess.ts";
import type { Writer } from "../docs/writer.ts";
import { ownerOnly, workFailure } from "./recordRows.ts";
import { placesOf } from "./teamView.ts";
export { ownerOnly } from "./recordRows.ts";

export const theOwner = Effect.fn("KinWork.owner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
  handover?: KinHandoverThing,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  yield* ownerAtSave(person, (yield* KinIdentity).owner, handover);
  return person;
});

/** The caller in this org, and whether they are a teammate rather than owner-level. */
export const viewerOf = Effect.fn("KinWork.viewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const { owner } = yield* KinIdentity;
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
 * they don't reach. Money's gate and `kin.access.me` answer from this.
 */
export const placeRefusals = Effect.fn("KinWork.placeRefusals")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  // Files, and every doc in it, is everyone's: `docs` stays on the wire, never refused.
  if (!viewer.teammate) return { viewer, refused: { money: false, docs: false } };
  const { money } = yield* placesOf(orgId, viewer.person.personId).pipe(workFailure);
  return { viewer, refused: { money: !money, docs: false } };
});

export const writerOf = (viewer: Viewer): Writer =>
  viewer.teammate ? { ...ownerWriter(viewer.person), teammate: true } : ownerWriter(viewer.person);

export const ownerAtSave = Effect.fn("KinWork.ownerAtSave")(function* (
  person: PersonIdentity,
  owner: PersonIdentity,
  handover?: KinHandoverThing,
) {
  if (person.orgId !== owner.orgId) return yield* ownerOnly;
  const granted = handover ?? (yield* TapHandover);
  if (granted === undefined)
    return yield* requireOwnerLevel(person.orgId, person.personId, ownerOnly).pipe(workFailure);
  if (!(yield* holds(person.orgId, person.personId, granted).pipe(workFailure)))
    return yield* ownerOnly;
});

/** The write and its answer run in one transaction; an owner-level caller is asked again inside it. */
export const asViewer = Effect.fn("KinWork.asViewer")(function* <A, R>(
  viewer: Viewer | PersonIdentity,
  write: Effect.Effect<A, { readonly _tag: string }, R>,
  handover?: KinHandoverThing,
) {
  const sql = yield* SqlClient.SqlClient;
  const person = "person" in viewer ? viewer.person : viewer;
  const guard =
    "teammate" in viewer && viewer.teammate
      ? Effect.void
      : Effect.flatMap(KinIdentity, ({ owner }) => ownerAtSave(person, owner, handover));
  return yield* guard.pipe(Effect.andThen(write), sql.withTransaction, workFailure);
});

export const millis = (value: string, field: string) => {
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms)
    ? Effect.succeed(ms)
    : Effect.fail(
        new KinChatError({ reason: "invalid_state", message: `${field} is not a time.` }),
      );
};

export const ownerWriter = (person: PersonIdentity): Writer => ({
  actor: { _tag: "person", personId: person.personId },
  via: "owner",
  askedBy: person.personId,
});
