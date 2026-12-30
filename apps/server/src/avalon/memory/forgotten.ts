import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { MemoryItemFrontMatter } from "@t3tools/contracts/avalonLead";
import { AVALON_SCOPE_COMPANY } from "@t3tools/contracts/avalonScopes";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { endedBy } from "./frontMatter.ts";

const encodePaths = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

type Item = Pick<MemoryItemFrontMatter, "id" | "invalid_at" | "superseded_by"> & {
  readonly path: string;
};

/**
 * What no agent is given: an item a person ended with nothing in its place, and every older version
 * it had replaced. One an agent marked no longer true, or replaced by an item that still stands, is
 * history: agents see it marked, so they don't save it again from an old chat.
 */
export const forgottenAmong = Effect.fn("Memory.forgottenAmong")(function* <Head extends Item>(
  orgId: AvalonOrgId,
  heads: ReadonlyArray<Head>,
): Effect.fn.Return<ReadonlySet<Head>, SqlError.SqlError, SqlClient.SqlClient> {
  const now = yield* Clock.currentTimeMillis;
  const ended = heads.filter((head) => head.superseded_by === null && endedBy(head, now));
  if (ended.length === 0) return new Set<Head>();
  const sql = yield* SqlClient.SqlClient;
  // Who wrote it last says who ended it: repairs aside, nothing changes an item after its end.
  const rows = yield* sql<{ path: string }>`SELECT v.path FROM avalon_memory_slot_versions v
    WHERE v.org_id = ${orgId} AND v.scope_id = ${AVALON_SCOPE_COMPANY} AND v.by_kind = 'person'
      AND v.path IN (SELECT value FROM json_each(${encodePaths(ended.map(({ path }) => path))}))
      AND v.seq = (SELECT MAX(w.seq) FROM avalon_memory_slot_versions w WHERE w.org_id = v.org_id
        AND w.scope_id = v.scope_id AND w.path = v.path AND w.by_kind <> 'system')`;
  const byPerson = new Set(rows.map((row) => row.path));
  const gone = new Set(ended.filter((head) => byPerson.has(head.path)));
  if (gone.size === 0) return gone;
  const byId = Map.groupBy(heads, (head) => head.id);
  for (let size = 0; size !== gone.size;) {
    size = gone.size;
    for (const head of heads) {
      const next = head.superseded_by === null ? undefined : byId.get(head.superseded_by);
      if (next?.every((one) => gone.has(one))) gone.add(head);
    }
  }
  return gone;
});
