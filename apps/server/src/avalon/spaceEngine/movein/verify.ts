import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonIdentity, type PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { keysIn } from "../../chat/messageLinks.ts";
import { outsideIn } from "../build/outside.ts";
import { type BroughtOver, momentIn } from "../compare/bringOver.ts";
import { compareCompany, type Difference, stateOf } from "../compare/compare.ts";
import { compareFigures, type TodaysFigures } from "../compare/figures.ts";
import type { LeftOut, Topic } from "../compare/left.ts";
import type { Member, Opened, RoleGiven } from "../compare/members.ts";
import { checksOf, cx, run } from "../engine.ts";
import type { C } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import { normalizeKey } from "../search/keys.ts";
import { fromSql, Query } from "../sql.ts";
import type { Row } from "../store/answers.ts";
import { type Catalog, namesOf } from "../store/catalog.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { SpaceStore, Who } from "../types.ts";
import { readBack } from "./readBack.ts";
import type { OldWorld } from "./readOld.ts";
import { comparePowers, type TodaysPowers } from "./powers.ts";
import { readPast } from "./readPast.ts";
import {
  countersNow,
  docLinksNow,
  namesNow,
  type readNames,
  spacesNow,
  totalsNow,
} from "./readRest.ts";
import { compareSight } from "./sight.ts";
import type { OldHistory } from "./history.ts";
import { keptDiffers, type Repointed } from "./keep.ts";
import type { OldTable } from "./ledger.ts";

