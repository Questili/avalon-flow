import { KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinIdentity, type PersonIdentity } from "../../chat/KinIdentity.ts";
import { keysIn } from "../../chat/messageLinks.ts";
import { outsideIn } from "../build/outside.ts";
import { type BroughtOver, momentIn } from "../compare/bringOver.ts";
import { compareCompany, type Difference, stateOf } from "../compare/compare.ts";
import type { LeftOut, Topic } from "../compare/left.ts";
import type { RoleGiven } from "../compare/members.ts";
import { checksOf, cx, run } from "../engine.ts";
import type { C } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import { normalizeKey } from "../search/keys.ts";
import { fromSql, Query } from "../sql.ts";
import type { Row } from "../store/answers.ts";
import { type Catalog, namesOf, tableOf } from "../store/catalog.ts";
import { columnsOf, fieldsOf } from "../store/load.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore, Who } from "../types.ts";
import type { Back } from "./readBack.ts";
import type { OldWorld } from "./readOld.ts";
import { compareSight } from "./sight.ts";
import type { OldHistory } from "./history.ts";
import { keptDiffers, type Repointed } from "./keep.ts";
import type { OldTable } from "./ledger.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

export type VerificationCheck = {
  readonly name: string;
  readonly checked: number;
  readonly ok: boolean;
  readonly mismatches: ReadonlyArray<string>;
};
export type VerificationReport = {
  readonly ok: boolean;
  readonly checks: ReadonlyArray<VerificationCheck>;
  readonly differences: ReadonlyArray<Difference>;
  readonly mismatches: ReadonlyArray<string>;
  /** Each money list's total by currency, in its smallest unit, the same before and after. */
  readonly totals: ReadonlyArray<{
    readonly what: string;
    readonly currency: string;
    readonly minor: string;
  }>;
  /** Records that moved whole but break a rule of their Space, so their next change asks for a fix. */
  readonly toFix: ReadonlyArray<{ readonly say: string; readonly records: ReadonlyArray<string> }>;
};

/** Leftovers another check speaks for: old changes, numbering, sight and what lies beside the lists. */
const BESIDE: ReadonlySet<Topic> = new Set<Topic>([
  "old_words",
  "number_style",
  "sees_less",
  "outside_comments",
  "comments_left",
  "reminders_off",
  "chat_promises",
  "proposed_receipts",
  "proposed_lists",
  "money_cards",
  "approvals",
  "open_questions",
  "bills_waiting",
  "social_posts",
  "watches",
  "processes",
  "ledger_entries",
  "recommendations",
  "screens",
]);

/** One way to write a value: no field and an empty one say the same, and so does key order. */
const plain = (value: unknown): string =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)
    ? "nothing"
    : typeof value === "object" && !Array.isArray(value)
      ? JSON.stringify(
          Object.fromEntries(
            Object.entries(value)
              .filter(([, held]) => held !== null && held !== undefined)
              .toSorted(([a], [b]) => (a < b ? -1 : 1)),
          ),
        )
      : JSON.stringify(value);
/** A sum nobody has anything in is no money at all, however it is written. */
const sum = (value: unknown): string => {
  if (typeof value === "number") return String(Math.round(value * 1e6) / 1e6);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return plain(value);
  const some = Object.fromEntries(Object.entries(value).filter(([, held]) => held !== 0));
  return Object.keys(some).length === 0 ? "0" : plain(some);
};

const refsInJson = (value: unknown, out: Set<string>) => {
  if (value === null || typeof value !== "object") return;
  if (!Array.isArray(value)) {
    const { recordId, key } = value as { recordId?: unknown; key?: unknown };
    if (typeof recordId === "string") out.add(recordId);
    if (typeof key === "string") out.add(key);
  }
  for (const child of Object.values(value)) refsInJson(child, out);
};

