import {
  type AvalonEngineViewSpec,
  AvalonEngineViewSpec as ViewSpec,
} from "@t3tools/contracts/avalonEngineViews";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { C } from "../lang.ts";
import { LINKED, PICK } from "../service/lists.ts";
import { typeIn } from "../service/shapes.ts";
import { groupsBy, sortsBy } from "./spec.ts";

export type KeptView = {
  readonly space: string;
  readonly block: string;
  readonly spec: AvalonEngineViewSpec;
};
const decodeSpec = Schema.decodeUnknownOption(Schema.fromJsonString(ViewSpec));

/** Every saved view somebody still has. Never says whose or which: only a count may leave here. */
export const keptViews = Effect.fn("SpaceViews.kept")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ space: string; block: string; spec: string }>`SELECT v.space, v.block,
      v.spec FROM avalon_engine_saved_views v
    WHERE v.org_id = ${org} AND (v.shared = 1 OR EXISTS (SELECT 1 FROM avalon_people p
      WHERE p.org_id = v.org_id AND p.person_id = v.owner_id AND p.removed_at IS NULL))`;
  return rows.flatMap(({ space, block, spec }): ReadonlyArray<KeptView> => {
    const read = decodeSpec(spec);
    return Option.isSome(read) ? [{ space, block, spec: read.value }] : [];
  });
});

const kindOf = (c: C, { space, block }: KeptView) => {
  const name = block.startsWith(PICK)
    ? block.slice(PICK.length)
    : block.startsWith(LINKED)
      ? block.slice(LINKED.length).split(".")[0]!
      : c.lists.find((list) => list.id === `${space}__${block}`)?.kind;
  return name === undefined || !Object.hasOwn(c.kinds, name) ? undefined : c.kinds[name];
};
const works = (c: C, view: KeptView) => {
  const kind = kindOf(c, view);
  const { filters = [], sort, group } = view.spec;
  return (
    kind !== undefined &&
    filters.every(({ name }) => typeIn(kind, name) !== undefined) &&
    (sort === undefined || sortsBy(kind, sort.name)) &&
    (typeof group !== "string" || groupsBy(kind, group))
  );
};
/** How many of these work now and won't: their list, or a column they go by, is gone. */
export const lostViews = (before: C, after: C, views: ReadonlyArray<KeptView>) =>
  views.filter((view) => works(before, view) && !works(after, view)).length;
