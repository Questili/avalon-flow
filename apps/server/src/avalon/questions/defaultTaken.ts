import { sha256Hex } from "../shortHash.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonChatId,
  AvalonEvent,
  AvalonEventId,
  type AvalonChoiceOutcome,
  AvalonMessageId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  AVALON_TAKEN_DEFAULT_FIELD,
  ThreadId,
  formatAvalonWhen,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { questionOutsideStamp, stampEvent } from "../lead/OutsideContent.ts";
import { turnThreadSql } from "../lead/turnThread.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import {
  primaryHolder,
  recordTitle,
  resolveRecordForViewer,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { readCatalog } from "../spaceEngine/store/catalog.ts";
import type { CKind } from "../spaceEngine/lang.ts";
import type { Cmd, Raw, RawRow } from "../spaceEngine/types.ts";
import { cutText, quoteLine } from "../text.ts";
import { holdFor, holdLine } from "../triggers/quietHold.ts";
import { type TakenPlan, isTaken, plansOf, sealPlans } from "../widgets/cardPlans.ts";
import { textLocale } from "../work/companyProfile.ts";

const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);

/** What a record change carries when Avalon Flow made it by taking a question's default. */
export const takenFor = (questionId: string) => [
  { field: AVALON_TAKEN_DEFAULT_FIELD, from: null, to: questionId },
];
/** The `via` value recorded on `avalon_engine_changes` when a question's default is taken. */
export const defaultTakenVia = (questionId: string) => `default:${questionId}`;
/** The told ledger's key for a question's "went with the default" notice is this, then its id. */
export const TAKEN_KEY = "default_taken:";

const takenLine = (
  label: string,
  about: { readonly key: string; readonly title: string } | { readonly question: string },
  by: string,
) =>
  `You didn't answer by ${by}, so I went with ${quoteLine(label, 60)} ${
    "key" in about ? `for ${about.key} ${about.title}` : `on ${quoteLine(about.question, 120)}`
  }.`;

/** The Undo line of a taken default's note: it names the record only to a person who saw it. */
export const undoLine = (plan: TakenPlan) =>
  plan.hidden === true
    ? `Put back what ${quoteLine(plan.label, 60)} changed`
    : `Put ${plan.key} ${quoteLine(plan.title)} back as it was`;

export const takenBy = (
  fields: ReadonlyArray<{ readonly field: string; readonly to: unknown }>,
) => {
  const to = fields.find((one) => one.field === AVALON_TAKEN_DEFAULT_FIELD)?.to;
  return typeof to === "string" ? to : undefined;
};

type EngineChangeRow = {
  readonly seq: number;
  readonly rid: number;
  readonly rev: number;
  readonly recordId: string;
  readonly op: string;
  readonly byId: string;
  readonly was: Readonly<Record<string, Raw>>;
  readonly became: Readonly<Record<string, Raw>>;
};

/** Decodes numeric column ids in `avalon_engine_changes` back to field names using the live catalog. */
const decodeChangeFields = (
  ever: ReadonlyMap<number, { readonly name: string }>,
  json: string,
): Readonly<Record<string, Raw>> => {
  const raw = JSON.parse(json) as Readonly<Record<string, Raw>>;
  const out: Record<string, Raw> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "stage") {
      out.stage = value;
      continue;
    }
    const name = ever.get(Number(key))?.name;
    if (name !== undefined) out[name] = value;
  }
  return out;
};

