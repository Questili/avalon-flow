import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";

/**
 * The owner's things an owner (owner or co-owner) can hand to a teammate and take back. An owner
 * holds every one; everything not listed is everyone's. `money` and `clients` are the Team page's
 * Money and Clients switches. Only `mailbox` has a scope: the shared mailbox's connection id.
 */
export const AVALON_HANDOVERS = [
  "money",
  "books",
  "clients",
  "people",
  "agents",
  "connections",
  "mailbox",
  "files",
  "company",
] as const;
export const AvalonHandoverThing = Schema.Literals(AVALON_HANDOVERS);
export type AvalonHandoverThing = typeof AvalonHandoverThing.Type;

/** The handovers that name one item, by its id. */
export const AVALON_SCOPED_HANDOVERS: ReadonlySet<AvalonHandoverThing> = new Set(["mailbox"]);

export const AvalonHandoverScope = TrimmedNonEmptyString.check(Schema.isMaxLength(64));

export const AvalonHandover = Schema.Struct({
  thing: AvalonHandoverThing,
  /** The one item it covers (a shared mailbox's connection id); absent for the rest. */
  scope: Schema.optional(AvalonHandoverScope),
});
export type AvalonHandover = typeof AvalonHandover.Type;

/** Whether `held` covers `thing`, and `scope` when one is asked; unscoped asks match any scope. */
export const avalonHandoverHeld = (
  held: ReadonlyArray<AvalonHandover> | undefined,
  thing: AvalonHandoverThing,
  scope?: string,
) =>
  (held ?? []).some((one) => one.thing === thing && (scope === undefined || one.scope === scope));

/** A handover one person holds, as an owner sees it on the Team page. */
export const AvalonPersonHandover = Schema.Struct({
  personId: AvalonPersonId,
  ...AvalonHandover.fields,
  /** Absent for a Money or Clients switch turned on before handovers were recorded. */
  givenBy: Schema.optional(AvalonPersonId),
  givenAt: Schema.optional(IsoDateTime),
});
export type AvalonPersonHandover = typeof AvalonPersonHandover.Type;

/** An owner gives a teammate a handover, or takes it back; giving one held is no change. */
export const AvalonHandoverChangeInput = Schema.Struct({
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ...AvalonHandover.fields,
});
export type AvalonHandoverChangeInput = typeof AvalonHandoverChangeInput.Type;

/** What the person holds after the change. */
export const AvalonHandoverChangeResult = Schema.Struct({
  personId: AvalonPersonId,
  handovers: Schema.Array(AvalonPersonHandover),
});
export type AvalonHandoverChangeResult = typeof AvalonHandoverChangeResult.Type;
