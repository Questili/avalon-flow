import {
  KinChatError,
  KinSpaceCatalogue,
  KinOrgId,
  KinSpaceBody,
  KinSpaceChangeNote,
  KinSpaceId,
  KinSpaceOpInput,
  KinSpaceProblem,
  formatKinMoney,
  kinSpaceOutline,
  NonNegativeInt,
  OrchestratorMcpFailure,
  type KinSpaceView,
} from "@t3tools/contracts";
import { McpSchema, Tool } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { chatAsker } from "../lead/Audience.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import { SPACE_ASKER_REFUSAL } from "../lead/SharedTools.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { admitted, type Lead, leadTool, viewOf } from "../work/leadWork.ts";
import { sensitiveShown } from "../work/sensitiveReads.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import * as KinSpaces from "./KinSpaces.ts";

/**
 * A person's own agent shapes their spaces with three tools over the same functions their screen
 * calls: what they can build with, what their page shows as text, and small changes by id.
 */

const isKinChatError = Schema.is(KinChatError);
const noAsker = new KinChatError({
  reason: "invalid_state",
  message: SPACE_ASKER_REFUSAL,
});
const notData = (part: string) =>
  new KinChatError({
    reason: "invalid_state",
    message: `${part} isn't a part with records behind it; give a list, figure or chart's id from the outline.`,
  });

const OutlinePart = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  page: Schema.String,
  layout: Schema.optional(Schema.String),
  count: Schema.optional(Schema.Number),
  groups: Schema.optional(
    Schema.Array(Schema.Struct({ value: Schema.String, count: Schema.Number })),
  ),
  shows: Schema.optional(Schema.Array(Schema.String)),
  value: Schema.optional(Schema.String),
  hidden: Schema.optional(Schema.Literal(true)),
  warnings: Schema.Array(Schema.String),
});
const Outline = {
  /** What the person's page shows, part by part, as text. */
  outline: Schema.String,
  parts: Schema.Array(OutlinePart),
  warnings: Schema.Array(Schema.String),
};

export const SpaceCatalogueInput = Schema.Struct({
  space: Schema.optional(KinSpaceId).annotate({
    description: "Only this space in spaces; the rest of the catalogue is the same for each.",
  }),
});
export const SpaceReadInput = Schema.Struct({
  space: KinSpaceId.annotate({ description: "The space's id, such as prospects." }),
  behind: Schema.optional(Schema.String).annotate({
    description: "A list, figure or chart part's id: also list the records behind its number.",
  }),
  historyBefore: Schema.optional(NonNegativeInt).annotate({
    description: "A read's historyBefore: the layout changes before it.",
  }),
});
/** Hidden home parts are a person's own taps, so a model neither reads nor sends them. */
const ModelBody = KinSpaceBody.mapFields(Struct.omit(["hiddenParts"]));
export const SpaceReadResult = Schema.Struct({
  space: Schema.String,
  /** Their definition's revision; space_shape takes it as rev. */
  rev: Schema.Number,
  from: Schema.Literals(["mine", "starter"]),
  definition: ModelBody,
  ...Outline,
  history: Schema.Array(KinSpaceChangeNote),
  /** Set when they made older changes: send it back as historyBefore to read them. */
  historyBefore: Schema.optional(Schema.Number),
  behind: Schema.optional(
    Schema.Array(
      Schema.Struct({
        key: Schema.String,
        title: Schema.String,
        amount: Schema.optional(Schema.String),
        /** Confidential: keep it out of task briefs, pull requests and chats others read. */
        sensitive: Schema.optional(Schema.Literal(true)),
      }),
    ),
  ),
});

