import {
  KinChatError,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  KinSpaceBody,
  KinSpaceId,
  KinSpaceList,
  OrchestratorMcpFailure,
  type KinSpaceShapeChange,
  type KinSpaceView,
} from "@t3tools/contracts";
import { McpSchema, Tool } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { turnAsker } from "../lead/Audience.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { admitted, type Lead, leadTool } from "../work/leadWork.ts";
import * as KinSpaces from "./KinSpaces.ts";
import {
  applyPatches,
  BLOCK_KINDS,
  outline,
  SpacePatch,
  sourcesOf,
  valueForAgent,
} from "./patch.ts";

const isKinChatError = Schema.is(KinChatError);
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const noAsker = invalid(
  "A space is read and shaped for one person: ask in that person's own chat with you.",
);

export const SpaceReadInput = Schema.Struct({
  space: KinSpaceId.annotate({ description: "The space's id, such as prospects." }),
});
export const SpaceReadResult = Schema.Struct({
  space: Schema.String,
  /** The page as text: each block, what it draws and how many rows it holds. */
  outline: Schema.String,
  /** Their definition's revision, which space_shape takes as rev. */
  rev: Schema.Number,
  definition: KinSpaceBody,
  /** What each kind of block takes. */
  blocks: Schema.Array(Schema.String),
  /** The lists this person may read, with their fields; a block on any other stays empty. */
  sources: Schema.Array(
    Schema.Struct({ list: Schema.String, rows: Schema.Number, fields: Schema.String }),
  ),
  /** The rows by list, values by field name: a person and a link by name, money with currency. */
  rows: Schema.Array(
    Schema.Struct({
      list: Schema.String,
      key: Schema.String,
      rev: Schema.Number,
      values: Schema.Record(Schema.String, Schema.Unknown),
      /** Confidential: keep it out of task briefs, pull requests and chats others read. */
      sensitive: Schema.optional(Schema.Literal(true)),
    }),
  ),
});

export const SpaceShapeInput = Schema.Struct({
  space: KinSpaceId,
  rev: Schema.Number.annotate({ description: "The rev from space_read or the last space_shape." }),
  changes: Schema.optional(Schema.Array(SpacePatch).check(Schema.isMaxLength(20))).annotate({
    description: "Small changes, applied in order.",
  }),
  undo: Schema.optional(Schema.Literal(true)).annotate({
    description: "Back to before the last change.",
  }),
  reset: Schema.optional(Schema.Literal(true)).annotate({
    description: "Back to the starter layout; undo brings theirs back.",
  }),
});
export const SpaceShapeResult = Schema.Struct({
  rev: Schema.Number,
  /** The page as it is now. */
  outline: Schema.String,
});

export const SpaceChangeInput = Schema.Struct({
  space: KinSpaceId,
  list: KinSpaceList,
  key: Schema.optional(KinRecordKey).annotate({
    description: "The row to change, from space_read; leave out to add one.",
  }),
  rev: Schema.optional(Schema.Number).annotate({ description: "That row's rev from space_read." }),
  values: Schema.optional(Schema.Record(Schema.String, Schema.NullOr(Schema.String))).annotate({
    description:
      'Values by field name, as text: a person by name, a choice by its id; "" clears one.',
  }),
  remove: Schema.optional(Schema.Literal(true)).annotate({
    description: "Remove the row (owner or co-owner); restore true brings it back.",
  }),
  restore: Schema.optional(Schema.Literal(true)),
});
export const SpaceChangeResult = Schema.Struct({
  key: Schema.String,
  rev: Schema.Number,
  next: Schema.String,
});

const askerOf = Effect.fn("KinSpaceTools.asker")(function* (lead: Lead) {
  const asker = yield* turnAsker(lead);
  if (asker === null) return yield* noAsker;
  return KinPersonId.make(asker);
});

const callerOf = (lead: Lead, personId: KinPersonId) => {
  const orgId = KinOrgId.make(lead.orgId);
  const person = { _tag: "person" as const, orgId, personId };
  return {
    people: [person],
    person,
    operations: {
      orgId,
      actor: { kind: "agent" as const, agentId: lead.agentId, personId },
      via: `turn:${lead.wakeupId}`,
      wakeupId: lead.wakeupId,
    },
  };
};

/** A person field's value by name, as space_read gives and space_change takes it. */
const personNames = (view: KinSpaceView, list: string) => {
  const names = new Map(view.people.map((one) => [one.id, one.name]));
  const fields = new Set(
    (view.lists.find((one) => one.list === list)?.fields ?? [])
      .filter((field) => field.kind === "person")
      .map((field) => field.name),
  );
  return { names, fields };
};

const viewFor = Effect.fn("KinSpaceTools.view")(function* (lead: Lead, space: string) {
  const orgId = KinOrgId.make(lead.orgId);
  const personId = yield* askerOf(lead);
  const view = yield* KinSpaces.view([{ _tag: "person", orgId, personId }], { orgId, space });
  return { view, personId, now: yield* Clock.currentTimeMillis };
});

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceReadInput.Type) {
  yield* admitted(lead, "space_read", input);
  const { view, now } = yield* viewFor(lead, input.space);
  return {
    space: view.space,
    outline: outline(view, now),
    rev: view.rev,
    definition: view.body,
    blocks: BLOCK_KINDS,
    sources: sourcesOf(view),
    rows: view.lists.flatMap((one) => {
      const { names, fields } = personNames(view, one.list);
      return one.rows.map((row) => ({
        list: one.list,
        key: row.key,
        rev: row.rev,
        ...(row.sensitive === true ? { sensitive: true as const } : {}),
        values: Object.fromEntries(
          Object.entries(row.values).map(([name, value]) => [
            name,
            valueForAgent(value, fields.has(name), names),
          ]),
        ),
      }));
    }),
  };
});

