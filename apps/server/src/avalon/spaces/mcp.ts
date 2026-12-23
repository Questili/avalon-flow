import { askOwner } from "../work/leadMoney.ts";
import { archiveCards, sealPlans } from "../widgets/cardPlans.ts";
import {
  AvalonChatError,
  AvalonChatId,
  AvalonWidgetId,
  AvalonSpaceCatalogue,
  AvalonOrgId,
  AvalonSpaceBody,
  AvalonSpaceChangeNote,
  AvalonSpaceCustomField,
  AvalonSpaceIcon,
  AvalonSpaceId,
  AvalonSpaceShapeInput,
  AvalonSpaceRegisterSettings,
  AvalonSpaceOpInput,
  AVALON_SPACE_OP_NAMES,
  AvalonSpaceProblem,
  formatAvalonMoney,
  avalonBarDefaults,
  avalonBarIsFixedTab,
  avalonBarOrder,
  avalonPrimarySpace,
  avalonSpaceOutline,
  NonNegativeInt,
  OrchestratorMcpFailure,
  type AvalonSpaceView,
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
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { chatAsker, turnChat } from "../lead/Audience.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { ownTypedTurn } from "../lead/awaySet.ts";
import { outsideStamp } from "../lead/OutsideContent.ts";
import { shellFor } from "../shell/listSections.ts";
import { sectionOn } from "../shell/AvalonShell.ts";
import { SPACE_ASKER_REFUSAL } from "../lead/SharedTools.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { admitted, type Lead, leadTool, viewOf } from "../work/leadWork.ts";
import { sensitiveShown } from "../work/sensitiveReads.ts";
import { viewerOfPeople, viewerSeesClients } from "../work/teamView.ts";
import { registerFeatures } from "../work/registers.ts";
import { isSpaceRegister, resolveCustomRegister } from "./customRegisterSource.ts";
import * as AvalonSpaces from "./AvalonSpaces.ts";
import { chiefRequest } from "./chief.ts";
import { shortHash } from "../shortHash.ts";

/**
 * The Chief shapes personal and shared layouts with the same services each screen
 * calls: what they can build with, what their page shows as text, and small changes by id.
 */

const isAvalonChatError = Schema.is(AvalonChatError);
const noAsker = new AvalonChatError({
  reason: "invalid_state",
  message: SPACE_ASKER_REFUSAL,
});
const notData = (part: string) =>
  new AvalonChatError({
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
  space: Schema.optional(AvalonSpaceId).annotate({
    description: "Only this space in spaces; the rest of the catalogue is the same for each.",
  }),
});
const team = Schema.optional(Schema.Literal(true)).annotate({
  description: "Only when asked to change for everyone; else leave out (theirs alone).",
});
export const SpaceReadInput = Schema.Struct({
  team,
  space: Schema.optional(AvalonSpaceId),
  behind: Schema.optional(Schema.String).annotate({
    description: "Part id: show the records behind this list, figure or chart.",
  }),
  historyBefore: Schema.optional(NonNegativeInt).annotate({
    description: "A read's historyBefore: the layout changes before it.",
  }),
});
/** Hidden home parts are a person's own taps, so a model neither reads nor sends them. */
const ModelBody = AvalonSpaceBody.mapFields(Struct.omit(["hiddenParts"]));
const SpaceReadOne = Schema.Struct({
  space: Schema.String,
  /** Their definition's revision; space_shape takes it as rev. */
  rev: Schema.Number,
  from: Schema.Literals(["mine", "starter", "team"]),
  fields: Schema.optional(Schema.Array(AvalonSpaceCustomField)),
  registers: Schema.optional(Schema.Array(AvalonSpaceRegisterSettings)),
  definition: ModelBody,
  ...Outline,
  history: Schema.Array(AvalonSpaceChangeNote),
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
    }),
  ),
});
export const SpaceReadResult = Schema.Union([SpaceReadOne, SpaceReadList]);

