import { askOwner } from "../work/leadMoney.ts";
import { archiveCards, sealPlans } from "../widgets/cardPlans.ts";
import {
  KinChatError,
  KinChatId,
  KinWidgetId,
  KinSpaceCatalogue,
  KinOrgId,
  KinSpaceBody,
  KinSpaceChangeNote,
  KinSpaceCustomField,
  KinSpaceIcon,
  KinSpaceId,
  KinSpaceShapeInput,
  KinSpaceOpInput,
  KinSpaceProblem,
  formatKinMoney,
  kinBarDefaults,
  kinBarOrder,
  kinPrimarySpace,
  kinSpaceOutline,
  NonNegativeInt,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
  type KinSpaceView,
} from "@t3tools/contracts";
import { McpSchema, Tool } from "effect/ai";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { chatAsker, turnChat } from "../lead/Audience.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { ownTypedTurn } from "../lead/awaySet.ts";
import { outsideStamp } from "../lead/OutsideContent.ts";
import { shellFor } from "../shell/listSections.ts";
import { sectionOn } from "../shell/KinShell.ts";
import { SPACE_ASKER_REFUSAL } from "../lead/SharedTools.ts";
import { chooseWork } from "../lead/workControl.ts";
import { KinRecords } from "../work/KinRecords.ts";
import { admitted, type Lead, leadTool, viewOf } from "../work/leadWork.ts";
import { sensitiveShown } from "../work/sensitiveReads.ts";
import { viewerOfPeople, viewerSeesClients } from "../work/teamView.ts";
import * as KinSpaces from "./KinSpaces.ts";
import { authorize, decode, details, removedProcesses, saved } from "./programs/store.ts";
import { workflowGuide } from "./programs/source.ts";
import { escape } from "./programs/describe.ts";
import { chiefRequest } from "./chief.ts";
import { shortHash } from "../shortHash.ts";