const runShape = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceShapeInput.Type) {
  yield* admitted(lead, "space_shape", input);
  const chosen = [input.changes !== undefined, input.undo === true, input.reset === true];
  if (chosen.filter(Boolean).length !== 1)
    return yield* invalid("Give one of changes, undo or reset.");
  const { view, personId } = yield* viewFor(lead, input.space);
  let change: KinSpaceShapeChange = { _tag: input.undo === true ? "undo" : "reset" };
  if (input.changes !== undefined) {
    const patched = applyPatches(view.body, input.changes);
    if ("problem" in patched)
      return yield* invalid(
        `${patched.problem} Nothing was saved. Blocks: ${BLOCK_KINDS.join(" ")}`,
      );
    change = { _tag: "set", body: patched.body };
  }
  const { rev } = yield* KinSpaces.shape(callerOf(lead, personId), {
    orgId: KinOrgId.make(lead.orgId),
    space: input.space,
    rev: input.rev,
    change,
  });
  const after = yield* viewFor(lead, input.space);
  return { rev, outline: outline(after.view, after.now) };
});

const runChange = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceChangeInput.Type) {
  yield* admitted(lead, "space_change", input);
  const orgId = KinOrgId.make(lead.orgId);
  const personId = yield* askerOf(lead);
  const view = yield* KinSpaces.view([{ _tag: "person", orgId, personId }], {
    orgId,
    space: input.space,
  });
  const { names, fields } = personNames(view, input.list);
  const byName = new Map([...names].map(([id, name]) => [name.toLowerCase(), id]));
  const values = Object.fromEntries(
    Object.entries(input.values ?? {}).map(([name, value]) => [
      name,
      value !== null && fields.has(name) ? (byName.get(value.toLowerCase()) ?? value) : value,
    ]),
  );
  const keyed = () =>
    input.key === undefined || input.rev === undefined
      ? invalid("Give the row's key and rev from space_read.")
      : { key: input.key, rev: input.rev };
  const row =
    input.key === undefined && input.remove !== true && input.restore !== true ? null : keyed();
  if (row !== null && isKinChatError(row)) return yield* row;
  const change =
    row === null
      ? {
          _tag: "add" as const,
          list: input.list,
          values,
          clientRequestId: `space-${lead.wakeupId}-${String(values.title ?? "")}`.slice(0, 120),
        }
      : input.remove === true
        ? { _tag: "remove" as const, list: input.list, ...row }
        : input.restore === true
          ? { _tag: "restore" as const, list: input.list, ...row }
          : { _tag: "edit" as const, list: input.list, ...row, values };
  const done = yield* KinSpaces.change(callerOf(lead, personId), {
    orgId,
    space: input.space,
    change,
  });
  return {
    key: done.key,
    rev: done.rev,
    next:
      change._tag === "remove"
        ? "Removed and recorded; restore true with this rev brings it back."
        : "Saved and recorded; open screens show it now.",
  };
});

export const read = leadTool("KinSpaceTools.read", runRead);
export const changeRow = leadTool("KinSpaceTools.change", runChange);
export const shape = leadTool("KinSpaceTools.shape", runShape);

// tools/list runs this before handler services are provided; the Kin MCP endpoint provides `KinIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, KinIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([KinChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    KinIdentity,
    KinLevelGate,
    KinRecords,
    SqlClient.SqlClient,
  ],
};

/** Served with the work tools (`work/mcp/tools.ts`), so a lead's session lists them beside them. */
export const spaceReadTool = Tool.make("space_read", {
  ...shared,
  description:
    "Read the asking person's own layout of a space (prospects): an outline of the page, the definition with its rev, what each kind of block takes, the lists they may read with their fields, and the rows. Read-only.",
  parameters: SpaceReadInput,
  success: SpaceReadResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceShapeTool = Tool.make("space_shape", {
  ...shared,
  description: `Change how a space looks for the person asking, when they ask: only their own layout changes, never anyone else's or who sees what. Send small changes with the rev from space_read: {"set":"pipeline","to":{"layout":"board","groupBy":"stage","total":"value"}} changes a block (null drops a field; a new type keeps its source); {"add":{...block},"at":0} puts a new block at the top of the first page; {"remove":"id"}; {"move":"id","at":0}. Use only the lists and fields space_read gives. A change that doesn't fit is refused with what would, and nothing is saved. It answers with the new outline. undo true takes back the last change; reset true goes back to the starter layout.`,
  parameters: SpaceShapeInput,
  success: SpaceShapeResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceChangeTool = Tool.make("space_change", {
  ...shared,
  description:
    "Add, change, remove or restore one row of a space when asked, as the person asking, with the same checks as their screen: a client's name, came from, who looks after it and notes; a deal's stage (by its id). Leave out key to add; give key and rev from space_read to change. Recorded; remove can be restored.",
  parameters: SpaceChangeInput,
  success: SpaceChangeResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const kept = Effect.mapError((error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't do that right now.",
      }),
);

export const spaceHandlers = {
  space_read: McpToolAccess.reads(
    Effect.fn("KinSpaceToolkit.read")(function* (input: typeof SpaceReadInput.Type) {
      return yield* read(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_change: McpToolAccess.actsAsCaller(
    Effect.fn("KinSpaceToolkit.change")(function* (input: typeof SpaceChangeInput.Type) {
      return yield* changeRow(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_shape: McpToolAccess.actsAsCaller(
    Effect.fn("KinSpaceToolkit.shape")(function* (input: typeof SpaceShapeInput.Type) {
      return yield* shape(yield* McpInvocationContext, input);
    }, kept),
  ),
};