export const SpaceShapeInput = Schema.Struct({
  computed: AvalonSpaceShapeInput.fields.computed,
  register: AvalonSpaceShapeInput.fields.register.annotate({
    description:
      "Owner only, team:true. Send alone with layout rev; list and register.rev from space_read registers.",
  }),
  bar: Schema.optional(Schema.Literals(["pin", "unpin", "first", "second", "third"])).annotate({
    description: "My bottom bar. Send only space and bar.",
  }),
  space: AvalonSpaceId,
  team,
  archive: Schema.optional(Schema.Boolean),
  create: Schema.optional(AvalonSpaceBody.fields.name.check(Schema.isMaxLength(60))),
  icon: Schema.optional(AvalonSpaceIcon),
  blank: Schema.optional(Schema.Literal(true)),
  controlsOnly: Schema.optional(Schema.Literal(true)),
  field: AvalonSpaceShapeInput.fields.field.annotate({
    description: "team:true. Add alone. Use addedField.name + rev. date=YYYY-MM-DD",
  }),
  rev: Schema.optional(NonNegativeInt),
  // applyOps checks each op against AvalonSpaceOp and returns actionable errors for unknown ones.
  ops: Schema.optional(
    Schema.Array(
      AvalonSpaceOpInput.members[1].annotate({
        description:
          "op: " +
          AVALON_SPACE_OP_NAMES.join(", ") +
          ". Page edits use page, part edits use part; set uses props.",
      }),
    ),
  ),
  undo: Schema.optional(Schema.Literal(true)),
  restore: Schema.optional(NonNegativeInt),
  why: Schema.optional(Schema.String),
});
export const SpaceShapeResult = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    space: Schema.optional(AvalonSpaceId),
    widgetId: Schema.optional(Schema.String),
    rev: Schema.Number,
    rebasedFrom: Schema.optional(Schema.Number),
    addedField: Schema.optional(AvalonSpaceCustomField),
    /** What the person's screen says, with an Undo beside it. */
    receipt: Schema.String,
    ...Outline,
  }),
  Schema.Struct({
    ok: Schema.Literal(false),
    rev: Schema.Number,
    /** Nothing was saved. Each says where, what would fit, and a fix to send back as it is. */
    errors: Schema.Array(AvalonSpaceProblem),
  }),
]);

/** The one person who explicitly asked in chat (by message or card tap) in this turn. */
const personOf = Effect.fn("AvalonSpaceTools.person")(function* (lead: Lead) {
  const asker = yield* chatAsker(lead);
  if (asker === null) return yield* noAsker;
  const orgId = AvalonOrgId.make(lead.orgId);
  const person = { _tag: "person" as const, orgId, personId: asker };
  return { orgId, personId: asker, person, people: [person] };
});

/**
 * Whose sight record data in this turn is read through: in an owner-only turn, the asker's own;
 * in any turn others read, the shared view (`viewOf`) so record tools and space tools agree.
 */
const readViewerOf = Effect.fn("AvalonSpaceTools.readViewer")(function* (
  lead: Lead,
  people: ReadonlyArray<PersonIdentity>,
) {
  const team = yield* viewOf(lead);
  return team === undefined
    ? yield* AvalonSpaces.viewerFor(people, lead.orgId)
    : viewerOfPeople(team.people);
});

/** A view that counted a confidential row marks the turn, as reading that row would. */
const marked = (lead: Lead, hasSensitive: boolean) =>
  hasSensitive ? sensitiveShown({ orgId: lead.orgId, wakeupId: lead.wakeupId }) : Effect.void;

const outlineOf = (view: AvalonSpaceView, now: number, shared = false) => {
  const { text, parts, warnings } = avalonSpaceOutline(view, now, shared);
  return { outline: text, parts, warnings };
};

const amountText = (value: unknown) =>
  typeof value === "number"
    ? String(value)
    : typeof value === "object" && value !== null && "minor" in value && "currency" in value
      ? formatAvalonMoney(Number(value.minor), String(value.currency))
      : undefined;