/**
 * The Chief shapes personal and shared layouts with the same services each screen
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
const team = Schema.optional(Schema.Literal(true)).annotate({
  description: "Only when asked to change for everyone; else leave out (theirs alone).",
});
export const SpaceReadInput = Schema.Struct({
  workflow: Schema.optional(TrimmedNonEmptyString),
  team,
  space: Schema.optional(KinSpaceId),
  behind: Schema.optional(Schema.String).annotate({
    description: "Part id: show the records behind this list, figure or chart.",
  }),
  historyBefore: Schema.optional(NonNegativeInt).annotate({
    description: "A read's historyBefore: the layout changes before it.",
  }),
});
/** Hidden home parts are a person's own taps, so a model neither reads nor sends them. */
const ModelBody = KinSpaceBody.mapFields(Struct.omit(["hiddenParts"]));
const SpaceReadOne = Schema.Struct({
  workflows: Schema.optional(Schema.Unknown),
  removedWorkflows: Schema.optional(Schema.Unknown),
  workflow: Schema.optional(Schema.Unknown),
  space: Schema.String,
  /** Their definition's revision; space_shape takes it as rev. */
  rev: Schema.Number,
  from: Schema.Literals(["mine", "starter", "team"]),
  fields: Schema.optional(Schema.Array(KinSpaceCustomField)),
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
const SpaceReadList = Schema.Struct({
  spaces: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      workflows: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});
export const SpaceReadResult = Schema.Union([SpaceReadOne, SpaceReadList]);

export const SpaceShapeInput = Schema.Struct({
  bar: Schema.optional(Schema.Literals(["pin", "unpin", "first", "second", "third"])).annotate({
    description: "My bottom bar. Send only space and bar.",
  }),
  workflow: Schema.optional(Schema.Unknown),
  space: KinSpaceId,
  team,
  archive: Schema.optional(Schema.Boolean),
  create: Schema.optional(KinSpaceBody.fields.name.check(Schema.isMaxLength(60))),
  icon: Schema.optional(KinSpaceIcon),
  blank: Schema.optional(Schema.Literal(true)),
  controlsOnly: Schema.optional(Schema.Literal(true)),
  field: KinSpaceShapeInput.fields.field.annotate({
    description: "team:true. Add alone. Use addedField.name + rev. date=YYYY-MM-DD",
  }),
  rev: Schema.optional(NonNegativeInt),
  ops: Schema.optional(Schema.Array(KinSpaceOpInput)),
  undo: Schema.optional(Schema.Literal(true)),
  restore: Schema.optional(NonNegativeInt),
  why: Schema.optional(Schema.String),
});
export const SpaceShapeResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    space: Schema.optional(KinSpaceId),
    workflow: Schema.optional(Schema.Unknown),
    widgetId: Schema.optional(Schema.String),
    rev: Schema.Number,
    rebasedFrom: Schema.optional(Schema.Number),
    addedField: Schema.optional(KinSpaceCustomField),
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

const outlineOf = (view: KinSpaceView, now: number, shared = false) => {
  const { text, parts, warnings } = kinSpaceOutline(view, now, shared);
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
  const { orgId, people, personId } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const available = yield* KinSpaces.catalogueFor(people, orgId, viewer);
  if (input.space === "archived") {
    if (!(yield* chiefRequest(lead, personId))) return yield* chiefListsArchived;
    const { spaces } = yield* KinSpaces.list(people, orgId);
    return { ...available, spaces: spaces.filter((one) => one.archived) };
  }
  const all: KinSpaceCatalogue =
    viewer._tag === "ownerLevel" &&
    !viewer.keyed &&
    (yield* chiefRequest(lead, personId)) &&
    (yield* authorize({ orgId, personId, agentId: lead.agentId }).pipe(
      Effect.as(true),
      Effect.catchTags({ KinChatError: () => Effect.succeed(false) }),
    ))
      ? {
          ...available,
          workflows:
            "Use space_shape with space and workflow only. {preview:details,example?:sampleFields} tests without saving. {draft:details} saves a draft for the person who asked to review and turn on in the Space's Workflows (only they can turn it on). Use {action:pause|resume|runNow,target:name or id} for one workflow. Ask which if several match. For changes pause first, then {id,rev,draft:details} or {id,rev,restore:version}. {id,rev,discard:true} deletes a draft that was never turned on. Use space_read with workflow:name or id for details and recent runs. recordButton accepts work, projects and shared custom lists, not yet clients, deals or invoices. Only the workflow maker sees its name as a button on that list’s record pages, never on sensitive records. createTask also takes assignee: one teammate’s name from people_read, with plain-text title and notes and no saveAs; at most 20 a day go to teammates, the rest to the maker. Without it, the task goes to the maker. " +
            '\nDate start {when:"date", list, field, days}: due on shared tasks (work) or projects; due or a shared date field on team lists (list:<id>), or on a private list only owners and co-owners see, whose workflow only makes tasks (marked Only me; a named teammate sees just their plain title and notes), asks for review or messages the maker. Not Clients, Deals or Invoices. Whole days -365 to 365 (- before, 0 on, + after). No before.*. Records last edited by a coding agent are skipped. Include the date in an example to see runDay.\n' +
            (yield* workflowGuide(
              orgId,
              available.sources.map(({ list }) => list),
            )),
        }
      : available;
  return input.space === undefined
    ? all
    : { ...all, spaces: all.spaces.filter((one) => one.id === input.space) };
});

const chiefOnly = new KinChatError({
  reason: "not_allowed",
  message: "Ask the Chief of Staff in a direct chat to build a Space or edit the team layout.",
});
const chiefReadsOnly = new KinChatError({
  reason: "not_allowed",
  message:
    "The team layout and a workflow's details are read by the Chief of Staff in a direct chat. Without team or workflow, space_read reads the asker's own view.",
});
const chiefListsArchived = new KinChatError({
  reason: "not_allowed",
  message:
    "Archived Spaces are listed by the Chief of Staff in a direct chat. Without space, space_catalogue lists the Spaces the asker opens.",
});
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceReadInput.Type) {
  yield* admitted(lead, "space_read", input);
  const { orgId, people, person, personId } = yield* personOf(lead);
  const chief = yield* chiefRequest(lead, personId);
  if ((input.team || input.workflow) && !chief) return yield* chiefReadsOnly;
  if (input.space === undefined) {
    if (
      input.workflow !== undefined ||
      input.behind !== undefined ||
      input.historyBefore !== undefined
    )
      return yield* invalid("Pass a Space id (or omit all arguments to list Spaces you can open).");
    const viewer = yield* readViewerOf(lead, people);
    const spaces = yield* KinSpaces.openSpacesFor(people, orgId, viewer);
    if (!chief || !(yield* KinSpaces.seesWorkflows(viewer, person))) return { spaces };
    // Which Space holds a workflow, by name, so a pause or resume needs no read of each one.
    return {
      spaces: yield* Effect.forEach(spaces, (one) =>
        Effect.gen(function* () {
          const rows = yield* saved({ orgId, personId, space: one.id }, undefined, "owners");
          const workflows = yield* Effect.forEach(rows, (row) =>
            Effect.map(decode(row.body), (def) => escape(def.name, '"')),
          );
          return workflows.length ? { ...one, workflows } : one;
        }),
      ),
    };
  }
  const spaceId = input.space;
  if (input.team && input.behind) return yield* invalid("Read records from your personal view.");
  const viewer = yield* readViewerOf(lead, people);
  const { view, hasSensitive, archived } = yield* KinSpaces.viewWithMeta(
    people,
    { orgId, space: spaceId },
    viewer,
    true,
    chief
      ? {
          team: input.team === true,
          ...(input.historyBefore === undefined ? {} : { before: input.historyBefore }),
        }
      : undefined,
  );
  yield* marked(lead, hasSensitive);
  const now = yield* Clock.currentTimeMillis;
  const behindPart =
    input.behind === undefined
      ? undefined
      : yield* KinSpaces.partRows(people, { orgId, space: spaceId, part: input.behind }, viewer);
  if (input.behind !== undefined && behindPart === null) return yield* notData(input.behind);
  const history =
    chief || input.historyBefore === undefined
      ? { notes: view.history, next: view.historyBefore }
      : yield* KinSpaces.history(people, {
          orgId,
          space: spaceId,
          before: input.historyBefore,
        });
  const removed =
    chief && !archived && (yield* KinSpaces.seesWorkflows(viewer, person))
      ? yield* removedProcesses({ orgId, personId, space: spaceId })
      : [];
  const chosenWorkflow =
    input.workflow === undefined
      ? undefined
      : yield* chooseWork(
          input.workflow,
          (view.processes ?? []).map(({ id, name, otherMaker }) => ({ id, name, by: otherMaker })),
        );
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
    from: input.team ? ("team" as const) : view.from,
    ...(input.team && view.team?.fields ? { fields: view.team.fields } : {}),
    ...(removed.length ? { removedWorkflows: removed } : {}),
    ...(chief && view.processes
      ? {
          workflows: view.processes.map(({ id, name, rev, status, latest, otherMaker }) => ({
            id,
            name,
            rev,
            status,
            // Never an undefined value: the tool result's JSON encoding refuses one.
            ...(latest === undefined ? {} : { latest }),
            ...(otherMaker === undefined ? {} : { madeBy: otherMaker }),
          })),
        }
      : {}),
    // Another owner's workflow shows only its name, maker and status, as on their screen.
    ...(chosenWorkflow !== undefined && chosenWorkflow.by === undefined
      ? {
          workflow: yield* details(
            { orgId, personId, agentId: lead.agentId, space: spaceId },
            chosenWorkflow.id,
          ),
        }
      : {}),
    definition: Struct.omit(view.body, ["hiddenParts"]),
    ...outlineOf(view, now, input.team),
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

const changeBar = Effect.fn("KinSpaceTools.changeBar")(function* (
  lead: Lead,
  input: typeof SpaceShapeInput.Type,
  action: NonNullable<typeof SpaceShapeInput.Type.bar>,
) {
  if (Object.keys(input).some((key) => key !== "space" && key !== "bar" && key !== "why"))
    return yield* invalid("Change your bottom bar separately from the layout.");
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { orgId, personId, people } = yield* personOf(lead);
      if (
        (yield* CodingAgentCall) !== undefined ||
        (yield* ownTypedTurn(lead))?.personId !== personId ||
        (yield* outsideStamp(lead)) !== undefined
      )
        return yield* invalid("Ask me in your own chat to change your bottom bar.");
      const { spaces, bar } = yield* KinSpaces.list(people, orgId);
      const live = spaces.filter((s) => !s.archived);
      const target = live.find((s) => s.id === input.space);
      if (!target) return yield* invalid("Choose a Space you can open.");
      const viewer = yield* KinSpaces.viewerFor(people, orgId);
      const shell = yield* shellFor(orgId, viewer);
      const seesClients = yield* viewerSeesClients(orgId, viewer);
      const ids = new Set(live.map((s) => s.id));
      const clients = ids.has("clients") && !seesClients && ids.has("projects");
      const deals = seesClients && ids.has("prospects") && sectionOn(shell, "deals");
      const lists = shell.sections.filter((s) => s.id.startsWith("list:") && s.on);
      const defaults = kinBarDefaults(
        ["tasks", "money", "clients"].filter((id) => ids.has(id)),
        shell,
        clients,
        lists.flatMap((s) => (s.dock ? [`list:${s.id.slice(5)}` as const] : [])),
      );
      const tabOf = (id: string) => kinPrimarySpace(id) ?? "space:" + id;
      const offered = new Set([...live.map((s) => tabOf(s.id)), ...lists.map((s) => s.id)]);
      if (seesClients && !ids.has("prospects") && sectionOn(shell, "deals")) offered.add("deals");
      const tab = tabOf(input.space);
      if (clients && tab === "clients") return yield* invalid("Choose a Space you can open.");
      const current = kinBarOrder(bar.personal.tabs ?? bar.team.tabs ?? defaults, {
        clients,
        deals,
      }).filter((id) => offered.has(id));
      const nameOf = (id: string) =>
        live.find((one) => tabOf(one.id) === id)?.name ??
        shell.sections.find((section) => section.id === id)?.name ??
        (id === "deals" ? "Deals" : "List");
      const pinned = current.includes(tab);
      const tabs = current.filter((id) => id !== tab);
      if (action === "pin" && !pinned && tabs.length >= 3)
        return yield* invalid(
          `Your bottom bar is full. Chats stays. Which of ${tabs.map(nameOf).join(", ")} should I unpin?`,
        );
      if (action !== "pin" && action !== "unpin") {
        if (!pinned) return yield* invalid("Pin that Space before moving it.");
        tabs.splice(["first", "second", "third"].indexOf(action), 0, tab);
      } else if (action === "pin") {
        tabs.splice(pinned ? current.indexOf(tab) : tabs.length, 0, tab);
      }
      if (!Equal.equals(tabs, current))
        yield* KinSpaces.setBar(people, { orgId, scope: "personal", rev: bar.personal.rev, tabs });
      const names = tabs.map(nameOf);
      const receipt = `${target.name} is ${action === "unpin" ? "off" : "on"} your bar. After Chats: ${names.join(", ") || "no pins"}. Change it back in Spaces or on your phone in Settings → Bottom bar.`;
      return {
        ok: true as const,
        space: input.space,
        rev: target.rev,
        receipt,
        outline: receipt,
        parts: [],
        warnings: [],
      };
    }),
  );
});