export const SpaceShapeInput = Schema.Struct({
  space: KinSpaceId,
  rev: Schema.optional(NonNegativeInt).annotate({
    description: "The rev from space_read or the last space_shape.",
  }),
  ops: Schema.optional(Schema.Array(KinSpaceOpInput)).annotate({
    description: "Small changes by id, applied in order, all or none.",
  }),
  undo: Schema.optional(Schema.Literal(true)).annotate({
    description: "Take back the last change.",
  }),
  restore: Schema.optional(NonNegativeInt).annotate({
    description: "Go back to that rev from the history; 0 is the starter layout.",
  }),
  why: Schema.optional(Schema.String).annotate({
    description: 'A few words the person sees in their receipt, such as "Pipeline as a table".',
  }),
});
export const SpaceShapeResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    rev: Schema.Number,
    rebasedFrom: Schema.optional(Schema.Number),
    /** What the person's screen says, with an Undo beside it. */
    receipt: Schema.String,
    ...Outline,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    rev: Schema.Number,
    /** Nothing was saved. Each says where, what would fit, and a fix to send back as it is. */
    errors: Schema.Array(KinSpaceProblem),
  }),
]);

/** The one person who explicitly asked in chat (by message or card tap) in this turn. */
const personOf = Effect.fn("KinSpaceTools.person")(function* (lead: Lead) {
  const asker = yield* chatAsker(lead);
  if (asker === null) return yield* noAsker;
  const orgId = KinOrgId.make(lead.orgId);
  const person = { _tag: "person" as const, orgId, personId: asker };
  return { orgId, personId: asker, person, people: [person] };
});

/**
 * Whose sight record data in this turn is read through: in an owner-only turn, the asker's own;
 * in any turn others read, the shared view (`viewOf`) so record tools and space tools agree.
 */
const readViewerOf = Effect.fn("KinSpaceTools.readViewer")(function* (
  lead: Lead,
  people: ReadonlyArray<PersonIdentity>,
) {
  const team = yield* viewOf(lead);
  return team === undefined
    ? yield* KinSpaces.viewerFor(people, lead.orgId)
    : viewerOfPeople(team.people);
});

/** A view that counted a confidential row marks the turn, as reading that row would. */
const marked = (lead: Lead, hasSensitive: boolean) =>
  hasSensitive ? sensitiveShown({ orgId: lead.orgId, wakeupId: lead.wakeupId }) : Effect.void;

const outlineOf = (view: KinSpaceView, now: number) => {
  const { text, parts, warnings } = kinSpaceOutline(view, now);
  return { outline: text, parts, warnings };
};

const amountText = (value: unknown) =>
  typeof value === "number"
    ? String(value)
    : typeof value === "object" && value !== null && "minor" in value && "currency" in value
      ? formatKinMoney(Number(value.minor), String(value.currency))
      : undefined;

const runCatalogue = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof SpaceCatalogueInput.Type,
) {
  yield* admitted(lead, "space_catalogue", input);
  const { orgId, people } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const all = yield* KinSpaces.catalogueFor(people, orgId, viewer);
  return input.space === undefined
    ? all
    : { ...all, spaces: all.spaces.filter((one) => one.id === input.space) };
});

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceReadInput.Type) {
  yield* admitted(lead, "space_read", input);
  const { orgId, people } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const { view, hasSensitive } = yield* KinSpaces.viewWithMeta(
    people,
    { orgId, space: input.space },
    viewer,
    true,
  );
  yield* marked(lead, hasSensitive);
  const now = yield* Clock.currentTimeMillis;
  const behindPart =
    input.behind === undefined
      ? undefined
      : yield* KinSpaces.partRows(
          people,
          { orgId, space: input.space, part: input.behind },
          viewer,
        );
  if (input.behind !== undefined && behindPart === null) return yield* notData(input.behind);
  const history =
    input.historyBefore === undefined
      ? { notes: view.history, next: view.historyBefore }
      : yield* KinSpaces.history(people, {
          orgId,
          space: input.space,
          before: input.historyBefore,
        });
  const part = behindPart?.block;
  const summed =
    part !== undefined && "agg" in part && part.agg.op === "sum"
      ? part.agg.field
      : part?.type === "list"
        ? part.total
        : undefined;
  return {
    space: view.space,
    rev: view.rev,
    from: view.from,
    definition: Struct.omit(view.body, ["hiddenParts"]),
    ...outlineOf(view, now),
    history: history.notes,
    ...(history.next === undefined ? {} : { historyBefore: history.next }),
    ...(behindPart === undefined || behindPart === null
      ? {}
      : {
          behind: behindPart.rows.map((row) => {
            const amount = summed === undefined ? undefined : amountText(row.values[summed]);
            const title = row.values.title;
            return {
              key: row.key,
              title: typeof title === "string" ? title : row.key,
              ...(amount === undefined ? {} : { amount }),
              ...(row.sensitive === true ? { sensitive: true as const } : {}),
            };
          }),
        }),
  };
});

