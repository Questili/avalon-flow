import {
  kinCharacterSeat,
  KinRecordState,
  KinSpaceId,
  type KinAgentId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OPERATION_REGISTRY } from "../../operations/registry.ts";
import * as Operations from "../../operations/Operations.ts";
import type { OperationCaller } from "../../operations/Operations.ts";
import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import { sectionOnFor } from "../../shell/KinShell.ts";
import { KinRecords, type Writer } from "../../work/KinRecords.ts";
import { dueMillis, tellMoved } from "../../work/ownerWork.ts";
import { dayIn } from "../../work/money.ts";
import { ownerZone, startOfDay, type RecordRow } from "../../work/recordRows.ts";
import { isFieldDate, listDef, typedText, type ListDef } from "../../work/registers.ts";
import { KIN_OWNER_LEVEL, teamLists } from "../../work/teamView.ts";
import { isSpaceRegister, resolveCustomRegister } from "../customRegisterSource.ts";
import { workflowRecord } from "./recordAccess.ts";
import type { PendingAction, Value, Values } from "./model.ts";

/** A process's own work step the host refused or couldn't do; nothing from it was saved. */
export class ProcessWorkRefused extends Schema.TaggedError<ProcessWorkRefused>()(
  "ProcessWorkRefused",
  {
    reason: Schema.Literals(["identity", "input", "scope", "not_found", "refused"]),
    message: Schema.String,
  },
) {}

type Reason = ProcessWorkRefused["reason"];
const refuse = (reason: Reason, message: string) => new ProcessWorkRefused({ reason, message });

export interface WorkInput {
  readonly orgId: KinOrgId;
  /** The process's owner, who stays owner level for every step. */
  readonly personId: KinPersonId;
  /** The company's Chief of staff, which every write is made by. */
  readonly agentId: KinAgentId;
  /** The run step's stable idempotency key: a retried step finds its own write. */
  readonly token: string;
  /** Which workflow and Space ran this step; kept on the record's origin key. */
  readonly processId?: string;
  readonly space?: KinSpaceId;
  /** The workflow reads a private list: its tasks carry "Only me", seen by owner level and their holder. */
  readonly owners?: boolean;
  /** This run's earlier steps' tokens: what they made, this run may go on to change or link. */
  readonly earlier?: ReadonlyArray<string>;
  readonly effect: PendingAction;
}

const TOKEN = /^[A-Za-z0-9:._-]{1,160}$/;
const PROCESS_ID = /^[A-Za-z0-9._-]{1,80}$/;
const SPACE_ID = /^[a-z][a-z0-9-]{0,39}$/;
const WORKFLOW_ORIGIN = /^process:wf:([A-Za-z0-9._-]{1,80}):([a-z][a-z0-9-]{0,39}):/;

/** Extracts workflow and Space ids stored in a task's `origin_key`; null for pre-change or hand-made tasks. */
export function parseWorkflowOrigin(
  originKey: string,
): { readonly processId: string; readonly spaceId: KinSpaceId } | null {
  const match = WORKFLOW_ORIGIN.exec(originKey);
  if (!match) return null;
  return { processId: match[1]!, spaceId: KinSpaceId.make(match[2]!) };
}
const KEY = /^[A-Za-z0-9-]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TITLE_MAX = 200;
const NOTES_MAX = 4_000;
/** Plain values only: never money, files, links, people or anything that sets who sees what. */
const ENTRY_FIELD_TYPES: ReadonlySet<string> = new Set([
  "text",
  "choice",
  "date",
  "number",
  "yesno",
]);
const isState = Schema.is(KinRecordState);

const only = (values: Values, allowed: ReadonlyArray<string>) => {
  const other = Object.keys(values).find((name) => !allowed.includes(name));
  return other === undefined
    ? Effect.void
    : Effect.fail(refuse("input", `${other.slice(0, 40)} isn't something this step sets.`));
};

const optional = Effect.fn("ProcessWork.text")(function* (
  values: Values,
  name: string,
  max: number,
) {
  const value = values[name];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") return yield* refuse("input", `${name} takes text.`);
  const trimmed = value.trim();
  if (trimmed.length > max)
    return yield* refuse("input", `${name} is longer than ${max} characters.`);
  return trimmed;
});

const required = Effect.fn("ProcessWork.requiredText")(function* (
  values: Values,
  name: string,
  max: number,
) {
  const value = yield* optional(values, name, max);
  if (value === undefined || value === "") return yield* refuse("input", `${name} is needed.`);
  return value;
});

