import {
  KinChatError,
  KinOrgId,
  KinPersonId,
  KinSpaceBody,
  KinSpaceId,
  KinSpaceScope,
  OrchestratorMcpFailure,
  kinSpaceListRows,
  kinSpaceParts,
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

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const noAsker = invalid(
  "A space is read and shaped for one person: ask in that person's own chat with you.",
);

export const SpaceReadInput = Schema.Struct({
  space: KinSpaceId.annotate({ description: "The space's id, such as prospects." }),
});
export const SpaceReadResult = Schema.Struct({
  space: Schema.String,
  /** Whose copy the asker sees: mine, members, everyone or preset (nobody changed it yet). */
  from: Schema.String,
  /** Each copy's revision, which space_shape takes as rev. */
  revs: Schema.Struct({ mine: Schema.Number, members: Schema.Number, everyone: Schema.Number }),
  definition: KinSpaceBody,
  /** Each list as the asker sees it: its groups (a board's columns) with the rows' keys. */
  lists: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      groups: Schema.Array(
        Schema.Struct({ value: Schema.NullOr(Schema.String), keys: Schema.Array(Schema.String) }),
      ),
    }),
  ),
  /** Every row the asker may read, by key, its values by field name; a person by name. */
  rows: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      values: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
      /** Confidential: keep it out of task briefs, pull requests and chats others read. */
      sensitive: Schema.optional(Schema.Literal(true)),
    }),
  ),
});

export const SpaceShapeInput = Schema.Struct({
  space: KinSpaceId,
  for: Schema.optional(KinSpaceScope).annotate({
    description:
      "Whose copy: mine (the asker's own, the default), members, or everyone (owner or co-owner only).",
  }),
  rev: Schema.Number.annotate({ description: "That copy's revision from space_read's revs." }),
  definition: Schema.optional(KinSpaceBody).annotate({
    description: "The whole new definition: space_read's, changed.",
  }),
  undo: Schema.optional(Schema.Literal(true)).annotate({
    description: "Back to that copy before its last change.",
  }),
  clear: Schema.optional(Schema.Literal(true)).annotate({
    description: "Drop that copy, so the next one down shows.",
  }),
});
export const SpaceShapeResult = Schema.Struct({ rev: Schema.Number, next: Schema.String });

const askerOf = Effect.fn("KinSpaceTools.asker")(function* (lead: Lead) {
  const asker = yield* turnAsker(lead);
  if (asker === null) return yield* noAsker;
  return KinPersonId.make(asker);
});

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceReadInput.Type) {
  yield* admitted(lead, "space_read", input);
  const orgId = KinOrgId.make(lead.orgId);
  const personId = yield* askerOf(lead);
  const view = yield* KinSpaces.view([{ _tag: "person", orgId, personId }], {
    orgId,
    space: input.space,
  });
  const now = yield* Clock.currentTimeMillis;
  const names = new Map(view.people.map((one) => [one.id, one.name]));
  const people = new Set(
    view.body.fields.filter((field) => field.kind === "person").map((field) => field.name),
  );
  return {
    space: view.space,
    from: view.from,
    revs: view.revs,
    definition: view.body,
    lists: kinSpaceParts(view.body).flatMap((part) =>
      part.type === "list"
        ? [
            {
              id: part.id,
              groups: kinSpaceListRows(view.body, part, view.rows, { me: view.me, now }).map(
                (group) => ({ value: group.value, keys: group.rows.map((row) => row.key) }),
              ),
            },
          ]
        : [],
    ),
    rows: view.rows.map((row) => ({
      key: row.key,
      ...(row.sensitive === true ? { sensitive: true as const } : {}),
      values: Object.fromEntries(
        Object.entries(row.values).map(([name, value]) => [
          name,
          value !== null && people.has(name) ? (names.get(value) ?? value) : value,
        ]),
      ),
    })),
  };
});

const runShape = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceShapeInput.Type) {
  yield* admitted(lead, "space_shape", input);
  const chosen = [input.definition !== undefined, input.undo === true, input.clear === true];
  if (chosen.filter(Boolean).length !== 1)
    return yield* invalid("Give exactly one of definition, undo or clear.");
  const orgId = KinOrgId.make(lead.orgId);
  const personId = yield* askerOf(lead);
  const person = { _tag: "person" as const, orgId, personId };
  const { rev } = yield* KinSpaces.shape(
    {
      people: [person],
      person,
      operations: {
        orgId,
        actor: { kind: "agent", agentId: lead.agentId, personId },
        via: `turn:${lead.wakeupId}`,
        wakeupId: lead.wakeupId,
      },
    },
    {
      orgId,
      space: input.space,
      scope: input.for ?? "mine",
      rev: input.rev,
      change:
        input.definition !== undefined
          ? { _tag: "set", body: input.definition }
          : input.undo === true
            ? { _tag: "undo" }
            : { _tag: "clear" },
    },
  );
  return {
    rev,
    next: "Saved; open screens show it now. Undo is space_shape with undo true and this rev.",
  };
});

export const read = leadTool("KinSpaceTools.read", runRead);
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
    "Read a space (prospects) as the person asking sees it: its definition, each list's groups with their rows' keys, and the rows. Rows change with record_create and record_update (list clients); a prospect's stage is fields.stage. Read-only.",
  parameters: SpaceReadInput,
  success: SpaceReadResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceShapeTool = Tool.make("space_shape", {
  ...shared,
  description: `Change how a space looks when asked: send space_read's definition back changed, with rev from its revs. Lists show rows (show, where, sort, group: grouped draws as a board); containers lay parts out (direction row or column); hidden hides a part; title renames it. For example, a board becomes a list by leaving out group, and {"field":"stage","op":"is","value":"New"} keeps only new ones. It changes the asker's own copy unless for says members or everyone (owner or co-owner only). Never changes who sees what. Saved at once and recorded; undo true puts it back.`,
  parameters: SpaceShapeInput,
  success: SpaceShapeResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const isKinChatError = Schema.is(KinChatError);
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
  space_shape: McpToolAccess.actsAsCaller(
    Effect.fn("KinSpaceToolkit.shape")(function* (input: typeof SpaceShapeInput.Type) {
      return yield* shape(yield* McpInvocationContext, input);
    }, kept),
  ),
};