/** The check an owner can put right by hand, so the report says how. */
export const SIGHT = "Who can read what, for every person and every value";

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
  /** Numbers that differ for a reason, each with both, for the owner to say yes to. */
  readonly figures: ReadonlyArray<LeftOut>;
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
  "number_style",
  "sees_less",
  "changes_less",
  "changes_more",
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
  readonly orgId: AvalonOrgId;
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
  readonly members: ReadonlyArray<Member>;
  readonly opened: ReadonlyMap<string, Opened>;
  readonly today: TodaysFigures;
  readonly powers: TodaysPowers;
  /** What the app's own rows named before any was pointed elsewhere. */
  readonly names: Effect.Success<ReturnType<typeof readNames>>;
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

  const { old, members, opened } = input;
  // Read now, after the last thing the move wrote, not when the roles were worked out.
  const back = yield* readBack({ orgId, c, catalog, old });
  const names = yield* namesNow(input.names, old, back);
  say("Each chat, file, pin and match names the record it named", names.checked, names.wrong);
  const onDocs = yield* docLinksNow(orgId, old, back);
  say("Each link to a doc is on the doc", onDocs.checked, onDocs.wrong);
  say("Every old entry, read a second way, against every new record", back.checked, back.wrong);
  const past = yield* readPast({ orgId, c, catalog, old, back, marked: new Set(input.marked) });
  say("History: who did what, when, in order, against the old log", past.checked, past.wrong);
  const heard: Array<string> = [];
  const mustSay = new Map([...old.told, ["old_words" as const, past.lost]]);
  const printed = new Map(input.leftOut.map((one) => [one.topic, new Set(one.ids)]));
  for (const [topic, ids] of mustSay)
    for (const id of ids)
      if (printed.get(topic)?.has(id) !== true) heard.push(`${topic}: ${id} is said nowhere`);
  for (const [topic, ids] of printed)
    if (!BESIDE.has(topic))
      for (const id of ids)
        if (mustSay.get(topic)?.has(id) !== true) heard.push(`${topic}: ${id} isn't left out`);
  say(
    "What stays behind is said, all of it",
    [...mustSay.values()].reduce((sum, ids) => sum + ids.size, 0),
    heard,
  );

  // The stored figures against the same figures worked out in memory.
  const figures: Array<string> = [];
  const held = withHeldRoles(c);
  const currencies = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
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

  const trusted: Array<string> = [];
  for (const id of input.marked)
    if ((yield* outsideIn(store, orgId, owner, [id])).length === 0)
      trusted.push(`${id} holds words from outside and nothing says so any more`);
  say("Words from outside are still marked", input.marked.length, trusted);

  const [comments] = yield* sql<{ old: number; kept: number; files: number; notes: number }>`SELECT
      (SELECT COUNT(*) FROM avalon_record_comments c JOIN avalon_engine_moved m
        ON m.org_id = c.org_id AND m.old_id = c.record_id WHERE c.org_id = ${orgId}) AS old,
      (SELECT COUNT(*) FROM avalon_record_comments c JOIN avalon_engine_moved m
        ON m.org_id = c.org_id AND m.old_id = c.record_id
        JOIN avalon_engine_ids i ON i.rid = m.rid
        JOIN avalon_engine_record_notes n ON n.org_id = c.org_id AND n.note_id = c.comment_id
          AND n.record_id = i.id AND n.seq = c.seq AND n.body = c.body
          AND n.author_kind = c.author_kind AND n.author_id = c.author_id
          AND n.files_json = c.files_json AND n.created_at = c.created_at
          AND n.removed_at IS c.removed_at AND n.removed_by_id IS c.removed_by_id
        WHERE c.org_id = ${orgId}) AS kept,
      (SELECT COUNT(*) FROM avalon_record_comment_files f JOIN avalon_record_comments c
        ON c.org_id = f.org_id AND c.comment_id = f.comment_id
        JOIN avalon_engine_moved m ON m.org_id = c.org_id AND m.old_id = c.record_id
        LEFT JOIN avalon_engine_record_note_files n
          ON n.org_id = f.org_id AND n.attachment_id = f.attachment_id AND n.note_id = f.comment_id
        WHERE f.org_id = ${orgId} AND n.note_id IS NULL) AS files,
      (SELECT COUNT(*) FROM avalon_engine_record_notes WHERE org_id = ${orgId}) AS notes`;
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
  const line = (one: RoleGiven) => `${one.person ?? "Everyone"} ${one.space} ${one.role}`;
  const wanted = new Set(input.roles.map(line));
  const there = new Set(given.map(line));
  for (const one of wanted) if (!there.has(one)) roles.push(`${one} is missing`);
  for (const one of there) if (!wanted.has(one)) roles.push(`${one} was never meant`);
  say("Roles", wanted.size, roles);
  // Asked again with the roles that are really there, whoever wrote them.
  const sight = yield* compareSight({
    orgId,
    c,
    catalog,
    old,
    back,
    moment,
    members,
    opened,
    roles: given,
  });
  say(SIGHT, sight.checked, sight.leaks);
  const missed = new Set(
    input.leftOut.flatMap((one) => (one.topic === "sees_less" ? one.names : [])),
  );
  const unsaid = sight.less.flatMap((one) => one.names).filter((one) => !missed.has(one));
  say("What someone can't read any more is said", missed.size, unsaid);
  const able = comparePowers({ c, old, back, members, today: input.powers, now: sight.now });
  say("Who can change what, for every person and every record", able.checked, able.gains);
  const powers = (left: ReadonlyArray<LeftOut>) =>
    new Set(
      left.flatMap(({ topic, names }) =>
        topic === "changes_less" || topic === "changes_more"
          ? names.map((name) => `${topic}: ${name}`)
          : [],
      ),
    );
  const [listed, due] = [powers(input.leftOut), powers(able.told)];
  say("What someone changes more or less than today is said", listed.size, [
    ...listed.symmetricDifference(due),
  ]);

  const styles = input.leftOut.flatMap((one) => (one.topic === "number_style" ? one.ids : []));
  const counters = yield* countersNow({ orgId, c, old, back, told: styles });
  say("Every count goes on from the last number given", counters.checked, counters.wrong);
  const spaces = yield* spacesNow(orgId, brought.sources, old);
  say("Every Space is live as it was checked", spaces.checked, spaces.wrong);
  const money = yield* totalsNow(orgId, catalog, old);
  say("Money, added up by the database itself", money.checked, money.wrong);

  // Every key and id a message or a card names opens the record it named.
  const opens: Array<string> = [];
  const keys = new Map(
    (yield* sql<{ key: string; id: string }>`SELECT k.key, i.id FROM avalon_engine_keys k
      JOIN avalon_engine_ids i ON i.rid = k.rid WHERE k.org_id = ${orgId}`).map((one) => [
      one.key,
      one.id,
    ]),
  );
  const ids = new Map(
    (yield* sql<{ old: string; id: string }>`SELECT m.old_id AS old, i.id FROM avalon_engine_moved m
      JOIN avalon_engine_ids i ON i.rid = m.rid WHERE m.org_id = ${orgId}`).map((one) => [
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
      message_id AS id, body, refs_json AS refs FROM avalon_messages WHERE org_id = ${orgId}`) {
    const found = new Set<string>(keysIn(one.body));
    refsInJson(Option.getOrNull(decodeJson(one.refs ?? "null")), found);
    look(`Message ${one.id}`, found);
  }
  for (const one of yield* sql<{ id: string; json: string }>`SELECT widget_id AS id,
        state_json AS json FROM avalon_widgets WHERE org_id = ${orgId}
      UNION ALL SELECT widget_id, plan_json FROM avalon_card_plans WHERE org_id = ${orgId}`) {
    const found = new Set<string>();
    refsInJson(Option.getOrNull(decodeJson(one.json)), found);
    look(`Card ${one.id}`, found);
  }
  say("Keys and ids named in chats and cards", named, opens);

  const broken = (yield* sql`PRAGMA foreign_key_check`).length;
  const [cursor] = yield* sql<{ ok: number }>`SELECT last_seq =
      (SELECT COALESCE(MAX(seq), 0) FROM avalon_engine_changes WHERE org_id = ${orgId}) AS ok
    FROM avalon_engine_wait_cursor WHERE org_id = ${orgId}`;
  say("The database's own links, and no old reminder sent again", 2, [
    ...(broken === input.foreignKeysBefore
      ? []
      : [`${broken} broken links in the database, ${input.foreignKeysBefore} before the move`]),
    ...(cursor?.ok === 1 ? [] : ["The first look for what is due would go through old history"]),
  ]);

  const ownerIdentity: PersonIdentity = {
    _tag: "person",
    orgId,
    personId: AvalonPersonId.make(ownerId),
  };
  // The screens stand on all of the above: with a fault there they'd only repeat it.
  const agree = checks.every((one) => one.ok);
  const compared = !agree
    ? undefined
    : yield* compareCompany({
        orgId,
        now,
        c,
        brought,
        leftOut: input.leftOut,
        roles: input.roles,
        opened,
      }).pipe(
        Effect.provide(
          Layer.mock(AvalonIdentity)({
            owner: ownerIdentity,
            isAgentThread: () => false,
            isLeadThread: () => false,
          }),
        ),
      );
  if (compared !== undefined)
    say(
      "What each person sees on the old screens and in Spaces",
      Object.values(compared.compared).reduce((a, b) => a + (b ?? 0), 0),
      compared.differences.map(
        (one) =>
          `${one.reader}, ${one.check}, ${one.of}, ${one.what}: ${one.today} before, ${one.engine} now`,
      ),
    );

  const shown = agree
    ? compareFigures({
        now,
        c,
        ownerId,
        brought,
        today: input.today,
        leftOut: input.leftOut,
        members,
        roles: input.roles,
      })
    : undefined;
  if (shown !== undefined)
    say("Every number today's screens show, by today's own code", shown.checked, shown.wrong);

  const keyOf = new Map(brought.records.map((rec) => [rec.id, rec.from.key ?? rec.id]));
  const toFix = checksOf(c).all.flatMap((check) => {
    const bad = (state.by[check.kind] ?? []).filter(
      (rec) =>
        !rec.undone &&
        // A line of a confirmed statement can't be changed by design; nothing is wrong with it.
        rec.kind !== "bank_lines" &&
        check.bad(cx(c, state), rec),
    );
    return bad.length === 0
      ? []
      : [{ say: check.say, records: bad.map((rec) => keyOf.get(rec.id) ?? rec.id) }];
  });
  const blank = (value: unknown) =>
    value == null || value === "" || (Array.isArray(value) && value.length === 0);
  for (const kind of Object.values(c.kinds))
    for (const field of Object.values(kind.fields)) {
      if (field.d.need !== true && field.d.need_at === undefined) continue;
      const bare = (state.by[kind.name] ?? []).filter(
        (rec) =>
          !rec.undone &&
          (field.d.need === true || field.d.need_at!.includes(rec.stage)) &&
          blank(rec.f[field.name]),
      );
      if (bare.length > 0)
        toFix.push({
          say: `It needs ${String(field.d.words ?? field.name)}.`,
          records: bare.map((rec) => keyOf.get(rec.id) ?? rec.id),
        });
    }
  const mismatches = checks.flatMap((one) => one.mismatches);
  return {
    ok: mismatches.length === 0,
    checks,
    differences: compared?.differences ?? [],
    mismatches,
    totals: money.totals,
    figures: shown?.named ?? [],
    toFix,
  } satisfies VerificationReport;
});
