import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../../people/AvalonAccess.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import type { Raw, RawRow } from "../types.ts";
import { hasPromises, KEPT_IN, PROMISES } from "./builtIn.ts";

const PAGE = 200;
const GROUPS = [
  ["promise", "promises"],
  ["contract", "contracts"],
  ["filing", "filings"],
  ["other", "others"],
] as const;

const yes = (value: Raw | undefined) => (value === "yes" ? true : undefined);

/**
 * Promises and dates as this person may read it, one short entry each, in the order they fall due.
 * What isn't set is absent. Undefined when there is nothing they can see.
 */
export const promisesFile = Effect.fn("SpacePromises.file")(function* (
  orgId: AvalonOrgId,
  personId: string,
  /** Also what is over, for a copy that leaves the app. */
  all = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  if (!hasPromises(yield* store.company(orgId))) return undefined;
  const who = yield* store.who(orgId, {
    id: personId,
    owner: yield* ownerLevel(orgId, personId as never),
  });
  const rows: Array<RawRow> = [];
  let cursor: string | undefined;
  do {
    const page = yield* store.list(orgId, who, {
      kind: PROMISES,
      size: PAGE,
      sort: { name: "act_by" },
      ...(all ? {} : { filters: [{ name: "stage", is: ["open"] }] }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    rows.push(...(page?.rows ?? []));
    cursor = page?.next;
  } while (cursor !== undefined);
  if (rows.length === 0) return undefined;
  const handles = new Map(
    (yield* sql<{ id: string; handle: string }>`SELECT person_id AS id, handle FROM avalon_people
      WHERE org_id = ${orgId}`).map((one) => [one.id, one.handle]),
  );
  const titles = yield* store.titles(
    orgId,
    who,
    rows.flatMap(({ cells }) => {
      const id = cells[KEPT_IN];
      return typeof id === "string" ? [id] : [];
    }),
  );
  const entry = ({ stage, cells }: RawRow) => {
    const handle = (name: string) => handles.get(String(cells[name] ?? ""));
    const keptIn = String(cells[KEPT_IN] ?? "");
    const isContract = cells.sort === "contract";
    const hasNotice = isContract && typeof cells.notice_days === "number";
    const said = {
      what: cells.what,
      owed_by: cells.side === "theirs" ? "them" : "us",
      looked_after_by: handle("holder"),
      with: cells.other_side,
      promised_to: handle("teammate"),
      [isContract ? "ends" : "due"]: cells.due,
      notice_days: hasNotice ? cells.notice_days : undefined,
      say_no_by: hasNotice ? cells.act_by : undefined,
      renews_itself: isContract ? yes(cells.renews_itself) : undefined,
      repeats: cells.repeat_every,
      from: cells.source,
      kept_in: titles.has(keptIn) ? keptIn : undefined,
      checked:
        (cells.checked_on ?? cells.checked_at) == null
          ? undefined
          : { on: cells.checked_on ?? undefined, against: cells.checked_at ?? undefined },
      owners_only: yes(cells.private),
      state: stage,
      ended: cells.ending,
    };
    return Object.fromEntries(
      Object.entries(said).filter(([, value]) => value !== undefined && value !== null),
    );
  };
  return Object.fromEntries(
    GROUPS.flatMap(([sort, name]) => {
      const some = rows.filter(({ cells }) => (cells.sort ?? "other") === sort);
      return some.length === 0 ? [] : [[name, some.map(entry)] as const];
    }),
  );
});