/** The Space change a question's default made, found by `via = default:<questionId>`. */
const changeOf = Effect.fn("AvalonDefaultTaken.changeOf")(function* (
  orgId: AvalonOrgId,
  questionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    seq: number;
    rid: number;
    rev: number;
    recordId: string;
    kindName: string;
    op: string;
    byId: string;
    was: string;
    became: string;
  }>`SELECT c.seq, c.rid, c.rev, i.id AS "recordId", k.name AS "kindName",
      c.op, c.by_id AS "byId", c.was, c.became
    FROM avalon_engine_changes c
    JOIN avalon_engine_ids i ON i.rid = c.rid
    JOIN avalon_engine_kinds k ON k.kind = c.kind
    WHERE c.org_id = ${orgId} AND c.rid IS NOT NULL
      AND c.via = ${defaultTakenVia(questionId)}
    ORDER BY c.seq LIMIT 1`;
  if (row === undefined) return undefined;
  const catalog = yield* readCatalog(orgId);
  const table = catalog.get(row.kindName);
  const ever = table?.ever ?? new Map<number, { readonly name: string }>();
  const store = yield* spaceStore();
  const rec = yield* resolveRecordForViewer(orgId, systemWho(), row.recordId);
  const title = rec === undefined ? row.recordId : recordTitle(rec.cKind, rec.row);
  return {
    seq: row.seq,
    rid: row.rid,
    rev: row.rev,
    recordId: row.recordId,
    key: row.recordId,
    title,
    op: row.op,
    byId: row.byId,
    was: decodeChangeFields(ever, row.was),
    became: decodeChangeFields(ever, row.became),
    store,
  };
});

