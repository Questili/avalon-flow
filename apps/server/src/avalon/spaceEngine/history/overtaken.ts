import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { peopleNames } from "../store/titles.ts";
import type { Cmd, SpaceStore, Who } from "../types.ts";

/**
 * Which fields of an edit someone saved since its writer opened the record, and the record's count
 * now. None means the two changed different things, so both can stand. Undefined when it names a
 * field its writer may not read: they are told no more than that the record changed.
 */
export const overtaken = Effect.fn("SpaceHistory.overtaken")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly store: SpaceStore;
  readonly who: Who;
  readonly edit: Extract<Cmd, { readonly do: "edit" }>;
  readonly rev: number;
}) {
  const { orgId, store, who, edit, rev } = input;
  const row = yield* store.record(orgId, who, edit.id);
  const names = Object.keys(edit.with);
  if (row === undefined || names.some((name) => !(name in row.cells))) return undefined;
  // With an owner's eyes: a change made while it was private counts too, and `names` are all theirs.
  const all = yield* store.history(orgId, { ...who, owner: true }, edit.id);
  const later = (all ?? []).filter((one) => one.rev > rev);
  const saved = (name: string) => later.findLast(({ became }) => name in became);
  const fields = names.filter((name) => saved(name) !== undefined);
  const last = fields.length === 0 ? undefined : saved(fields[0]!);
  const people = yield* peopleNames(orgId, last === undefined ? [] : [last.by]);
  const named =
    last === undefined ||
    who.owner ||
    ((yield* store.history(orgId, who, edit.id)) ?? []).some((one) => one.seq === last.seq);
  return {
    rev: row.rev,
    fields,
    by:
      last === undefined || last.by === who.id
        ? null
        : named
          ? (people.get(last.by) ?? null)
          : "Someone",
  };
});