const keyOf = Effect.fn("ProcessWork.key")(function* (values: Values, name: string) {
  const key = yield* required(values, name, 40);
  if (!KEY.test(key)) return yield* refuse("input", `${name} is an entry's key, such as T-12.`);
  return key;
});

/** A list a process may add to: one the team shares, plain, with no money, numbers or label. */
const sharedListDef = Effect.fn("ProcessWork.sharedListDef")(function* (
  orgId: KinOrgId,
  list: string,
) {
  const spaceList = `list:${list}`;
  const def = isSpaceRegister(spaceList)
    ? yield* resolveCustomRegister(orgId, KIN_OWNER_LEVEL, spaceList)
    : null;
  if (
    def === null ||
    def.amount ||
    def.payments === true ||
    def.numbering !== undefined ||
    !(yield* teamLists(orgId)).has(def.id)
  )
    return yield* refuse(
      "scope",
      "That list isn't one the team shares, so a process can't use it.",
    );
  return def;
});

/**
 * An entry a process may touch: ordinary Work shared with the team, an accessible project, or a
 * shared plain list entry since the list opened; never labelled, private-scoped, held, archived,
 * or a suggestion, matching the source guards in `eventInputs`.
 */
const ordinaryRecord = Effect.fn("ProcessWork.ordinaryRecord")(function* (
  input: WorkInput,
  key: string,
) {
  const { orgId, personId } = input;
  const found = yield* workflowRecord(orgId, personId, { key });
  // An Only me task an earlier step of this same run made stays this run's to change or link.
  const row =
    found === null && (yield* madeThisRun(input, key))
      ? yield* workflowRecord(orgId, personId, { key }, undefined, true)
      : found;
  const missing = refuse("not_found", `No entry ${key} a workflow can use.`);
  if (!row) return yield* missing;
  if (row.registerId === "work" || row.registerId === "projects") {
    if (row.registerId === "projects" && !(yield* sectionOnFor(orgId, "clients")))
      return yield* missing;
    if (!(yield* listDef(orgId, row.registerId))) return yield* missing;
  } else {
    const def = yield* sharedListDef(orgId, row.registerId).pipe(Effect.mapError(() => missing));
    if (typeof def.teamSince !== "number" || row.createdAt < def.teamSince) return yield* missing;
  }
  return row;
});

const fieldValue = (def: ListDef, name: string, value: Value) => {
  const spec = def.fields.find((field) => field.key === name && field.retired !== true);
  if (spec === undefined || spec.sensitive || !ENTRY_FIELD_TYPES.has(spec.type))
    return refuse("input", `${name.slice(0, 40)} isn't a field a process sets on this list.`);
  if (value === null) return refuse("input", `${name} needs a value.`);
  const raw = typeof value === "string" ? value.trim() : value;
  switch (spec.type) {
    case "number": {
      const typed = typedText("number", String(raw));
      return typed ?? refuse("input", `${name} takes a number.`);
    }
    case "yesno": {
      const typed = typedText("yesno", String(raw));
      return typed ?? refuse("input", `${name} takes yes or no.`);
    }
    case "date":
      return typeof raw === "string" && isFieldDate(raw)
        ? raw
        : refuse("input", `${name} takes a day such as 2026-11-20.`);
    case "choice":
      return typeof raw === "string" && (spec.choices ?? []).includes(raw)
        ? raw
        : refuse("input", `${name} is one of ${(spec.choices ?? []).join(", ")}.`);
    default:
      return typeof raw === "string" && raw.length <= NOTES_MAX
        ? raw
        : refuse("input", `${name} takes text.`);
  }
};

/**
 * The person is still owner level here and the agent is still this company's live Chief of
 * staff, read inside the step's own write so neither can lapse between the check and the save.
 */
const liveIdentity = Effect.fn("ProcessWork.liveIdentity")(function* (input: WorkInput) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ domain: string }>`SELECT l.domain FROM kin_leads l
    JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    JOIN kin_people p ON p.org_id = l.org_id AND p.person_id = ${input.personId}
    WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId} AND a.retired_at IS NULL
      AND a.paused_at IS NULL AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY l.agent_id LIMIT 1`.pipe(
    Effect.mapError(() => refuse("identity", "Who this process works for couldn't be checked.")),
  );
  if (row === undefined || kinCharacterSeat(row.domain) !== "chief-of-staff")
    return yield* refuse(
      "identity",
      "This process's owner or Chief of staff is no longer who may run it.",
    );
});