/** Everything the move wrote, read back and held against the old tables, before it is committed. */
export const verifyTransfer = Effect.fn("SpaceMovein.verify")(function* (input: {
  readonly orgId: KinOrgId;
  readonly ownerId: string;
  readonly now: number;
  readonly c: C;
  readonly catalog: Catalog;
  readonly brought: BroughtOver;
  readonly tables: ReadonlyArray<OldTable>;
  readonly repointed: Repointed;
  readonly history: OldHistory;
  /** Records holding words from outside, which agents must go on not trusting. */
  readonly marked: ReadonlyArray<string>;
  readonly roles: ReadonlyArray<RoleGiven>;
  readonly foreignKeysBefore: number;
  readonly leftOut: ReadonlyArray<LeftOut>;
  readonly old: OldWorld;
  readonly back: Back;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, ownerId, now, c, catalog, brought } = input;
  const at = momentIn(brought.zone);
  const moment = at(now);
  const store: SpaceStore = yield* makeSqlSpaceStore({
    moment: () => Effect.succeed(moment),
    home: () => Effect.succeed(brought.home),
  });
  const owner: Who = { id: ownerId, owner: true, roles: [] };
  const checks: Array<VerificationCheck> = [];
  const say = (name: string, checked: number, mismatches: ReadonlyArray<string>) =>
    void checks.push({ name, checked, ok: mismatches.length === 0, mismatches });

  const kept = yield* keptDiffers(orgId, input.tables);
  say("Every old row kept word for word", kept.checked, kept.wrong);
  say(
    "Chats, files, pins and bank lines point at the new records",
    Object.values(input.repointed.columns).reduce((a, b) => a + b, 0),
    input.repointed.wrong,
  );

  // What was meant to be written is what the tables hold, for every record, taken back or not.
  const cells: Array<string> = [];
  let cellsChecked = 0;
  const byKind = Map.groupBy(brought.records, (rec) => rec.kind);
  for (const [kind, table] of catalog) {
    const rows = new Map(
      (yield* sql.unsafe<Record<string, unknown> & { id: string }>(
        `SELECT i.id, i.made_at, i.made_by, t.rev, t.stage, t.cur, t.added_by, t.added_at,
            t.changed_at, t.stage_since, t.gone_at${columnsOf(table)
              .map((column) => `, ${column}`)
              .join("")}
          FROM ${tableOf(table.kind)} t JOIN kin_engine_ids i ON i.rid = t.rid WHERE i.org_id = ?`,
        [orgId],
      )).map((row) => [row.id, row]),
    );
    const links = new Map(
      (yield* sql<{ at: string; id: string }>`SELECT f.id || ' ' || l.field AS at, i.id
        FROM kin_engine_links l JOIN kin_engine_ids i ON i.rid = l.to_rid
        JOIN kin_engine_ids f ON f.rid = l.from_rid
        WHERE l.org_id = ${orgId} AND f.kind = ${table.kind} ORDER BY l.place`).reduce(
        (all, one) => all.set(one.at, [...(all.get(one.at) ?? []), one.id]),
        new Map<string, Array<string>>(),
      ),
    );
    const meant = byKind.get(kind) ?? [];
    if (rows.size !== meant.length)
      cells.push(`${kind}: ${meant.length} records were meant to move and ${rows.size} are there`);
    for (const rec of meant) {
      const row = rows.get(rec.id);
      if (row === undefined) {
        cells.push(`${rec.id} (${rec.from.key ?? rec.from.recordId}) isn't there`);
        continue;
      }
      const held = fieldsOf(table, row);
      const is = (what: string, there: unknown, wanted: unknown) => {
        cellsChecked += 1;
        if (plain(there) !== plain(wanted))
          cells.push(`${rec.id}.${what}: ${plain(there)} instead of ${plain(wanted)}`);
      };
      for (const [name, column] of table.live) {
        is(name, held[name], rec.cells[name]);
        if (column.holds === "links")
          is(name, links.get(`${rec.id} ${column.field}`), rec.cells[name]);
      }
      is("stage", row.stage, rec.stage);
      is("currency", row.cur, rec.currency ?? brought.home);
      is(
        "who added it",
        [row.added_by, row.made_by],
        [rec.from.addedBy ?? "", rec.from.addedBy ?? ""],
      );
      is(
        "when it was added",
        [row.added_at, row.made_at],
        [at(rec.from.addedAt), rec.from.addedAt],
      );
      is("when it changed", row.changed_at, at(rec.from.changedAt));
      is("when it got to its stage", row.stage_since, at(rec.since ?? rec.from.addedAt));
      is("taken back", row.gone_at, rec.reversed ? at(rec.from.changedAt) : null);
      is("version", row.rev, input.history.revs.get(rec.id));
    }
  }
  say("Every value of every record, read back", cellsChecked, cells);

  const { old, back } = input;
  say("Every old entry, read a second way, against every new record", back.checked, back.wrong);
  const heard: Array<string> = [];
  const printed = new Map(input.leftOut.map((one) => [one.topic, new Set(one.ids)]));
  for (const [topic, ids] of old.told)
    for (const id of ids)
      if (printed.get(topic)?.has(id) !== true) heard.push(`${topic}: ${id} is said nowhere`);
  for (const [topic, ids] of printed)
    if (!BESIDE.has(topic))
      for (const id of ids)
        if (old.told.get(topic)?.has(id) !== true) heard.push(`${topic}: ${id} isn't left out`);
  say(
    "What stays behind is said, all of it",
    [...old.told.values()].reduce((sum, ids) => sum + ids.size, 0),
    heard,
  );

  const ownerIdentity: PersonIdentity = {
    _tag: "person",
    orgId,
    personId: KinPersonId.make(ownerId),
  };
  const compared = yield* compareCompany({
    orgId,
    now,
    c,
    brought,
    leftOut: input.leftOut,
    roles: input.roles,
  }).pipe(
    Effect.provide(
      Layer.mock(KinIdentity)({
        owner: ownerIdentity,
        isAgentThread: () => false,
        isLeadThread: () => false,
      }),
    ),
  );
  say(
    "What each person sees on the old screens and in Spaces",
    Object.values(compared.compared).reduce((a, b) => a + (b ?? 0), 0),
    compared.differences.map(
      (one) =>
        `${one.reader}, ${one.check}, ${one.of}, ${one.what}: ${one.today} before, ${one.engine} now`,
    ),
  );

  // The stored figures against the same figures worked out in memory.
  const figures: Array<string> = [];
  const held = withHeldRoles(c);
  const currencies = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`).map((one) => one.code);
  const state = stateOf(held, brought.records, brought.home, brought.zone, now);
  const x = cx(held, state, ownerId);
  const all = Object.entries(held.figures);
  for (const [name, figure] of all) {
    const asked = new Query(
      held,
      namesOf(catalog),
      owner,
      moment,
      currencies,
      state.company,
    ).figure(figure.node, {});
    const [answer] =
      asked === undefined
        ? []
        : yield* sql.unsafe<Row>(asked.text, asked.values as ReadonlyArray<unknown>);
    const [stored, worked] = [sum(fromSql(figure.node.ty, answer?.v)), sum(run(x, figure.node))];
    if (stored !== worked) figures.push(`${name}: ${stored} stored, ${worked} worked out`);
  }
  say("Figures", all.length, figures);

  const past: Array<string> = [];
  const written = yield* sql<{
    id: string;
    rev: number;
    at: number;
    by: string;
    via: string;
    op: string;
    was: string;
    became: string;
  }>`SELECT i.id, c.rev, c.at, c.by_id AS "by", c.via, c.op, c.was, c.became
    FROM kin_engine_changes c JOIN kin_engine_ids i ON i.rid = c.rid
    WHERE c.org_id = ${orgId} ORDER BY c.seq`;
  if (written.length !== input.history.entries.length)
    past.push(
      `${input.history.entries.length} entries were meant to move, ${written.length} are there`,
    );
  for (const [i, one] of input.history.entries.entries()) {
    const there = written[i];
    const want = [
      one.id,
      one.rev,
      one.at,
      one.by,
      one.via,
      one.op,
      encodeJson(one.was),
      encodeJson(one.became),
    ];
    const have = there && [
      there.id,
      there.rev,
      there.at,
      there.by,
      there.via,
      there.op,
      there.was,
      there.became,
    ];
    if (encodeJson(have) !== encodeJson(want)) past.push(`${one.id}, change ${one.rev} differs`);
  }
  const [oldLog] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_record_changes c
    JOIN kin_engine_moved m ON m.org_id = c.org_id AND m.old_id = c.record_id
    WHERE c.org_id = ${orgId}`;
  if (oldLog!.n !== input.history.fromOldChanges)
    past.push(`${oldLog!.n} old changes, ${input.history.fromOldChanges} carried`);
  say("History: who did what, when, in order", input.history.entries.length, past);

  const trusted: Array<string> = [];
  for (const id of input.marked)
    if ((yield* outsideIn(store, orgId, owner, [id])).length === 0)
      trusted.push(`${id} holds words from outside and nothing says so any more`);
  say("Words from outside are still marked", input.marked.length, trusted);

  const [comments] = yield* sql<{ old: number; kept: number; files: number; notes: number }>`SELECT
      (SELECT COUNT(*) FROM kin_record_comments c JOIN kin_engine_moved m
        ON m.org_id = c.org_id AND m.old_id = c.record_id WHERE c.org_id = ${orgId}) AS old,
      (SELECT COUNT(*) FROM kin_record_comments c JOIN kin_engine_moved m
        ON m.org_id = c.org_id AND m.old_id = c.record_id
        JOIN kin_engine_ids i ON i.rid = m.rid
        JOIN kin_engine_record_notes n ON n.org_id = c.org_id AND n.note_id = c.comment_id
          AND n.record_id = i.id AND n.seq = c.seq AND n.body = c.body
          AND n.author_kind = c.author_kind AND n.author_id = c.author_id
          AND n.files_json = c.files_json AND n.created_at = c.created_at
          AND n.removed_at IS c.removed_at AND n.removed_by_id IS c.removed_by_id
        WHERE c.org_id = ${orgId}) AS kept,
      (SELECT COUNT(*) FROM kin_record_comment_files f JOIN kin_record_comments c
        ON c.org_id = f.org_id AND c.comment_id = f.comment_id
        JOIN kin_engine_moved m ON m.org_id = c.org_id AND m.old_id = c.record_id
        LEFT JOIN kin_engine_record_note_files n
          ON n.org_id = f.org_id AND n.attachment_id = f.attachment_id AND n.note_id = f.comment_id
        WHERE f.org_id = ${orgId} AND n.note_id IS NULL) AS files,
      (SELECT COUNT(*) FROM kin_engine_record_notes WHERE org_id = ${orgId}) AS notes`;
  say("Comments and their files", comments!.old, [
    ...(comments!.old === comments!.kept
      ? []
      : [`${comments!.old} comments, ${comments!.kept} kept the same`]),
    ...(comments!.files === 0 ? [] : [`${comments!.files} comment files lost their note`]),
    ...(comments!.notes === comments!.old
      ? []
      : [`${comments!.notes} notes, not ${comments!.old}`]),
  ]);

  // Roles both ways: nobody lost one, and nobody was given one nobody meant.
  const roles: Array<string> = [];
  const given = yield* store.held(orgId);
  const line = (one: RoleGiven) => `${one.person} ${one.space} ${one.role}`;
  const wanted = new Set(input.roles.map(line));
  const there = new Set(given.map(line));
  for (const one of wanted) if (!there.has(one)) roles.push(`${one} is missing`);
  for (const one of there) if (!wanted.has(one)) roles.push(`${one} was never meant`);
  say("Roles", wanted.size, roles);
  // Asked again with the roles that are really there, whoever wrote them.
  const sight = yield* compareSight({ orgId, c, catalog, old, back, moment, roles: given });
  say("Who can read what, for every person and every value", sight.checked, sight.leaks);
  const missed = new Set(
    input.leftOut.flatMap((one) => (one.topic === "sees_less" ? one.names : [])),
  );
  const unsaid = sight.less.flatMap((one) => one.names).filter((one) => !missed.has(one));
  say("What someone can't read any more is said", missed.size, unsaid);

  const counters: Array<string> = [];
  const stored = new Map(
    (yield* sql<{ name: string; n: number }>`SELECT name, n FROM kin_engine_counters
      WHERE org_id = ${orgId}`).map((one) => [one.name, one.n]),
  );
  const least = new Map(Object.entries(brought.serialCounters ?? {}));
  for (const [kind, recs] of byKind)
    least.set(
      kind,
      recs.reduce((most, rec) => Math.max(most, Number(rec.id.slice(kind.length + 1))), 0),
    );
  for (const [name, n] of least)
    if ((stored.get(name) ?? 0) < n)
      counters.push(`${name} would count on from ${stored.get(name) ?? 0}, and ${n} is used`);
  say("Numbers never given twice", least.size, counters);

  // Every key and id a message or a card names opens the record it named.
  const opens: Array<string> = [];
  const keys = new Map(
    (yield* sql<{ key: string; id: string }>`SELECT k.key, i.id FROM kin_engine_keys k
      JOIN kin_engine_ids i ON i.rid = k.rid WHERE k.org_id = ${orgId}`).map((one) => [
      one.key,
      one.id,
    ]),
  );
  const ids = new Map(
    (yield* sql<{ old: string; id: string }>`SELECT m.old_id AS old, i.id FROM kin_engine_moved m
      JOIN kin_engine_ids i ON i.rid = m.rid WHERE m.org_id = ${orgId}`).map((one) => [
      one.old,
      one.id,
    ]),
  );
  const should = new Map<string, string>();
  for (const rec of brought.records)
    if (rec.from.key !== null && brought.idOf.get(rec.from.recordId) === rec.id) {
      should.set(rec.from.key, rec.id);
      if (keys.get(normalizeKey(rec.from.key)) !== rec.id)
        opens.push(`${rec.from.key} doesn't open ${rec.id}`);
      if (ids.get(rec.from.recordId) !== rec.id)
        opens.push(`The old id of ${rec.from.key} doesn't open ${rec.id}`);
    }
  let named = should.size;
  const look = (where: string, refs: Iterable<string>) => {
    for (const ref of refs) {
      const wants = should.get(ref) ?? brought.idOf.get(ref);
      if (wants === undefined) continue;
      named += 1;
      if ((keys.get(normalizeKey(ref)) ?? ids.get(ref)) !== wants && ids.has(ref))
        opens.push(`${where} names ${ref}, which opens something else`);
    }
  };
  for (const one of yield* sql<{ id: string; body: string; refs: string | null }>`SELECT
      message_id AS id, body, refs_json AS refs FROM kin_messages WHERE org_id = ${orgId}`) {
    const found = new Set<string>(keysIn(one.body));
    refsInJson(Option.getOrNull(decodeJson(one.refs ?? "null")), found);
    look(`Message ${one.id}`, found);
  }
  for (const one of yield* sql<{ id: string; json: string }>`SELECT widget_id AS id,
        state_json AS json FROM kin_widgets WHERE org_id = ${orgId}
      UNION ALL SELECT widget_id, plan_json FROM kin_card_plans WHERE org_id = ${orgId}`) {
    const found = new Set<string>();
    refsInJson(Option.getOrNull(decodeJson(one.json)), found);
    look(`Card ${one.id}`, found);
  }
  say("Keys and ids named in chats and cards", named, opens);

  const broken = (yield* sql`PRAGMA foreign_key_check`).length;
  const [cursor] = yield* sql<{ ok: number }>`SELECT last_seq =
      (SELECT COALESCE(MAX(seq), 0) FROM kin_engine_changes WHERE org_id = ${orgId}) AS ok
    FROM kin_engine_wait_cursor WHERE org_id = ${orgId}`;
  say("The database's own links, and no old reminder sent again", 2, [
    ...(broken === input.foreignKeysBefore
      ? []
      : [`${broken} broken links in the database, ${input.foreignKeysBefore} before the move`]),
    ...(cursor?.ok === 1 ? [] : ["The first look for what is due would go through old history"]),
  ]);

  const toFix = checksOf(c).all.flatMap((check) => {
    const bad = (state.by[check.kind] ?? []).filter(
      (rec) =>
        !rec.undone &&
        // A line of a confirmed statement can't be changed by design; nothing is wrong with it.
        rec.kind !== "bank_lines" &&
        check.bad(cx(c, state), rec),
    );
    const keyOf = new Map(brought.records.map((rec) => [rec.id, rec.from.key ?? rec.id]));
    return bad.length === 0
      ? []
      : [{ say: check.say, records: bad.map((rec) => keyOf.get(rec.id) ?? rec.id) }];
  });
  const mismatches = checks.flatMap((one) => one.mismatches);
  return {
    ok: mismatches.length === 0,
    checks,
    differences: compared.differences,
    mismatches,
    totals: [],
    toFix,
  } satisfies VerificationReport;
});
