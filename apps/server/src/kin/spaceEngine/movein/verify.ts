import { KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinIdentity, type PersonIdentity } from "../../chat/KinIdentity.ts";
import { keysIn } from "../../chat/messageLinks.ts";
import { momentIn, type BroughtOver } from "../compare/bringOver.ts";

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
import { compareCompany, stateOf, type Difference } from "../compare/compare.ts";
import { cx, run } from "../engine.ts";
import type { C } from "../lang.ts";
import { heldIn, withHeldRoles } from "../roles.ts";
import { fromSql, Query } from "../sql.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import { toRow, type Row } from "../store/answers.ts";
import { namesOf, type Catalog } from "../store/catalog.ts";
import type { Raw, SpaceStore, Who } from "../types.ts";
import type { HistoryCarryResult } from "./history.ts";
import { resolveMovedLink } from "./schema.ts";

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
};

const DATE_TYPES = new Set(["date", "datetime"]);
const PERSON_TYPES = new Set(["person", "people"]);
const LINK_TYPES = new Set(["link", "links"]);
const FILE_TYPES = new Set(["file", "files"]);

const norm = (value: unknown): string => {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return JSON.stringify(Math.round(value * 1e6) / 1e6);
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== 0 && v !== null && v !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : 1));
    if (entries.length === 0) return "0";
    return JSON.stringify(Object.fromEntries(entries));
  }
  return JSON.stringify(value);
};

/** Recursively extracts `recordId` and `key` strings from a widget or card-plan JSON payload. */
const refsInJson = (value: unknown, out: Set<string>) => {
  if (value === null || value === undefined || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) refsInJson(item, out);
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.recordId === "string" && obj.recordId.length > 0) out.add(obj.recordId);
  if (typeof obj.key === "string" && /^[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}$/.test(obj.key))
    out.add(obj.key);
  for (const child of Object.values(obj)) refsInJson(child, out);
};

/**
 * Verifies every count, sum/figure, link, file, person, role, privacy rule, date, history entry,
 * serial counter, and chat/card link inside the transfer transaction (or rehearsal copy).
 * Any single mismatch sets `ok: false`.
 */