/** Whether this step already saved: a retried token never writes twice. */
const alreadyDone = Effect.fn("ProcessWork.alreadyDone")(function* (orgId: KinOrgId, opId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_operations
    WHERE org_id = ${orgId} AND op_id = ${opId} AND status = 'ok' LIMIT 1`.pipe(
    Effect.orElseSucceed(() => []),
  );
  return rows.length > 0;
});

const originOf = (input: WorkInput, token: string) =>
  input.processId !== undefined &&
  input.space !== undefined &&
  PROCESS_ID.test(input.processId) &&
  SPACE_ID.test(input.space)
    ? `process:wf:${input.processId}:${input.space}:${token}`
    : `process:${token}`;

const madeThisRun = Effect.fn("ProcessWork.madeThisRun")(function* (input: WorkInput, key: string) {
  const origins = (input.earlier ?? []).map((token) => originOf(input, token));
  if (origins.length === 0) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_records WHERE org_id = ${input.orgId} AND key = ${key}
    AND origin_key IN ${sql.in(origins)} LIMIT 1`;
  return rows.length > 0;
});

/**
 * A run's writes: an agent via lead with no turn or chat, which is how `eventInputs` tells a
 * date a run wrote from one a person (or an agent in a turn or chat) wrote.
 */
export const runWriter = (personId: KinPersonId, agentId: KinAgentId): Writer => ({
  actor: { _tag: "agent", agentId },
  // `KinRecordChangeVia` is a closed set; the operation's own `via` names the process.
  via: "lead",
  askedBy: personId,
  teamShared: true,
});

const stepOf = (input: WorkInput) => {
  const { orgId, personId, agentId, token } = input;
  const writer = runWriter(personId, agentId);
  const caller: OperationCaller = {
    orgId,
    actor: { kind: "agent", agentId, personId },
    via: `process:${token}`,
    opId: `process:${token}`,
  };
  return { writer, caller, originKey: originOf(input, token) };
};