const runShape = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceShapeInput.Type) {
  yield* admitted(lead, "space_shape", input);
  if (input.bar) return yield* changeBar(lead, input, input.bar);
  const { orgId, personId, person, people } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const chief = yield* chiefRequest(lead, personId);
  if (input.archive !== undefined) {
    if (!chief) return yield* chiefOnly;
    if (Object.keys(input).some((key) => key !== "archive" && key !== "space" && key !== "team"))
      return yield* invalid("Send only space and archive.");
    const { snapshot, canResume, waiting } = yield* KinSpaces.retirement(person, input.space);
    const { space, rev, name, archived, workflows } = snapshot;
    if (archived === input.archive)
      return yield* invalid(
        archived ? "This Space is already archived." : "This Space is already open.",
      );
    const empty = { ok: true as const, space, rev, parts: [], warnings: [] };
    if (!input.archive) {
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
          space,
          rev,
          archive: false,
          ...(space.startsWith("team-") ? { team: true as const } : {}),
        },
        {},
      );
      if (!result.ok) return result;
      const receipt =
        `Restored “${name}”.` +
        (canResume ? " Your workflows stay paused until you turn them on in Workflows." : "");
      return { ...empty, rev: result.rev, receipt, outline: receipt };
    }
    const chat = yield* turnChat(lead);
    if (!chat) return yield* chiefOnly;
    const sql = yield* SqlClient.SqlClient;
    const widgetId = yield* sql.withTransaction(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const posted = yield* askOwner(
          lead,
          {
            chatId: chat.chatId,
            clientMessageId: `archive:${lead.wakeupId}:${space}:${rev}`,
            question: `Archive “${name}”${space.startsWith("team-") ? " for everyone" : ""}?`,
            detail: [
              workflows.length ? "These workflows will pause:" : "No workflows will pause.",
              ...workflows.map((one) => "• " + one.name),
              ...(waiting.length
                ? ["Paused workflows with waiting runs:", ...waiting.map((one) => "• " + one.name)]
                : []),
              "Records stay. Restore from Spaces → Archived.",
            ].join("\n"),
            yes: "Archive space",
            no: "Keep space",
          },
          (id) =>
            sealPlans({
              orgId,
              chatId: KinChatId.make(chat.chatId),
              widgetId: KinWidgetId.make(id),
              now,
              plans: [{ optionId: "option-1", plan: { kind: "space_archive", ...snapshot } }],
            }),
        );
        const [latest, ...older] = yield* archiveCards(orgId, chat.chatId, space);
        if (!latest || latest.id !== posted || latest.closed)
          return yield* invalid("This archive request is closed.");
        yield* (yield* KinLevelGate).closeReplaced(
          lead,
          older.filter((card) => !card.closed).map((card) => card.id),
          latest.id,
        );
        return posted;
      }),
    );
    const receipt = `Waiting for your tap to archive “${name}”. You can restore it from Spaces → Archived.`;
    return { ...empty, widgetId, receipt, outline: receipt };
  }
  if (input.workflow !== undefined) {
    if (!chief) return yield* chiefOnly;
    if (viewer._tag !== "ownerLevel" || viewer.keyed)
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only the owner or a co-owner can set up or change workflows.",
      });
    if (Object.keys(input).some((key) => key !== "space" && key !== "workflow" && key !== "why"))
      return yield* invalid("Change the workflow separately from the layout.");
    const out = yield* KinSpaces.workflow(
      { orgId, personId, agentId: lead.agentId, space: input.space },
      lead.wakeupId,
      input.workflow,
    );
    return {
      ok: true as const,
      space: input.space,
      ...out,
      outline: out.receipt,
      parts: [],
      warnings: [],
    };
  }
  if (
    (input.create !== undefined ||
      input.team ||
      input.blank ||
      input.field ||
      input.icon !== undefined ||
      input.controlsOnly) &&
    !chief
  )
    return yield* chiefOnly;
  if (input.field && !input.team)
    return yield* invalid("Fields and steps belong to the team layout.");
  if ((input.space === "new") !== (input.create !== undefined))
    return yield* invalid('For a new Space use space:"new" and create with its name.');
  if (input.icon !== undefined && input.create === undefined && !input.blank)
    return yield* invalid("Set icon only when creating or rebuilding a Space.");
  if (input.controlsOnly && input.create === undefined && !input.blank && input.ops === undefined)
    return yield* invalid("controlsOnly applies when creating, rebuilding, or changing parts.");
  if (
    input.create !== undefined &&
    (input.rev !== undefined ||
      input.undo ||
      input.restore !== undefined ||
      input.field ||
      input.blank)
  )
    return yield* invalid("Create with a name, optional icon, controlsOnly and ops only.");
  if (
    input.blank &&
    (input.rev === undefined || input.undo || input.restore !== undefined || input.field)
  )
    return yield* invalid(
      "Rebuild with the current rev and optional icon, controlsOnly and ops only.",
    );
  const space =
    input.create === undefined
      ? input.space
      : (input.team ? "team-" : "mine-") +
        shortHash([orgId, personId, lead.wakeupId, input.create].join("\0"), 20);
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
      space,
      ...(input.team ? { team: true as const } : {}),
      ...(input.field ? { field: input.field } : {}),
      ...(input.create !== undefined
        ? { rev: 0 }
        : input.rev === undefined
          ? {}
          : { rev: input.rev }),
      ...(input.ops || input.create || input.blank ? { ops: input.ops ?? [] } : {}),
      ...(input.undo === undefined ? {} : { undo: input.undo }),
      ...(input.restore === undefined ? {} : { restore: input.restore }),
      ...(why === undefined || why === "" ? {} : { why }),
    },
    chief
      ? {
          ...(input.create === undefined ? {} : { create: input.create }),
          ...(input.blank ? { blank: true } : {}),
          ...(input.icon === undefined ? {} : { icon: input.icon }),
          ...(input.controlsOnly ? { controlsOnly: true } : {}),
        }
      : undefined,
  );
  if (!result.ok) return result;
  const { view, hasSensitive } = yield* KinSpaces.viewWithMeta(
    people,
    { orgId, space },
    viewer,
    true,
    chief ? { team: input.team === true } : undefined,
  );
  yield* marked(lead, hasSensitive);
  const receipt =
    input.create !== undefined ||
    space.startsWith("mine-") ||
    result.receipt.startsWith("No change")
      ? result.receipt
      : input.team
        ? `Changed everyone's view${input.field ? "" : " (to make this personal instead: undo with team:true, then apply without team)"}. ${result.receipt}${/[.!?]$/.test(result.receipt) ? "" : "."}`
        : `${result.receipt}${/[.!?]$/.test(result.receipt) ? "" : "."} Changed your view only, not everyone's.`;
  return {
    ...result,
    receipt,
    space,
    ...outlineOf(view, yield* Clock.currentTimeMillis, input.team),
  };
});