const runShape = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceShapeInput.Type) {
  yield* admitted(lead, "space_shape", input);
  const { orgId, personId, person, people } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const why = input.why?.trim();
  const result = yield* KinSpaces.shape(
    {
      people,
      person,
      audience: viewer,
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
      ...(input.rev === undefined ? {} : { rev: input.rev }),
      ...(input.ops === undefined ? {} : { ops: input.ops }),
      ...(input.undo === undefined ? {} : { undo: input.undo }),
      ...(input.restore === undefined ? {} : { restore: input.restore }),
      ...(why === undefined || why === "" ? {} : { why }),
    },
  );
  if (!result.ok) return result;
  const { view, hasSensitive } = yield* KinSpaces.viewWithMeta(
    people,
    { orgId, space: input.space },
    viewer,
    true,
  );
  yield* marked(lead, hasSensitive);
  return { ...result, ...outlineOf(view, yield* Clock.currentTimeMillis) };
});

export const catalogue = leadTool("KinSpaceTools.catalogue", runCatalogue);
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
export const spaceCatalogueTool = Tool.make("space_catalogue", {
  ...shared,
  description:
    "What the person asking can build their own spaces (pages such as prospects) from: each block kind and what it takes, the lists they may read with each field's name, label and type, and what a block may run for them. A list or field that isn't here doesn't exist for them. Read-only.",
  parameters: SpaceCatalogueInput,
  success: KinSpaceCatalogue,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceReadTool = Tool.make("space_read", {
  ...shared,
  description:
    "Read the asking person's own layout of a space (prospects): an outline of exactly what their page shows (each part by id, counts, up to three titles per list or column, figure values, warnings, how it looks on a phone), the same as parts, the definition with its rev, and their latest layout changes. behind: a part's id also lists the records behind its number. Read-only; records change with the record tools.",
  parameters: SpaceReadInput,
  success: SpaceReadResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceShapeTool = Tool.make("space_shape", {
  ...shared,
  description: `Change how a space looks for the person asking, when they ask. Only their own layout changes: never a record, and never who sees what (that is Settings → Team). Send small ops by part id with the rev from space_read: {"op":"set","part":"pipeline","props":{"layout":"table","groupBy":null}} (named props are replaced, null clears one, the source stays unless named); {"op":"add","into":"home","after":"start","part":{"id":"mine","type":"list",...}}; {"op":"move","part":"id","into":"home","after":"other-id"}; {"op":"remove","part":"id"}; also page.add, page.set, page.move, page.remove, record.set, name and dock. space_catalogue says what each part takes. All apply or none: on ok false each error gives a code, the allowed values and often a fix to send back as it is. undo true takes back the last change; restore N goes back to rev N (0 is the starter layout). why is a few words the person sees in their receipt. It answers with the new outline.`,
  parameters: SpaceShapeInput,
  success: SpaceShapeResult,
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
  space_catalogue: McpToolAccess.reads(
    Effect.fn("KinSpaceToolkit.catalogue")(function* (input: typeof SpaceCatalogueInput.Type) {
      return yield* catalogue(yield* McpInvocationContext, input);
    }, kept),
  ),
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