const LEFT = "The person this task was for has left the company, so it went to you.";
const TEAMMATE_TASKS_PER_DAY = 20;
const FULL = `This workflow already gave ${TEAMMATE_TASKS_PER_DAY} tasks to teammates today, so this one went to you.`;
const createTask = Effect.fn("ProcessWork.createTask")(function* (input: WorkInput) {
  const { values } = input.effect;
  yield* only(values, ["title", "notes", "assignee"]);
  const title = yield* required(values, "title", TITLE_MAX);
  const notes = yield* optional(values, "notes", NOTES_MAX);
  const meant = typeof values.assignee === "string" ? values.assignee : undefined;
  const { writer, caller, originKey } = stepOf(input);
  // Every task a workflow makes is keyed under it, so today's count for teammates is one range.
  const given = `process:wf:${input.processId}:`;
  if (meant !== undefined && (input.processId === undefined || !originKey.startsWith(given)))
    return yield* refuse("scope", "Only a workflow run can give a task to a teammate.");
  const ops = yield* Operations.resolve();
  const outcome = yield* ops.run(OPERATION_REGISTRY["record.add"].name, caller, {
    args: {
      action: "createTask",
      list: "work",
      fields: Object.keys(values).toSorted(),
      ...(input.processId !== undefined && input.space !== undefined
        ? { processId: input.processId, space: input.space }
        : {}),
    },
    execute: Effect.fn("ProcessWork.createTaskWrite")(function* () {
      yield* liveIdentity(input);
      const sql = yield* SqlClient.SqlClient;
      // The stored id, never the name again: someone else can take a departed person's name.
      const [kept] =
        meant === undefined
          ? []
          : yield* sql<{ id: KinPersonId }>`SELECT person_id AS id FROM kin_people
              WHERE org_id = ${input.orgId} AND person_id = ${meant} AND removed_at IS NULL`;
      let note = meant !== undefined && kept === undefined ? LEFT : undefined;
      if (kept !== undefined && kept.id !== input.personId) {
        const zone = yield* ownerZone(input.orgId);
        const since = startOfDay(dayIn(yield* Clock.currentTimeMillis, zone), zone);
        // The (org_id, origin_key) unique index bounds this to the workflow's own tasks.
        const [today] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM kin_records
          WHERE org_id = ${input.orgId} AND origin_key >= ${given}
            AND origin_key < ${given.slice(0, -1) + ";"} AND created_at >= ${since}
            AND NOT (owner_kind = 'person' AND owner_id = ${input.personId})`;
        if ((today?.n ?? 0) >= TEAMMATE_TASKS_PER_DAY) note = FULL;
      }
      const holder = kept !== undefined && note === undefined ? kept.id : input.personId;
      const records = yield* KinRecords;
      const { row } = yield* records.create(
        input.orgId,
        input.owners ? { ...writer, teamShared: false } : writer,
        {
          originKey,
          list: "work",
          title,
          owner: { _tag: "person", personId: holder },
          ...(notes === undefined || notes === "" ? {} : { notes }),
          // The one private-task rule ("Only me", marked by the maker): owner level and its holder.
          ...(input.owners ? { sensitive: true } : {}),
        },
      );
      if (
        row.registerId !== "work" ||
        row.sensitive !== (input.owners ? 1 : 0) ||
        (input.owners && row.markedBy !== input.personId)
      )
        return yield* refuse("scope", "That step's task isn't ordinary team work.");
      return { key: row.key, holder, ...(note === undefined ? {} : { note }) };
    }),
  });
  const { key, holder, note } = outcome.value;
  if (holder !== input.personId) {
    const made = yield* (yield* KinRecords).get(input.orgId, key);
    yield* tellMoved(
      { _tag: "person", orgId: input.orgId, personId: input.personId },
      undefined,
      made,
    );
  }
  return { value: key, ...(note === undefined ? {} : { note }) };
});

const createEntry = Effect.fn("ProcessWork.createEntry")(function* (input: WorkInput) {
  const { values } = input.effect;
  const listText = yield* required(values, "list", 80);
  if (!listText.startsWith("list:") || listText.length <= 5)
    return yield* refuse("input", "list names a shared list, as list:<id>.");
  const list = listText.slice(5);
  const title = yield* required(values, "title", TITLE_MAX);
  const ops = yield* Operations.resolve();
  const { writer, caller, originKey } = stepOf(input);
  const outcome = yield* ops.run(OPERATION_REGISTRY["record.add"].name, caller, {
    target: list,
    args: { action: "createEntry", list, fields: Object.keys(values).toSorted() },
    execute: Effect.fn("ProcessWork.createEntryWrite")(function* () {
      yield* liveIdentity(input);
      const def = yield* sharedListDef(input.orgId, list);
      const fields: Record<string, string> = {};
      let dueAt: number | undefined;
      for (const [name, value] of Object.entries(values)) {
        if (name === "list" || name === "title") continue;
        if (name === "state")
          return yield* refuse("input", "A new entry starts with its list's own status.");
        if (name === "due") {
          if (typeof value !== "string" || !DAY.test(value))
            return yield* refuse("input", "due takes a day such as 2026-11-20.");
          dueAt = yield* dueMillis(input.orgId, value, true);
          continue;
        }
        const typed = fieldValue(def, name, value);
        if (typeof typed !== "string") return yield* typed;
        fields[name] = typed;
      }
      const records = yield* KinRecords;
      const { row } = yield* records.create(input.orgId, writer, {
        originKey,
        list: def.id,
        title,
        owner: { _tag: "person", personId: input.personId },
        ...(dueAt === undefined ? {} : { dueAt, dueAllDay: true }),
        ...(Object.keys(fields).length === 0 ? {} : { fields }),
      });
      if (row.registerId !== def.id || row.sensitive !== 0)
        return yield* refuse("scope", "That step's entry isn't on the list it named.");
      return row.key;
    }),
  });
  return outcome.value;
});

const updateRecord = Effect.fn("ProcessWork.updateRecord")(function* (input: WorkInput) {
  const { values } = input.effect;
  yield* only(values, ["key", "rev", "state", "title"]);
  const key = yield* keyOf(values, "key");
  const rev = values.rev;
  if (typeof rev !== "number" || !Number.isSafeInteger(rev) || rev < 1)
    return yield* refuse("input", "rev is the entry's revision, a whole number.");
  const title = yield* optional(values, "title", TITLE_MAX);
  const state = values.state;
  if (state !== undefined && (typeof state !== "string" || !isState(state)))
    return yield* refuse("input", "state is open, doing, waiting, done or dropped.");
  if (title === undefined && state === undefined)
    return yield* refuse("input", "Nothing to change: set state or title.");
  const ops = yield* Operations.resolve();
  const { writer, caller } = stepOf(input);
  const opId = caller.opId ?? "";
  const outcome = yield* ops.run("record.edit", caller, {
    target: key,
    args: { action: "updateRecord", key, fields: Object.keys(values).toSorted() },
    execute: Effect.fn("ProcessWork.updateRecordWrite")(function* () {
      yield* liveIdentity(input);
      if (yield* alreadyDone(input.orgId, opId)) return key;
      const row: RecordRow = yield* ordinaryRecord(input, key);
      if (
        title !== undefined &&
        input.effect.computedTitle &&
        row.registerId === "work" &&
        !(row.ownerKind === "person" && row.ownerId === input.personId)
      )
        return yield* refuse(
          "scope",
          `${row.key} is a teammate’s task, so a workflow can retitle it only with plain words: they may not see the record that started it.`,
        );
      if (state !== undefined && state !== row.state) {
        const def = yield* listDef(input.orgId, row.registerId);
        if (def === undefined || !def.states.includes(state))
          return yield* refuse("input", `${row.key} has no ${state} status.`);
        // Waiting needs someone it waits on, which a process never names.
        if (state === "waiting")
          return yield* refuse("input", "A process doesn't set an entry waiting.");
      }
      const records = yield* KinRecords;
      const after = yield* records.update(
        input.orgId,
        writer,
        row.key,
        {
          ...(title === undefined ? {} : { title }),
          ...(state === undefined ? {} : { state }),
        },
        rev,
      );
      return after.key;
    }),
  });
  return outcome.value;
});

const linkRecords = Effect.fn("ProcessWork.linkRecords")(function* (input: WorkInput) {
  const { values } = input.effect;
  yield* only(values, ["key", "other"]);
  const key = yield* keyOf(values, "key");
  const other = yield* keyOf(values, "other");
  if (key === other) return yield* refuse("input", "An entry isn't linked to itself.");
  const ops = yield* Operations.resolve();
  const { writer, caller } = stepOf(input);
  const outcome = yield* ops.run("record.edit", caller, {
    target: key,
    args: { action: "linkRecords", key, other },
    execute: Effect.fn("ProcessWork.linkRecordsWrite")(function* () {
      yield* liveIdentity(input);
      const one = yield* ordinaryRecord(input, key);
      const two = yield* ordinaryRecord(input, other);
      const records = yield* KinRecords;
      // Linking twice changes nothing, so a retried step needs no record of its own.
      for (const [from, to] of [
        [one, two],
        [two, one],
      ] as const) {
        yield* records.link(input.orgId, writer, from.recordId, {
          kind: "record",
          target: to.recordId,
          relation: "relates",
          label: to.key,
        });
      }
      return one.key;
    }),
  });
  return outcome.value;
});

const isRefused = Schema.is(ProcessWorkRefused);

/**
 * A process step's work through the same guarded writers an agent's tools use: as the company's
 * Chief of staff for the process's owner, with no turn of its own, on ordinary team work only.
 * Returns the entry's key, and a note when a task's assignee has left. `requestApproval` and `sendMessage` are not work and are refused here.
 */
export const runStep = Effect.fn("ProcessWork.run")(function* (input: WorkInput) {
  if (!TOKEN.test(input.token)) return yield* refuse("input", "The step's token isn't usable.");
  if (input.owners && input.effect.action !== "createTask")
    return yield* refuse("scope", "A workflow on a private list only makes owner-level tasks.");
  const run = (() => {
    switch (input.effect.action) {
      case "createTask":
        return createTask(input);
      case "createEntry":
        return Effect.map(createEntry(input), (value) => ({ value }));
      case "updateRecord":
        return Effect.map(updateRecord(input), (value) => ({ value }));
      case "linkRecords":
        return Effect.map(linkRecords(input), (value) => ({ value }));
      case "requestApproval":
      case "sendMessage":
        return Effect.fail(refuse("scope", "That step isn't work on an entry."));
    }
  })();
  const done: { readonly value: Value; readonly note?: string } = yield* run.pipe(
    Effect.mapError((error) =>
      isRefused(error)
        ? error
        : refuse(
            "reason" in error && error.reason === "not_found" ? "not_found" : "refused",
            "message" in error && typeof error.message === "string"
              ? error.message
              : "The host refused that step.",
          ),
    ),
  );
  return done;
});
export const runWork = (input: WorkInput) => Effect.map(runStep(input), (done) => done.value);