export const verifyTransfer = Effect.fn("SpaceMovein.verify")(function* (input: {
  readonly orgId: KinOrgId;
  readonly ownerId: string;
  readonly now: number;
  readonly c: C;
  readonly catalog: Catalog;
  readonly brought: BroughtOver;
  readonly rids: ReadonlyMap<string, number>;
  readonly history: HistoryCarryResult;
  readonly expectedRoles: ReadonlyArray<{
    readonly person: string;
    readonly space: string;
    readonly role: string;
  }>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, ownerId, now, c, catalog, brought, rids, history } = input;
  const momentStr = momentIn(brought.zone)(now);
  const store: SpaceStore = yield* makeSqlSpaceStore({
    moment: () => Effect.succeed(momentStr),
    home: () => Effect.succeed(brought.home),
  });
  const ownerWho: Who = { id: ownerId, owner: true, roles: [] };
  const checks: Array<VerificationCheck> = [];
  const allMismatches: Array<string> = [];
  const recordCheck = (name: string, checked: number, mismatches: ReadonlyArray<string>) => {
    checks.push({ name, checked, ok: mismatches.length === 0, mismatches });
    allMismatches.push(...mismatches);
  };

  // 1. Old company vs engine comparison (records, sums, figures, and every person's sight).
  const ownerIdentity: PersonIdentity = {
    _tag: "person",
    orgId,
    personId: KinPersonId.make(ownerId),
  };
  const compared = yield* compareCompany({ orgId, now, c, brought }).pipe(
    Effect.provide(
      Layer.mock(KinIdentity)({
        owner: ownerIdentity,
        isAgentThread: () => false,
        isLeadThread: () => false,
      }),
    ),
  );
  const compareMismatches = compared.differences.map(
    (one) =>
      `${one.reader} · ${one.check} · ${one.of} · ${one.what}: old says ${one.today}, new says ${one.engine}`,
  );
  recordCheck(
    "Old vs new records, sums and visibility",
    Object.values(compared.compared).reduce((a, b) => a + (b ?? 0), 0),
    compareMismatches,
  );

  // 2. Counts per kind in SQL tables vs brought records.
  const countMismatches: Array<string> = [];
  let countChecked = 0;
  const byKind = Map.groupBy(brought.records, (rec) => rec.kind);
  for (const kind of Object.keys(c.kinds)) {
    const expectedAll = byKind.get(kind) ?? [];
    const expectedLive = expectedAll.filter((rec) => !rec.reversed).length;
    const listed = yield* store.list(orgId, ownerWho, { kind, size: 1 });
    const actualLive = listed?.count ?? 0;
    const table = catalog.get(kind);
    const [totalRow] =
      table === undefined
        ? [{ n: 0 }]
        : yield* sql.unsafe<{ n: number }>(`SELECT COUNT(*) AS n FROM kin_k_${table.kind}`);
    const actualTotal = totalRow?.n ?? 0;
    countChecked += 1;
    if (actualLive !== expectedLive)
      countMismatches.push(`${kind}: expected ${expectedLive} live records, found ${actualLive}`);
    if (actualTotal !== expectedAll.length)
      countMismatches.push(
        `${kind}: expected ${expectedAll.length} total rows (including reversed), found ${actualTotal}`,
      );
  }
  recordCheck("Counts per kind", countChecked, countMismatches);

  // 3. SQL figures vs in-memory engine figures (proves sums in SQL match compareCompany).
  const sumMismatches: Array<string> = [];
  let sumChecked = 0;
  const cRoles = withHeldRoles(c);
  const names = namesOf(catalog);
  const usedCurrencies = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`).map((one) => one.code);
  const query = () => new Query(cRoles, names, ownerWho, momentStr, usedCurrencies);
  const memState = stateOf(cRoles, brought.records, brought.home, brought.zone, now);
  memState.now = momentStr;
  memState.today = momentStr.slice(0, 10);
  const x = cx(cRoles, memState, ownerId);
  for (const [name, fig] of Object.entries(cRoles.figures)) {
    const stmt = query().figure(fig.node, {});
    const [answer] =
      stmt === undefined
        ? []
        : yield* sql.unsafe<Row>(stmt.text, stmt.values as ReadonlyArray<unknown>);
    const sqlVal = fromSql(fig.node.ty, answer?.v);
    const memAns = run(x, fig.node);
    sumChecked += 1;
    if (norm(sqlVal) !== norm(memAns))
      sumMismatches.push(`Figure ${name}: SQL says ${norm(sqlVal)}, expected ${norm(memAns)}`);
  }
  recordCheck("Sums and figures (SQL vs engine)", sumChecked, sumMismatches);

  // 4, 5, 6, 7. Per-record SQL checks (batched per kind): links, files, people, dates.
  const linkMismatches: Array<string> = [];
  const fileMismatches: Array<string> = [];
  const personMismatches: Array<string> = [];
  const dateMismatches: Array<string> = [];
  let linkChecked = 0;
  let fileChecked = 0;
  let personChecked = 0;
  let dateChecked = 0;

  for (const [kind, recs] of byKind) {
    const kindDef = c.kinds[kind];
    if (kindDef === undefined) continue;
    const liveRecs = recs.filter((rec) => !rec.reversed);
    if (liveRecs.length === 0) continue;
    const byId = new Map<string, ReturnType<typeof toRow>["row"]>();
    const kindRids = liveRecs.flatMap((rec) => rids.get(rec.id) ?? []);
    for (let at = 0; at < kindRids.length; at += 200) {
      const chunk = kindRids.slice(at, at + 200);
      const asked = query().records(kind, { rids: chunk });
      const fetched = yield* sql.unsafe<Row>(asked.text, asked.values as ReadonlyArray<unknown>);
      for (const row of fetched) {
        const decoded = toRow(cRoles, ownerWho, kind, asked, row);
        byId.set(decoded.row.id, decoded.row);
      }
    }
    for (const rec of liveRecs) {
      const stored = byId.get(rec.id);
      if (stored === undefined) {
        linkMismatches.push(
          `Record ${rec.id} (${rec.from.key ?? rec.from.recordId}) missing in SQL`,
        );
        continue;
      }
      for (const [fieldName, fieldDef] of Object.entries(kindDef.fields)) {
        const expected = (rec.cells[fieldName] ?? null) as Raw;
        const actual = (stored.cells[fieldName] ?? null) as Raw;
        const ty = fieldDef.ty.t;
        if (LINK_TYPES.has(ty)) {
          if (expected !== null && (!Array.isArray(expected) || expected.length > 0)) {
            linkChecked += 1;
            if (norm(actual) !== norm(expected))
              linkMismatches.push(
                `${rec.id}.${fieldName}: expected ${norm(expected)}, found ${norm(actual)}`,
              );
          }
        } else if (FILE_TYPES.has(ty)) {
          if (expected !== null && (!Array.isArray(expected) || expected.length > 0)) {
            fileChecked += 1;
            if (norm(actual) !== norm(expected))
              fileMismatches.push(
                `${rec.id}.${fieldName}: expected ${norm(expected)}, found ${norm(actual)}`,
              );
          }
        } else if (PERSON_TYPES.has(ty)) {
          if (expected !== null && (!Array.isArray(expected) || expected.length > 0)) {
            personChecked += 1;
            if (norm(actual) !== norm(expected))
              personMismatches.push(
                `${rec.id}.${fieldName}: expected ${norm(expected)}, found ${norm(actual)}`,
              );
          }
        } else if (DATE_TYPES.has(ty)) {
          if (expected !== null) {
            dateChecked += 1;
            if (norm(actual) !== norm(expected))
              dateMismatches.push(
                `${rec.id}.${fieldName}: expected ${norm(expected)}, found ${norm(actual)}`,
              );
          }
        }
      }
    }
  }

  // Verify roles in kin_engine_roles match expected roles for every active non-owner member.
  const actualRoles = yield* store.held(orgId);
  const actualRoleSet = new Set(
    actualRoles.map((r) => `${r.person}\u0000${r.space}\u0000${r.role}`),
  );
  for (const exp of input.expectedRoles) {
    personChecked += 1;
    const key = `${exp.person}\u0000${exp.space}\u0000${exp.role}`;
    if (!actualRoleSet.has(key))
      personMismatches.push(`Role ${exp.space}.${exp.role} missing for person ${exp.person}`);
  }

  recordCheck("Links between records", linkChecked, linkMismatches);
  recordCheck("Files", fileChecked, fileMismatches);
  recordCheck("People and roles", personChecked, personMismatches);
  recordCheck("Dates", dateChecked, dateMismatches);

  // 8. History & who-did-it verification (batched count + non-owner privacy).
  const historyMismatches: Array<string> = [];
  let historyChecked = 0;
  const histCounts = new Map(
    (yield* sql<{ rid: number; n: number }>`SELECT rid, COUNT(*) AS n FROM kin_engine_changes
      WHERE org_id = ${orgId} AND rid IS NOT NULL GROUP BY rid`).map((one) => [one.rid, one.n]),
  );
  for (const [rid, expectedCount] of history.expectedByRid) {
    const actualCount = histCounts.get(rid) ?? 0;
    historyChecked += expectedCount;
    if (actualCount < expectedCount)
      historyMismatches.push(
        `Record rid ${rid}: expected at least ${expectedCount} history entries, found ${actualCount}`,
      );
  }
  // Verify non-owners cannot see private records or their history through SQL store.
  const nonOwners = yield* sql<{ id: string }>`SELECT person_id AS id FROM kin_people
    WHERE org_id = ${orgId} AND removed_at IS NULL AND access = 'member' ORDER BY person_id`;
  const privateRecs = brought.records.filter((rec) => !rec.reversed && rec.cells.private === "yes");
  for (const member of nonOwners) {
    const memberRoles = actualRoles
      .filter((r) => r.person === member.id)
      .map((r) => heldIn(r.space, r.role));
    const memberWho: Who = { id: member.id, owner: false, roles: memberRoles };
    for (const priv of privateRecs) {
      // Tasks marked private by or assigned to this member stay visible to them.
      if (
        priv.kind === "tasks" &&
        (priv.cells.owner === member.id ||
          priv.cells.marked_by === member.id ||
          (Array.isArray(priv.cells.with) && priv.cells.with.includes(member.id)) ||
          (Array.isArray(priv.cells.attending) && priv.cells.attending.includes(member.id)))
      )
        continue;
      historyChecked += 1;
      const seenRec = yield* store.record(orgId, memberWho, priv.id);
      const seenHist = yield* store.history(orgId, memberWho, priv.id);
      if (seenRec !== undefined || seenHist !== undefined)
        historyMismatches.push(
          `Privacy leak: member ${member.id} could open private ${priv.id} (${priv.from.key ?? priv.from.recordId})`,
        );
    }
  }
  recordCheck("History, who-did-it and privacy", historyChecked, historyMismatches);

  // 9. Serial numbers and counters.
  const counterMismatches: Array<string> = [];
  let counterChecked = 0;
  const storedCounters = new Map(
    (yield* sql<{ name: string; n: number }>`SELECT name, n FROM kin_engine_counters
      WHERE org_id = ${orgId}`).map((one) => [one.name, one.n]),
  );
  for (const [name, expectedMin] of Object.entries(brought.serialCounters ?? {})) {
    counterChecked += 1;
    const actual = storedCounters.get(name) ?? 0;
    if (actual < expectedMin)
      counterMismatches.push(`Counter ${name}: expected >= ${expectedMin}, found ${actual}`);
  }
  for (const [kind, recs] of byKind) {
    counterChecked += 1;
    const maxId = Math.max(0, ...recs.map((r) => Number(r.id.slice(r.id.indexOf(":") + 1)) || 0));
    const actual = storedCounters.get(kind) ?? 0;
    if (actual < maxId)
      counterMismatches.push(`ID counter ${kind}: expected >= ${maxId}, found ${actual}`);
  }
  recordCheck("Serial numbers and counters", counterChecked, counterMismatches);

  // 10. Links inside chats and cards resolve to the exact moved record.
  const chatLinkMismatches: Array<string> = [];
  let chatLinksChecked = 0;
  const movedKeys = new Map<string, string>();
  for (const rec of brought.records)
    if (rec.from.key !== null && brought.idOf.get(rec.from.recordId) === rec.id)
      movedKeys.set(rec.from.key, rec.id);

  const checkRef = Effect.fn("SpaceMovein.checkChatRef")(function* (
    where: string,
    ref: string,
    expectedEngineId: string,
  ) {
    chatLinksChecked += 1;
    const resolved = yield* resolveMovedLink(orgId, ref);
    if (resolved === undefined || resolved.engineId !== expectedEngineId) {
      chatLinkMismatches.push(
        `${where} points to ${ref}: expected ${expectedEngineId}, resolved to ${resolved?.engineId ?? "nothing"}`,
      );
      return;
    }
    if (!rids.has(resolved.engineId))
      chatLinkMismatches.push(`${where} points to ${ref}: ${resolved.engineId} not in engine ids`);
  });

  // Task discussion chats.
  const taskChats = yield* sql<{
    chatId: string;
    taskRecordId: string | null;
    teamId: string | null;
  }>`
    SELECT chat_id AS "chatId", task_record_id AS "taskRecordId", team_id AS "teamId"
    FROM kin_chats WHERE org_id = ${orgId}
      AND (task_record_id IS NOT NULL OR team_id LIKE 'record:%')`;
  for (const chat of taskChats) {
    const recId =
      chat.taskRecordId ?? (chat.teamId?.startsWith("record:") ? chat.teamId.slice(7) : null);
    if (recId === null) continue;
    const engineId = brought.idOf.get(recId);
    if (engineId !== undefined) yield* checkRef(`Chat ${chat.chatId}`, recId, engineId);
  }

  // Chat messages (refs_json and keys in body).
  const messages = yield* sql<{ messageId: string; body: string; refsJson: string | null }>`
    SELECT message_id AS "messageId", body, refs_json AS "refsJson"
    FROM kin_messages WHERE org_id = ${orgId} AND status <> 'deleted'`;
  for (const msg of messages) {
    if (msg.refsJson !== null) {
      const refs = Option.getOrUndefined(decodeJson(msg.refsJson));
      if (Array.isArray(refs)) {
        for (const ref of refs) {
          if (
            typeof ref === "object" &&
            ref !== null &&
            (ref as { _tag?: unknown })._tag === "record" &&
            typeof (ref as { key?: unknown }).key === "string"
          ) {
            const key = (ref as { key: string }).key;
            const engineId = movedKeys.get(key);
            if (engineId !== undefined)
              yield* checkRef(`Message ${msg.messageId} ref`, key, engineId);
          }
        }
      }
    }
    for (const key of keysIn(msg.body)) {
      const engineId = movedKeys.get(key);
      if (engineId !== undefined) yield* checkRef(`Message ${msg.messageId} link`, key, engineId);
    }
  }

  // Chat cards (kin_widgets and kin_card_plans).
  const widgets = yield* sql<{ widgetId: string; stateJson: string }>`
    SELECT widget_id AS "widgetId", state_json AS "stateJson"
    FROM kin_widgets WHERE org_id = ${orgId}`;
  for (const w of widgets) {
    const parsed = Option.getOrUndefined(decodeJson(w.stateJson));
    if (parsed !== undefined) {
      const found = new Set<string>();
      refsInJson(parsed, found);
      for (const ref of found) {
        const engineId = brought.idOf.get(ref) ?? movedKeys.get(ref);
        if (engineId !== undefined) yield* checkRef(`Card ${w.widgetId}`, ref, engineId);
      }
    }
  }
  const hasPlans =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kin_card_plans'`;
  if (hasPlans.length > 0) {
    const plans = yield* sql<{ widgetId: string; planJson: string }>`
      SELECT widget_id AS "widgetId", plan_json AS "planJson"
      FROM kin_card_plans WHERE org_id = ${orgId}`;
    for (const p of plans) {
      const parsed = Option.getOrUndefined(decodeJson(p.planJson));
      if (parsed !== undefined) {
        const found = new Set<string>();
        refsInJson(parsed, found);
        for (const ref of found) {
          const engineId = brought.idOf.get(ref) ?? movedKeys.get(ref);
          if (engineId !== undefined) yield* checkRef(`Card plan ${p.widgetId}`, ref, engineId);
        }
      }
    }
  }

  recordCheck("Links inside chats and cards", chatLinksChecked, chatLinkMismatches);

  return {
    ok: allMismatches.length === 0,
    checks,
    differences: compared.differences,
    mismatches: allMismatches,
  } satisfies VerificationReport;
});
