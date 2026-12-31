import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { PersistenceSqlError } from "../../persistence/Errors.ts";
import { ChangedLine, changesBetween, CompanyRefs, type CompanyState } from "./companyFacts.ts";

/**
 * What changed in how the company is set up, who changed it, and what it was. Every writer of it
 * runs inside `changingCompany`, which compares the whole company before and after, so a change is
 * seen however it came about. The stored rows stay the truth.
 */

/** The file's reader imports most of Avalon, writers included, so it is read at the call: at load, a cycle. */
const stateOf = (
  orgId: AvalonOrgId,
): Effect.Effect<
  CompanyState,
  PersistenceSqlError | SqlError.SqlError | Schema.SchemaError,
  SqlClient.SqlClient
> =>
  Effect.promise(() => import("./companyFile.ts")).pipe(
    Effect.flatMap((module) => module.companyState(orgId)),
  );

const LinesJson = Schema.fromJsonString(Schema.Array(ChangedLine));
const encodeLines = Schema.encodeEffect(LinesJson);
export const decodeLines = Schema.decodeUnknownEffect(LinesJson);
const RefsJson = Schema.fromJsonString(CompanyRefs);
const encodeRefs = Schema.encodeEffect(RefsJson);
const decodeRefs = Schema.decodeEffect(RefsJson);
const lastState = Effect.fn("AvalonCompanyHistory.last")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{ number: number; text: string; refs: string }>`SELECT number, text,
      refs_json AS refs FROM avalon_company_files WHERE org_id = ${orgId}
    ORDER BY number DESC LIMIT 1`;
  if (last === undefined) return undefined;
  return { number: last.number, state: { text: last.text, refs: yield* decodeRefs(last.refs) } };
});

/** The details as they read at this revision, if anything was kept of it. */
export const profileAt = Effect.fn("AvalonCompanyHistory.profileAt")(function* (
  orgId: AvalonOrgId,
  rev: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ refs: string }>`SELECT refs_json AS refs FROM avalon_company_files
    WHERE org_id = ${orgId} AND profile_rev = ${rev} ORDER BY number DESC LIMIT 1`;
  return row === undefined ? undefined : (yield* decodeRefs(row.refs)).profile;
});

/** Who changed it: a person or an agent by id, or nobody but Avalon itself. */
export interface CompanyChanger {
  readonly orgId: AvalonOrgId;
  readonly by: string | null;
  /** Who asked, where someone else approved it. */
  readonly asked?: string | undefined;
  /** The entry it puts back. */
  readonly undoes?: number | undefined;
}
const write = Effect.fn("AvalonCompanyHistory.write")(function* (
  { orgId, by, asked, undoes }: CompanyChanger,
  number: number,
  kind: "first" | "change" | "outside",
  state: CompanyState,
  lines: ReadonlyArray<ChangedLine>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_company_files (org_id, number, at, kind, by_id, asked_id, undoes,
      profile_rev, changes_json, text, refs_json)
    VALUES (${orgId}, ${number}, ${yield* Clock.currentTimeMillis}, ${kind}, ${by}, ${asked ?? null},
      ${undoes ?? null}, ${state.refs.profile.rev}, ${yield* encodeLines(lines)}, ${state.text},
      ${yield* encodeRefs(state.refs)})`;
});

/**
 * Brings the history up to `now`: its first entry, or one for what changed with nothing saying how.
 * Returns the last entry's number.
 */
const caughtUp = Effect.fn("AvalonCompanyHistory.caughtUp")(function* (
  orgId: AvalonOrgId,
  now: CompanyState,
) {
  const last = yield* lastState(orgId);
  const nobody = { orgId, by: null };
  if (last === undefined) {
    yield* write(nobody, 1, "first", now, []);
    return 1;
  }
  const lines = yield* changesBetween(last.state, now);
  if (lines.length === 0) return last.number;
  yield* write(nobody, last.number + 1, "outside", now, lines);
  return last.number + 1;
});

/** Brings the history up to how the company is set up now, before it is read. */
export const settleHistory = Effect.fn("AvalonCompanyHistory.settle")(function* (
  orgId: AvalonOrgId,
) {
  const now = yield* stateOf(orgId);
  yield* caughtUp(orgId, now);
  return now;
});

/** Set while a change is under way, so what it is made of is one entry, by whoever began it. */
export const IsChanging = Context.Reference<boolean>("t3/avalon/work/companyHistory/IsChanging", {
  defaultValue: () => false,
});

/** History never stops a change: what it missed, the next entry records as found changed. */
const kept = <A, E, R>(orgId: AvalonOrgId, what: Effect.Effect<A, E, R>) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(what)).pipe(
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("The company's history missed a change", { orgId, cause }),
        undefined,
      ),
    ),
  );

/** `changingCompany`, with what it changed; undefined inside another change, or unreadable. */
export const changedCompany = Effect.fn("AvalonCompanyHistory.change")(function* <
  A,
  E,
  R,
  E2 = never,
  R2 = never,
>(
  who: Omit<CompanyChanger, "by"> & {
    /** Read once the change is made. */
    readonly by: string | null | Effect.Effect<string | null, E2, R2>;
  },
  change: Effect.Effect<A, E, R>,
) {
  if (yield* IsChanging) return { result: yield* change, lines: undefined };
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const before = yield* kept(who.orgId, stateOf(who.orgId));
      const result = yield* change.pipe(Effect.provideService(IsChanging, true));
      if (before === undefined) return { result, lines: undefined };
      const by =
        typeof who.by === "object" && who.by !== null
          ? yield* who.by.pipe(Effect.orElseSucceed(() => null))
          : who.by;
      const lines = yield* kept(
        who.orgId,
        Effect.gen(function* () {
          const after = yield* stateOf(who.orgId);
          const lines = yield* changesBetween(before, after);
          if (lines.length === 0) return lines;
          const number = yield* caughtUp(who.orgId, before);
          yield* write({ ...who, by }, number + 1, "change", after, lines);
          return lines;
        }),
      );
      return { result, lines };
    }),
  );
});

/** Runs a change of how the company is set up, and keeps what it changed, in one transaction. */
export const changingCompany = <A, E, R, E2 = never, R2 = never>(
  who: Parameters<typeof changedCompany<A, E, R, E2, R2>>[0],
  change: Effect.Effect<A, E, R>,
) => Effect.map(changedCompany(who, change), ({ result }) => result);