export const catalogue = leadTool("KinSpaceTools.catalogue", runCatalogue);
const readImpl = leadTool("KinSpaceTools.read", runRead);
export const read: {
  (
    context: Parameters<typeof readImpl>[0],
    input: typeof SpaceReadInput.Type & { readonly space: KinSpaceId },
  ): Effect.Effect<
    typeof SpaceReadOne.Type,
    Effect.Error<ReturnType<typeof readImpl>>,
    Effect.Services<ReturnType<typeof readImpl>>
  >;
  (
    context: Parameters<typeof readImpl>[0],
    input: Omit<typeof SpaceReadInput.Type, "space"> & { readonly space?: undefined },
  ): Effect.Effect<
    typeof SpaceReadList.Type,
    Effect.Error<ReturnType<typeof readImpl>>,
    Effect.Services<ReturnType<typeof readImpl>>
  >;
  (
    context: Parameters<typeof readImpl>[0],
    input: typeof SpaceReadInput.Type,
  ): ReturnType<typeof readImpl>;
} = readImpl as never;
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
    'Find columns, sort, board, fields. Check Spaces and lists first. Returns Space ids, blocks, built-in and team lists, field names, labels, types and workflows. No private lists. For restore use space:"archived". Call space_shape with only space and archive (true asks by card, false restores). Read-only.',
  parameters: SpaceCatalogueInput,
  success: KinSpaceCatalogue,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceReadTool = Tool.make("space_read", {
  ...shared,
  description:
    "Read a Space layout (prospects, pipeline) and rev. Omit space to list Spaces you can open (id and name). Pass the exact id, never its displayed name. The pipeline lives in prospects. Personal unless asked for team (team:true). Returns the definition, page outline, counts, sample titles, warnings and history. behind: part id for records behind a number. workflow: name or id for details and runs. Read-only.",
  parameters: SpaceReadInput,
  success: SpaceReadResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceShapeTool = Tool.make("space_shape", {
  ...shared,
  description: `Edit built-in/team columns, sort, board, fields (list columns/sort live on a Space part, not List settings). Pause a workflow (workflow:{action,target}). Pin, unpin or reorder your bottom bar. Create, hide or undo in Chief DM only. Remove Space: archive with space only, never strip parts. Use space_read id and rev, not name. Personal unless team asked (team:true on both; owners create, editors edit). Ops: [{"op":"move","part":"p","into":"home","after":"start"},{"op":"set","part":"p","props":{"source":{"list":"deals","sort":{"field":"due","dir":"asc"}},"layout":"rows","groupBy":null}}]. hidden:true hides, null shows. undo:true or restore:N. On ok:false nothing changed; apply fix. Create: space:"new", create:"Name", ops:[{"op":"add","into":"home","part":{"type":"slot","id":"add-task","slot":"newTask"}}]. Lowercase ids. blank:true rebuild only on request (icon optional). Work/figures first; one main add, ≤3 actions, readable titles. controlsOnly:true for button-only asks. space_catalogue has fields, slots, workflow guide (draft; the person who asked turns it on in Space Workflows). Reuse lists/Spaces. New tracker: list_define, await approval (shows in Lists). Never edits records or access (Settings → Team). Say new Space is in All spaces.`,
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