const runCatalogue = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof SpaceCatalogueInput.Type,
) {
  yield* admitted(lead, "space_catalogue", input);
  const { orgId, people, personId } = yield* personOf(lead);
  const viewer = yield* readViewerOf(lead, people);
  const available = yield* AvalonSpaces.catalogueFor(people, orgId, viewer);
  if (input.space === "archived") {
    if (!(yield* chiefRequest(lead, personId))) return yield* chiefListsArchived;
    const { spaces } = yield* AvalonSpaces.list(people, orgId);
    return { ...available, spaces: spaces.filter((one) => one.archived) };
  }
  const all: AvalonSpaceCatalogue = available;
  return input.space === undefined
    ? all
    : { ...all, spaces: all.spaces.filter((one) => one.id === input.space) };
});

const chiefOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Ask the Chief of Staff in a direct chat to build a Space or edit the team layout.",
});
const chiefReadsOnly = new AvalonChatError({
  reason: "not_allowed",
  message:
    "The team layout is read by the Chief of Staff in a direct chat. Without team, space_read reads the asker's own view.",
});
const chiefListsArchived = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Archived Spaces are listed by the Chief of Staff in a direct chat. Without space, space_catalogue lists the Spaces the asker opens.",
});
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof SpaceReadInput.Type) {
  yield* admitted(lead, "space_read", input);
  const { orgId, people, personId } = yield* personOf(lead);
  const chief = yield* chiefRequest(lead, personId);
  if (input.team && !chief) return yield* chiefReadsOnly;
  if (input.space === undefined) {
    if (input.behind !== undefined || input.historyBefore !== undefined)
      return yield* invalid("Pass a Space id (or omit all arguments to list Spaces you can open).");
    const viewer = yield* readViewerOf(lead, people);
    return { spaces: yield* AvalonSpaces.openSpacesFor(people, orgId, viewer) };
  }
  const spaceId = input.space;
  if (input.team && input.behind) return yield* invalid("Read records from your personal view.");
  const viewer = yield* readViewerOf(lead, people);
  const { view, hasSensitive } = yield* AvalonSpaces.viewWithMeta(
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
      : yield* AvalonSpaces.partRows(people, { orgId, space: spaceId, part: input.behind }, viewer);
  if (input.behind !== undefined && behindPart === null) return yield* notData(input.behind);
  const history =
    chief || input.historyBefore === undefined
      ? { notes: view.history, next: view.historyBefore }
      : yield* AvalonSpaces.history(people, {
          orgId,
          space: spaceId,
          before: input.historyBefore,
        });
  const registers: AvalonSpaceRegisterSettings[] = [];
  if (input.team && viewer._tag === "ownerLevel") {
    for (const { list } of view.lists) {
      if (!isSpaceRegister(list)) continue;
      const def = yield* resolveCustomRegister(orgId, viewer, list);
      if (def) registers.push({ list, rev: def.rev, ...registerFeatures(def) });
    }
  }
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
    ...(registers.length && { registers }),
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

const changeBar = Effect.fn("AvalonSpaceTools.changeBar")(function* (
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
      const { spaces, bar } = yield* AvalonSpaces.list(people, orgId);
      const live = spaces.filter((s) => !s.archived);
      const target = live.find((s) => s.id === input.space);
      if (!target) return yield* invalid("Choose a Space you can open.");
      const viewer = yield* AvalonSpaces.viewerFor(people, orgId);
      const shell = yield* shellFor(orgId, viewer);
      const seesClients = yield* viewerSeesClients(orgId, viewer);
      const ids = new Set(live.map((s) => s.id));
      const clients = ids.has("clients") && !seesClients && ids.has("projects");
      const deals = seesClients && ids.has("prospects") && sectionOn(shell, "deals");
      const lists = shell.sections.filter((s) => s.id.startsWith("list:") && s.on);
      const defaults = avalonBarDefaults(
        ["tasks", "money", "clients"].filter((id) => ids.has(id)),
        shell,
        clients,
        lists.flatMap((s) => (s.dock ? [`list:${s.id.slice(5)}` as const] : [])),
      );
      const tabOf = (id: string) => avalonPrimarySpace(id) ?? "space:" + id;
      const offered = new Set([...live.map((s) => tabOf(s.id)), ...lists.map((s) => s.id)]);
      if (seesClients && !ids.has("prospects") && sectionOn(shell, "deals")) offered.add("deals");
      const tab = tabOf(input.space);
      if (clients && tab === "clients") return yield* invalid("Choose a Space you can open.");
      const rawCurrent = avalonBarOrder(bar.personal.tabs ?? bar.team.tabs ?? defaults, {
        clients,
        deals,
      });
      const hasFixed = rawCurrent.some(avalonBarIsFixedTab);
      const current = rawCurrent.filter((id) => avalonBarIsFixedTab(id) || offered.has(id));
      const currentSpaces = current.filter((id) => !avalonBarIsFixedTab(id));
      const nameOf = (id: string) =>
        id === "chats"
          ? "Chats"
          : id === "files"
            ? "Files"
            : (live.find((one) => tabOf(one.id) === id)?.name ??
              shell.sections.find((section) => section.id === id)?.name ??
              (id === "deals" ? "Deals" : "List"));
      const pinned = currentSpaces.includes(tab);
      let tabs: string[];
      if (action === "unpin") {
        tabs = current.filter((id) => id !== tab);
      } else if (action === "pin") {
        if (!pinned && currentSpaces.length >= 3)
          return yield* invalid(
            `Your bottom bar is full. Chats stays. Which of ${currentSpaces.map(nameOf).join(", ")} should I unpin?`,
          );
        tabs = pinned
          ? current
          : current.at(-1) === "files"
            ? [...current.slice(0, -1), tab, "files"]
            : [...current, tab];
      } else {
        if (!pinned) return yield* invalid("Pin that Space before moving it.");
        const nextSpaces = currentSpaces.filter((id) => id !== tab);
        nextSpaces.splice(["first", "second", "third"].indexOf(action), 0, tab);
        let spaceIndex = 0;
        tabs = current.map((id) => (avalonBarIsFixedTab(id) ? id : nextSpaces[spaceIndex++]!));
      }
      if (!Equal.equals(tabs, current))
        yield* AvalonSpaces.setBar(people, {
          orgId,
          scope: "personal",
          rev: bar.personal.rev,
          tabs,
        });
      const spaceNames = tabs.filter((id) => !avalonBarIsFixedTab(id)).map(nameOf);
      const receipt = hasFixed
        ? `${target.name} is ${action === "unpin" ? "off" : "on"} your bar. Order: ${tabs.map(nameOf).join(", ")}. Change it back in Spaces or on your phone in Settings → Bottom bar.`
        : `${target.name} is ${action === "unpin" ? "off" : "on"} your bar. After Chats: ${spaceNames.join(", ") || "no pins"}. Change it back in Spaces or on your phone in Settings → Bottom bar.`;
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
    const { snapshot, card } = yield* AvalonSpaces.retirement(person, input.space);
    const { space, rev, name, archived } = snapshot;
    if (archived === input.archive)
      return yield* invalid(
        archived ? "This Space is already archived." : "This Space is already open.",
      );
    const empty = { ok: true as const, space, rev, parts: [], warnings: [] };
    if (!input.archive) {
      const result = yield* AvalonSpaces.shape(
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
      const receipt = `Restored “${name}”.`;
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
            ...card,
          },
          (id) =>
            sealPlans({
              orgId,
              chatId: AvalonChatId.make(chat.chatId),
              widgetId: AvalonWidgetId.make(id),
              now,
              plans: [{ optionId: "option-1", plan: { kind: "space_archive", ...snapshot } }],
            }),
        );
        const [latest, ...older] = yield* archiveCards(orgId, chat.chatId, space);
        if (!latest || latest.id !== posted || latest.closed)
          return yield* invalid("This archive request is closed.");
        yield* (yield* AvalonLevelGate).closeReplaced(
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
  const result = yield* AvalonSpaces.shape(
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
      ...(input.register ? { register: input.register } : {}),
      ...(input.computed ? { computed: input.computed } : {}),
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
  const { view, hasSensitive } = yield* AvalonSpaces.viewWithMeta(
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

export const catalogue = leadTool("AvalonSpaceTools.catalogue", runCatalogue);
const readImpl = leadTool("AvalonSpaceTools.read", runRead);
export const read: {
  (
    context: Parameters<typeof readImpl>[0],
    input: typeof SpaceReadInput.Type & { readonly space: AvalonSpaceId },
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
export const shape = leadTool("AvalonSpaceTools.shape", runShape);

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonLevelGate,
    AvalonRecords,
    SqlClient.SqlClient,
  ],
};

/** Served with the work tools (`work/mcp/tools.ts`), so a lead's session lists them beside them. */
export const spaceCatalogueTool = Tool.make("space_catalogue", {
  ...shared,
  description:
    'Find columns, sort, board, fields. Check Spaces and lists first. Returns Space ids, blocks, built-in and team lists, field names, labels and types. No private lists. For restore use space:"archived". Call space_shape with only space and archive (true asks by card, false restores). Read-only.',
  parameters: SpaceCatalogueInput,
  success: AvalonSpaceCatalogue,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceReadTool = Tool.make("space_read", {
  ...shared,
  description:
    "Read a Space layout (prospects, pipeline) and rev. Omit space to list Spaces you can open (id and name). Pass the exact id, never its displayed name. The pipeline lives in prospects. Personal unless asked for team (team:true). Returns the definition, page outline, counts, sample titles, warnings and history. behind: part id for records behind a number. Read-only.",
  parameters: SpaceReadInput,
  success: SpaceReadResult,
}).annotate(McpSchema.EnabledWhen, enabled);

export const spaceShapeTool = Tool.make("space_shape", {
  ...shared,
  description: `Edit built-in/team columns, sort, board, fields (list columns/sort live on a Space part, not List settings). Pin, unpin or reorder your bottom bar. Create, hide or undo in Chief DM only. Remove Space: archive with space only, never strip parts. Use space_read id and rev, not name. Personal unless team asked (team:true on both; owners create, editors edit). Ops: [{"op":"move","part":"p","into":"home","after":"start"},{"op":"set","part":"p","props":{"source":{"list":"deals","sort":{"field":"due","dir":"asc"}},"layout":"rows","groupBy":null}}]. hidden:true hides, null shows. undo:true or restore:N. On ok:false nothing changed; apply fix. Create: space:"new", create:"Name", ops:[{"op":"add","into":"home","part":{"type":"slot","id":"add-task","slot":"newTask"}}]. Lowercase ids. blank:true rebuild only on request (icon optional). Work/figures first; one main add, ≤3 actions, readable titles. controlsOnly:true for button-only asks. space_catalogue has fields and slots. Reuse lists/Spaces. New tracker: list_define, await approval (shows in Lists). Never edits records or access (Settings → Team). Say new Space is in All spaces.`,
  parameters: SpaceShapeInput,
  success: SpaceShapeResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const kept = Effect.mapError((error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't do that right now.",
      }),
);

export const spaceHandlers = {
  space_catalogue: McpToolAccess.reads(
    Effect.fn("AvalonSpaceToolkit.catalogue")(function* (input: typeof SpaceCatalogueInput.Type) {
      return yield* catalogue(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_read: McpToolAccess.reads(
    Effect.fn("AvalonSpaceToolkit.read")(function* (input: typeof SpaceReadInput.Type) {
      return yield* read(yield* McpInvocationContext, input);
    }, kept),
  ),
  space_shape: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonSpaceToolkit.shape")(function* (input: typeof SpaceShapeInput.Type) {
      return yield* shape(yield* McpInvocationContext, input);
    }, kept),
  ),
};