/** True if a later Space change on `rid` already restored every key in `change.was`. */
const putBackSince = Effect.fn("AvalonDefaultTaken.putBackSince")(function* (
  orgId: AvalonOrgId,
  change: Pick<EngineChangeRow, "rid" | "seq" | "was"> & { readonly kindName?: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const later = yield* sql<{
    kindName: string;
    byId: string;
    became: string;
  }>`SELECT k.name AS "kindName", c.by_id AS "byId", c.became
    FROM avalon_engine_changes c
    JOIN avalon_engine_kinds k ON k.kind = c.kind
    WHERE c.org_id = ${orgId} AND c.rid = ${change.rid} AND c.seq > ${change.seq}
    ORDER BY c.seq`;
  if (later.length === 0) return undefined;
  const catalog = yield* readCatalog(orgId);
  const keys = Object.keys(change.was);
  if (keys.length === 0) return undefined;
  for (const row of later) {
    const ever = catalog.get(row.kindName)?.ever ?? new Map<number, { readonly name: string }>();
    const became = decodeChangeFields(ever, row.became);
    const restored = keys.every(
      (key) => key in became && JSON.stringify(became[key]) === JSON.stringify(change.was[key]),
    );
    if (restored) {
      const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${row.byId}`;
      return { by: row.byId, name: person?.name };
    }
  }
  return undefined;
});

/** Builds the inverse Space command(s) for a change (`was` -> `became`), or undefined if none exists. */
const inverseCommands = (
  cKind: CKind,
  row: RawRow,
  was: Readonly<Record<string, Raw>>,
): ReadonlyArray<Cmd> | undefined => {
  const fieldEdits: Record<string, unknown> = {};
  let stageTarget: string | undefined;
  for (const [key, value] of Object.entries(was)) {
    if (key === "stage") {
      if (typeof value === "string" && value !== row.stage) stageTarget = value;
      continue;
    }
    if (cKind.fields[key] !== undefined && !cKind.fields[key]!.d.auto) {
      fieldEdits[key] = value;
    }
  }
  const commands: Array<Cmd> = [];
  if (stageTarget !== undefined) {
    const move = Object.entries(cKind.d.moves ?? {}).find(
      ([, def]) => row.stage !== null && def.from.includes(row.stage) && def.to === stageTarget,
    );
    if (move === undefined) return undefined;
    commands.push({
      do: "move",
      id: row.id,
      rev: row.rev,
      by: move[0],
      ...(Object.keys(fieldEdits).length > 0 ? { with: fieldEdits } : {}),
    });
    return commands;
  }
  if (Object.keys(fieldEdits).length === 0) return undefined;
  commands.push({ do: "edit", id: row.id, rev: row.rev, with: fieldEdits });
  return commands;
};

/**
 * Tells the one person asked (`personOfChat`), once, in their chat with the asker, what Avalon Flow
 * went with after `dueAt` on their clock `zone`: a card whose Undo puts back a Space change it
 * made, else a line. Viewer-scoped so hidden records are never named.
 */
export const tellTaken = Effect.fn("AvalonDefaultTaken.tell")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly questionId: string;
    readonly agentId: AvalonAgentId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly label: string;
    readonly question: string;
    readonly about: ReadonlyArray<string>;
    readonly dueAt: number;
    readonly zone: string;
    readonly now: number;
  },
  chat: Pick<AvalonChatService["Service"], "ask" | "notice">,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = input;
  const change = yield* changeOf(orgId, input.questionId);
  const who = yield* whoFor(orgId, input.personId);
  const shown =
    change === undefined
      ? undefined
      : (yield* resolveRecordForViewer(orgId, who, change.recordId)) !== undefined
        ? change
        : undefined;
  let named: { readonly key: string; readonly title: string } | undefined;
  if (change === undefined && input.about.length > 0) {
    for (const ref of input.about) {
      const seen = yield* resolveRecordForViewer(orgId, who, ref);
      if (seen !== undefined) {
        named = { key: seen.id, title: recordTitle(seen.cKind, seen.row) };
        break;
      }
    }
  }
  const locale = yield* textLocale(orgId);
  const part = (style: "time" | "day") =>
    formatAvalonWhen(input.dueAt, style, { zone: input.zone, locale }).replace(/,/g, "");
  const by = `${part("time")} (${part("day")})`;
  const line = takenLine(input.label, shown ?? named ?? { question: input.question }, by);
  const since = change === undefined ? undefined : yield* putBackSince(orgId, change);
  const [agent] = yield* sql<{ owner: string; threadId: string | null }>`SELECT
      a.owner_person_id AS owner, ${turnThreadSql(sql, "l", sql`${input.chatId}`)} AS "threadId"
    FROM avalon_agents a JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${input.agentId} AND a.retired_at IS NULL`;
  if (
    change !== undefined &&
    since === undefined &&
    agent !== undefined &&
    agent.threadId !== null
  ) {
    const plan = (kind: TakenPlan["kind"]): TakenPlan => ({
      kind,
      questionId: input.questionId,
      agentId: input.agentId,
      recordId: change.recordId,
      key: change.key,
      title: change.title,
      label: input.label,
      seq: change.seq,
      rev: change.rev,
      ...(shown === undefined ? { hidden: true as const } : {}),
    });
    const asked = {
      question: cutText(line, 240),
      options: [{ label: "Undo" }, { label: "Keep it" }],
      actions: [{ label: "Undo", line: undoLine(plan("undo_default")) }, undefined],
      untilAnswered: true as const,
    };
    const card = yield* chat.ask(
      {
        _tag: "agent",
        orgId,
        agentId: input.agentId,
        ownerPersonId: AvalonPersonId.make(agent.owner),
        threadId: ThreadId.make(agent.threadId),
        hostPosted: true,
      },
      {
        ...asked,
        chatId: input.chatId,
        clientMessageId: `${STORED_ID.defaultTaken}${input.questionId}`,
      },
    );
    yield* sealPlans({
      orgId,
      chatId: input.chatId,
      widgetId: card.widgetId,
      plans: [
        { optionId: "option-1", plan: plan("undo_default") },
        { optionId: "option-2", plan: plan("keep_default") },
      ],
      now: input.now,
    });
    yield* markTaken(orgId, input.personId, input.questionId, card.messageId, input.now);
    return;
  }
  const messageId = AvalonMessageId.make(`${STORED_ID.defaultTaken}${input.questionId}`);
  yield* chat.notice({
    orgId,
    chatId: input.chatId,
    messageId,
    audience: "chat",
    body:
      since === undefined
        ? line
        : `${line} ${
            since.by === input.personId
              ? "You have since put it back."
              : since.name === undefined
                ? "It has since been put back."
                : `${since.name} has since put it back.`
          }`,
    when: { at: DateTime.formatIso(DateTime.makeUnsafe(input.dueAt)), zone: input.zone, text: by },
    ...(agent === undefined ? {} : { from: input.agentId }),
  });
  yield* markTaken(orgId, input.personId, input.questionId, messageId, input.now);
});

export const tellDeclined = Effect.fn("AvalonDefaultTaken.tellDeclined")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly questionId: string;
    readonly agentId: AvalonAgentId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly label: string;
    readonly recordId: string | undefined;
  },
  chat: Pick<AvalonChatService["Service"], "notice">,
) {
  const { orgId, personId } = input;
  const who = yield* whoFor(orgId, personId);
  const shown =
    input.recordId === undefined
      ? undefined
      : yield* resolveRecordForViewer(orgId, who, input.recordId);
  const label = shown === undefined ? "it" : recordTitle(shown.cKind, shown.row);
  const body = `I didn't go with ${quoteLine(input.label, 60)}: ${label} changed since I asked. Tell me what you'd like.`;
  yield* askerSays(
    {
      ...input,
      messageId: AvalonMessageId.make(`${STORED_ID.defaultDeclined}${input.questionId}`),
      body,
    },
    chat,
  );
});

export const tellWithdrawn = Effect.fn("AvalonDefaultTaken.tellWithdrawn")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly questionId: string;
    readonly agentId: AvalonAgentId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly question: string;
  },
  chat: Pick<AvalonChatService["Service"], "notice">,
) {
  const body = `I've closed my question ${quoteLine(input.question, 80)}: its choices changed since I asked. Tell me what you'd like.`;
  yield* askerSays(
    {
      ...input,
      messageId: AvalonMessageId.make(`${STORED_ID.questionWithdrawn}${input.questionId}`),
      body,
    },
    chat,
  );
});

const askerSays = Effect.fn("AvalonDefaultTaken.askerSays")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly messageId: AvalonMessageId;
    readonly body: string;
  },
  chat: Pick<AvalonChatService["Service"], "notice">,
) {
  const { orgId, personId, chatId, messageId, body } = input;
  const held = yield* holdFor({ orgId, personId, chatId });
  if (held !== undefined)
    return yield* holdLine({
      orgId,
      chatId,
      personId,
      key: messageId,
      body,
      audience: "chat",
      at: held.at,
      quiet: held.why,
      agentId: input.agentId,
    });
  yield* chat.notice({ orgId, chatId, messageId, audience: "chat", body, from: input.agentId });
});

const markTaken = Effect.fn("AvalonDefaultTaken.markTold")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  questionId: string,
  messageId: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
    VALUES (${orgId}, ${personId}, ${`${TAKEN_KEY}${questionId}`}, ${messageId}, 'told', ${now})
    ON CONFLICT DO NOTHING`;
});

const tellUndone = Effect.fn("AvalonDefaultTaken.tellUndone")(function* (
  orgId: AvalonOrgId,
  taken: { readonly questionId: string; readonly agentId: string; readonly name: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
    FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${taken.agentId}`;
  const [question] = yield* sql<{ personId: string; chatId: string }>`SELECT
      person_id AS "personId", chat_id AS "chatId"
    FROM avalon_questions WHERE org_id = ${orgId} AND question_id = ${taken.questionId}`;
  const event = yield* decodeEvent({
    _tag: "deferral.due",
    eventId: AvalonEventId.make(
      `question_${sha256Hex(`${orgId}\0${taken.questionId}\0undone`).slice(0, 32)}`,
    ),
    orgId,
    agentId: taken.agentId,
    receivedAt: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
    provenance: { _tag: "system" },
    dedupeKey: `question-undone:${taken.questionId}`,
    subject: { type: "question", questionId: taken.questionId, undone: true },
    lateByMs: 0,
    ...(lead === undefined || question === undefined || lead.ownerChatId === question.chatId
      ? {}
      : {
          origin: { agentId: taken.agentId, chatId: question.chatId, personId: question.personId },
        }),
  }).pipe(Effect.orDie);
  yield* (yield* AvalonEventQueue).enqueue(event).pipe(
    Effect.catchTags({
      AvalonEventQueueRetiredAgent: () => Effect.void,
      AvalonEventQueueUnknownAgent: () => Effect.void,
      AvalonEventQueueConflict: () => Effect.fail(notNow(taken.name)),
      AvalonEventQueueUnknownEvent: () => Effect.fail(notNow(taken.name)),
    }),
  );
  yield* stampEvent(orgId, event.eventId, yield* questionOutsideStamp(orgId, taken.questionId));
});

const notNow = (name: string) =>
  new AvalonChatError({
    reason: "conflict",
    message: `${name} couldn't be undone just now, so nothing changed. Try again.`,
  });

const undone = (why: string): AvalonChoiceOutcome => ({
  title: "Nothing was undone",
  text: `${why}, so nothing was undone.`,
});
const undoneOutcome = (
  plan: TakenPlan,
  undone: NonNullable<AvalonChoiceOutcome["undone"]>,
): AvalonChoiceOutcome => ({ title: "Undone", text: `${undoLine(plan)}.`, undone });

/**
 * Puts back what a default Avalon Flow took wrote through `SpaceRecords`, tells the asking agent
 * once, tells the record's holder it is open again, and closes every open Undo note for it.
 */
export const undoTaken = Effect.fn("AvalonDefaultTaken.undo")(function* (
  input: {
    readonly orgId: AvalonOrgId;
    readonly questionId: string;
    readonly agentId: string;
    readonly by: AvalonPersonId;
    readonly key: string;
    readonly rev?: number | undefined;
    readonly name: string;
    readonly tapped?: string | undefined;
    readonly commands?: ReadonlyArray<Cmd> | undefined;
  },
  deps: {
    readonly chat?: Pick<AvalonChatService["Service"], "closeReplaced"> | undefined;
  } = {},
) {
  const { orgId, questionId } = input;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const rec = yield* resolveRecordForViewer(orgId, systemWho(), input.key);
      if (rec === undefined) return yield* notNow(input.name);
      let commands = input.commands;
      if (commands === undefined) {
        const change = yield* changeOf(orgId, questionId);
        if (change === undefined) return yield* notNow(input.name);
        commands = inverseCommands(rec.cKind, rec.row, change.was);
      }
      if (commands === undefined || commands.length === 0) return yield* notNow(input.name);
      const actor = yield* whoFor(orgId, input.by);
      const outcome = yield* store.act(orgId, actor, {
        requestId: `undo-default:${questionId}:${input.by}`,
        via: "undo",
        commands,
      });
      if (!("ok" in outcome))
        return yield* "no" in outcome
          ? new AvalonChatError({
              reason: "invalid_state",
              message: `Nothing was undone. ${outcome.no}`,
            })
          : notNow(input.name);
      const after = yield* resolveRecordForViewer(orgId, systemWho(), rec.id);
      yield* tellUndone(orgId, { questionId, agentId: input.agentId, name: input.name });
      if (after !== undefined) {
        yield* tellReopened(orgId, {
          questionId,
          agentId: input.agentId,
          by: input.by,
          recordId: after.id,
          title: recordTitle(after.cKind, after.row),
          holder: primaryHolder(after.cKind, after.row),
        });
      }
      const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${input.by}`;
      const undid = {
        personId: input.by,
        name: person?.name ?? "Someone",
        at: DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis)),
      };
      const notes = yield* sql<{ widgetId: string }>`SELECT DISTINCT widget_id AS "widgetId"
        FROM avalon_card_plans WHERE org_id = ${orgId}
          AND json_extract(plan_json, '$.kind') = 'undo_default'
          AND json_extract(plan_json, '$.questionId') = ${questionId}
        ORDER BY widget_id`;
      for (const { widgetId } of notes) {
        if (widgetId === input.tapped || deps.chat === undefined) continue;
        const plan = [...(yield* plansOf(orgId, widgetId)).values()].find(isTaken);
        if (plan !== undefined)
          yield* deps.chat.closeReplaced({
            orgId,
            widgetId: AvalonWidgetId.make(widgetId),
            outcome: undoneOutcome(plan, undid),
          });
      }
      return undid;
    }),
  );
});

const tellReopened = Effect.fn("AvalonDefaultTaken.tellReopened")(function* (
  orgId: AvalonOrgId,
  undo: {
    readonly questionId: string;
    readonly agentId: string;
    readonly by: AvalonPersonId;
    readonly recordId: string;
    readonly title: string;
    readonly holder: string | null;
  },
) {
  if (undo.holder === null || undo.holder === undo.by) return;
  const sql = yield* SqlClient.SqlClient;
  const [isPerson] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${undo.holder} AND removed_at IS NULL`;
  if (isPerson === undefined) return;
  const owed = yield* sql`SELECT 1 FROM avalon_questions q
    WHERE q.org_id = ${orgId} AND q.question_id = ${undo.questionId} AND q.person_id = ${undo.holder}
      AND NOT EXISTS (SELECT 1 FROM avalon_pulse_told t WHERE t.org_id = q.org_id
        AND t.person_id = q.person_id AND t.fact_key = ${`${TAKEN_KEY}${undo.questionId}`})`;
  if (owed.length > 0) return;
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${undo.by}`;
  const { noticeHolder } = yield* Effect.promise(() => import("../pulse/holderNotice.ts"));
  yield* noticeHolder({
    orgId,
    personId: AvalonPersonId.make(undo.holder),
    agentId: AvalonAgentId.make(undo.agentId),
    body: `${undo.title} is open again: ${person?.name ?? "someone"} undid a default Avalon Flow had taken.`,
    key: sha256Hex(`${orgId}\0${undo.questionId}\0reopened`).slice(0, 32),
  });
});

/**
 * A tap on the note of a taken default: Keep leaves it; Undo puts back what that one Space change
 * wrote, only while the record is still at `plan.rev`.
 */
export const runTaken = Effect.fn("AvalonDefaultTaken.run")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly chatId: AvalonChatId;
    readonly widgetId: string;
  },
  plan: TakenPlan,
) {
  const { orgId, personId } = tap;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const it = plan.hidden === true ? undefined : plan.key;
  const [question] = yield* sql<{ personId: string; agentId: string; state: string }>`SELECT
      person_id AS "personId", agent_id AS "agentId", state FROM avalon_questions
    WHERE org_id = ${orgId} AND question_id = ${plan.questionId}`;
  const rec = yield* resolveRecordForViewer(orgId, systemWho(), plan.recordId);
  const [change] = yield* sql<{ kindName: string; was: string }>`SELECT
      k.name AS "kindName", c.was
    FROM avalon_engine_changes c
    JOIN avalon_engine_kinds k ON k.kind = c.kind
    JOIN avalon_engine_ids i ON i.rid = c.rid
    WHERE c.org_id = ${orgId} AND i.id = ${plan.recordId} AND c.seq = ${plan.seq}`;
  if (
    question === undefined ||
    question.state !== "default_taken" ||
    question.agentId !== plan.agentId ||
    rec === undefined ||
    change === undefined
  )
    return undone(`${it ?? "It"} isn't there as it was`);
  const catalog = yield* readCatalog(orgId);
  const ever = catalog.get(change.kindName)?.ever ?? new Map<number, { readonly name: string }>();
  const was = decodeChangeFields(ever, change.was);
  const commands = inverseCommands(rec.cKind, rec.row, was);
  const owner = yield* ownerLevel(orgId, personId);
  let mayChange = owner;
  if (!mayChange && commands !== undefined) {
    const actor = yield* whoFor(orgId, personId);
    const probe = yield* store.act(orgId, actor, {
      requestId: `undo-probe:${plan.questionId}:${personId}:${plan.seq}`,
      via: "undo",
      commands,
      dry: true,
    });
    mayChange = "ok" in probe;
  }
  if (!mayChange && question.personId !== personId)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `Only the person it was asked of, or someone who may change ${it ?? "it"}, can undo this.`,
    });
  if (plan.kind === "keep_default")
    return { title: "Kept", text: `${quoteLine(plan.label, 60)} stands.` };
  if (rec.row.rev !== plan.rev) return undone(`${it ?? "It"} changed since`);
  if (commands === undefined) return undone(`Avalon Flow can't put ${it ?? "it"} back on its own`);
  if (!mayChange) return undone(`You can't change ${it ?? "it"}`);
  const undid = yield* undoTaken({
    orgId,
    questionId: plan.questionId,
    agentId: plan.agentId,
    by: personId,
    key: rec.id,
    rev: plan.rev,
    name: it ?? "It",
    tapped: tap.widgetId,
    commands,
  });
  return undoneOutcome(plan, undid);
});
