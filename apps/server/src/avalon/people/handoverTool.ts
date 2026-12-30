import {
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_HANDOVERS,
  AVALON_SCOPED_HANDOVERS,
  AvalonHandoverThing,
} from "@t3tools/contracts/avalonHandovers";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { turnAsker, turnAskerIsOwnerLevel, turnChat } from "../lead/Audience.ts";
import { AvalonToolText } from "../work/leadSchemas.ts";
import { admitted, type Lead, leadTool } from "../work/leadWork.ts";
import type { HandoverPlan, ServiceReachPlan } from "../widgets/cardPlans.ts";
import { HANDOVER_CARD, HANDOVER_WORDS, handoverShown, serviceReachShown } from "./handoverCard.ts";
import { holders, list } from "./AvalonHandovers.ts";
import { isOwnerLevelSql } from "./AvalonAccess.ts";
import { personMiss, personNamed } from "./personNamed.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export const HandoverInput = Schema.Struct({
  action: Schema.Literals(["give", "take_back", "list"]),
  person: Schema.optional(AvalonToolText(80)).annotate({
    description: "As people_read names them.",
  }),
  thing: Schema.optional(AvalonHandoverThing),
  mailbox: Schema.optional(AvalonToolText(120)).annotate({
    description: "For mailbox: the shared mailbox's name or address.",
  }),
  service: Schema.optional(AvalonToolText(80)).annotate({
    description: "A connected service, sent alone: every teammate's or none's.",
  }),
});
export const HandoverResult = Schema.Struct({
  lines: Schema.Array(Schema.String),
  next: Schema.optional(Schema.String),
});

const nameOf = (thing: AvalonHandoverThing, mailbox?: string) =>
  thing === "mailbox" && mailbox !== undefined
    ? `the ${mailbox} mailbox`
    : HANDOVER_WORDS[thing].name;

/** A shared mailbox by its name or address, as the company's Connections list it. */
const sharedMailbox = Effect.fn("AvalonHandoverTool.mailbox")(function* (
  orgId: AvalonOrgId,
  typed: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const boxes = yield* sql<{ id: string; label: string; account: string | null }>`SELECT
      connection_id AS id, label, account_label AS account FROM avalon_connections
    WHERE org_id = ${orgId} AND kind = 'builtin' AND person_id IS NULL AND removed_at IS NULL
    ORDER BY label, connection_id`;
  const wanted = typed.trim().toLowerCase();
  const found = boxes.filter(
    (box) =>
      box.id === typed ||
      box.label.toLowerCase() === wanted ||
      box.account?.toLowerCase() === wanted,
  );
  if (found.length === 1) return found[0]!;
  return yield* invalid(
    boxes.length === 0
      ? "The company has no shared mailbox."
      : `Name one shared mailbox: ${boxes.map((box) => box.label).join(", ")}.`,
  );
});

const sharedServices = Effect.fn("AvalonHandoverTool.sharedServices")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ id: string; label: string; teammates: number }>`SELECT
      connection_id AS id, label, teammates_allowed AS teammates FROM avalon_connections
    WHERE org_id = ${orgId} AND kind = 'remote' AND person_id IS NULL AND removed_at IS NULL
    ORDER BY label, connection_id`;
});
const reachLine = (one: { readonly label: string; readonly teammates: number }) =>
  `${one.label}: ${one.teammates !== 0 ? "every teammate" : "owners only"}`;

const ALREADY = "It was already so: nothing changed and no card was posted. Say that in one line.";

const OPEN_STILL_WAITS =
  "Payments, outgoing mail, access changes and deletions still wait for an owner.";

/** A connected service opened to every teammate, or closed to the owners again. */
const runService = Effect.fn("AvalonHandoverTool.service")(function* (
  lead: Lead,
  input: typeof HandoverInput.Type,
  typed: string,
) {
  const services = yield* sharedServices(lead.orgId);
  const wanted = typed.trim().toLowerCase();
  const found = services.filter((one) => one.id === typed || one.label.toLowerCase() === wanted);
  if (found.length !== 1)
    return yield* invalid(
      services.length === 0
        ? "No service is connected."
        : `Name one service: ${services.map((one) => one.label).join(", ")}.`,
    );
  const { id, label, teammates } = found[0]!;
  const open = input.action === "give";
  const now = reachLine(found[0]!);
  if (input.action === "list") return { lines: [now] };
  if ((teammates !== 0) === open) return { lines: [now], next: ALREADY };
  if (input.person !== undefined || input.thing !== undefined)
    return yield* invalid(
      `A service is every teammate's or the owners' only, never one person's. Say so if they named someone, and send service alone.`,
    );
  const plan: ServiceReachPlan = { kind: "service_reach", open, connectionId: id, service: label };
  const shown = serviceReachShown(plan);
  const next = yield* askOwner(lead, {
    about: label,
    key: `service:${id}:${open}`,
    question: open ? `Let every teammate use ${label}?` : `Keep ${label} to the owners?`,
    detail: open ? OPEN_STILL_WAITS : "Teammates' requests to it will no longer run.",
    plan,
    label: shown.button,
    line: shown.line,
  });
  // The agent hears the card's limit too: asked for more than this gives, it has to say so.
  return { lines: open ? [now, OPEN_STILL_WAITS] : [now], next };
});

/** Avalon's own card for the owners: here when an owner asked, else in their own chat. */
const askOwner = Effect.fn("AvalonHandoverTool.ask")(function* (
  lead: Lead,
  card: {
    readonly about: string;
    readonly key: string;
    readonly question: string;
    readonly detail: string;
    readonly plan: HandoverPlan | ServiceReachPlan;
    readonly label: string;
    readonly line: string;
  },
) {
  // An owner who asks answers the card here; anyone else's ask goes to the owners.
  const asker = yield* turnAsker(lead);
  const ownerAsked = asker !== null && (yield* turnAskerIsOwnerLevel(lead));
  const from = yield* turnChat(lead);
  const chat = ownerAsked ? from : undefined;
  const askerName =
    asker === null || ownerAsked ? undefined : (yield* names(lead.orgId)).get(asker)?.name;
  yield* (yield* AvalonChatService).openHostAsk({
    source: "host",
    orgId: lead.orgId,
    agentId: lead.agentId,
    to: ownerAsked ? AvalonPersonId.make(asker) : { level: "owner" },
    about: [card.about],
    clientId: `${HANDOVER_CARD}${from?.chatId ?? ""}:${lead.wakeupId}:${card.key}`,
    ...(chat === undefined ? {} : { askerChatId: AvalonChatId.make(chat.chatId) }),
    render: () => ({
      question: card.question,
      detail: [card.detail, ...(askerName === undefined ? [] : [`${askerName} asked.`])].join(" "),
      options: [
        { label: card.label, kind: "yes" },
        { label: "Not now", kind: "no" },
      ],
      plans: [{ plan: card.plan, label: card.label, line: card.line }, undefined],
    }),
  });
  return ownerAsked
    ? "Nothing has changed yet: it applies when they tap the card in this chat. Say so in one line."
    : "Nothing has changed yet: the owners have a card, and it applies when one of them taps it. Say so in one line.";
});

const names = Effect.fn("AvalonHandoverTool.names")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; name: string; top: number }>`SELECT p.person_id AS id,
      p.display_name AS name, ${sql.literal(isOwnerLevelSql("p"))} AS top
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL ORDER BY p.person_id`;
  return new Map(rows.map((row) => [row.id, row]));
});

const runList = Effect.fn("AvalonHandoverTool.list")(function* (
  lead: Lead,
  input: typeof HandoverInput.Type,
) {
  if (input.service !== undefined) return yield* runService(lead, input, input.service);
  const people = yield* names(lead.orgId);
  const mailboxes = new Map(
    (yield* (yield* SqlClient.SqlClient)<{ id: string; label: string }>`SELECT
        connection_id AS id, label FROM avalon_connections WHERE org_id = ${lead.orgId}
        AND person_id IS NULL ORDER BY connection_id`).map((box) => [box.id, box.label]),
  );
  const held = (thing: AvalonHandoverThing, scope?: string) =>
    nameOf(thing, scope === undefined ? undefined : mailboxes.get(scope));
  if (input.thing !== undefined) {
    const scope =
      input.thing === "mailbox" && input.mailbox !== undefined
        ? (yield* sharedMailbox(lead.orgId, input.mailbox)).id
        : undefined;
    const who = [...(yield* holders(lead.orgId, input.thing, scope))].map((id) => {
      const one = people.get(id);
      return one === undefined ? id : one.top === 1 ? `${one.name} (owner)` : one.name;
    });
    return { lines: [`${held(input.thing, scope)}: ${who.join(", ")}`] };
  }
  let only: AvalonPersonId | undefined;
  if (input.person !== undefined) {
    const match = yield* personNamed(lead.orgId, input.person);
    if (match._tag !== "found") return yield* invalid(personMiss(input.person, match));
    if (people.get(match.item.id)?.top === 1)
      return { lines: [`${match.item.name} is an owner and holds every one.`] };
    only = match.item.id;
  }
  const rows = yield* list(lead.orgId, only);
  const byPerson = new Map<string, Array<string>>();
  for (const row of rows)
    byPerson.set(row.personId, [...(byPerson.get(row.personId) ?? []), held(row.thing, row.scope)]);
  const lines = [...byPerson].map(
    ([id, things]) => `${people.get(id)?.name ?? id}: ${things.join(", ")}`,
  );
  if (only !== undefined) return { lines: lines.length === 0 ? ["Holds none."] : lines };
  return {
    lines: [
      ...(lines.length === 0 ? ["No teammate holds any."] : [...lines, "Owners hold every one."]),
      ...(yield* sharedServices(lead.orgId)).map(reachLine),
    ],
  };
});

export const runChange = Effect.fn("AvalonHandoverTool.change")(function* (
  lead: Lead,
  input: typeof HandoverInput.Type,
) {
  if (input.service !== undefined) return yield* runService(lead, input, input.service);
  const give = input.action === "give";
  if (input.person === undefined || input.thing === undefined)
    return yield* invalid("Name the person and the thing.");
  const thing = input.thing;
  if (AVALON_SCOPED_HANDOVERS.has(thing) !== (input.mailbox !== undefined))
    return yield* invalid(
      thing === "mailbox" ? "Name the shared mailbox." : "Only mailbox takes a mailbox.",
    );
  const match = yield* personNamed(lead.orgId, input.person);
  if (match._tag !== "found") return yield* invalid(personMiss(input.person, match));
  const person = match.item;
  if ((yield* names(lead.orgId)).get(person.id)?.top === 1)
    return { lines: [`${person.name} is an owner and holds every one already.`] };
  const box = thing === "mailbox" ? yield* sharedMailbox(lead.orgId, input.mailbox ?? "") : null;
  const has = (yield* holders(lead.orgId, thing, box?.id)).has(person.id);
  if (has === give)
    return {
      lines: [`${person.name} ${give ? "holds" : "doesn't hold"} ${nameOf(thing, box?.label)}`],
      next: ALREADY,
    };
  const plan: HandoverPlan = {
    kind: "handover",
    give,
    personId: person.id,
    personName: person.name,
    thing,
    ...(box === null ? {} : { scope: box.id }),
    thingName: nameOf(thing, box?.label),
  };
  const shown = handoverShown(plan);
  const lets = thing === "mailbox" ? "read and send from it" : HANDOVER_WORDS[thing].lets;
  const next = yield* askOwner(lead, {
    about: person.name,
    key: `${person.id}:${thing}:${box?.id ?? ""}:${give}`,
    question: give
      ? `Give ${person.name} ${plan.thingName}?`
      : `Take back ${plan.thingName} from ${person.name}?`,
    detail: give
      ? `${person.name} can ${lets} until an owner takes it back.`
      : `${person.name} will no longer ${lets}.`,
    plan,
    label: shown.label,
    line: shown.line,
  });
  return { lines: [shown.line], next };
});

/** `list` reads only, so it needs no chat service. */
const handoverList = leadTool(
  "AvalonHandoverTool.runList",
  Effect.fnUntraced(function* (lead: Lead, input: typeof HandoverInput.Type) {
    yield* admitted(lead, "handover", input);
    return yield* runList(lead, input);
  }),
);
const handoverChange = leadTool(
  "AvalonHandoverTool.runChange",
  Effect.fnUntraced(function* (lead: Lead, input: typeof HandoverInput.Type) {
    yield* admitted(lead, "handover", input);
    return yield* runChange(lead, input);
  }),
);
const handover = (scope: McpInvocationScope, input: typeof HandoverInput.Type) =>
  input.action === "list" ? handoverList(scope, input) : handoverChange(scope, input);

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

/** Served with the work tools (`work/mcp/tools.ts`). */
export const handoverTool = Tool.make("handover", {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return",
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonChatService,
    SqlClient.SqlClient,
  ],
  description: `Who may do an owner's thing, handing one to a teammate, or a connected service to all of them, until taken back. Things: ${AVALON_HANDOVERS.join(", ")}; books records and confirms money. list answers now; give and take_back post a card that waits for an owner's tap.`,
  parameters: HandoverInput,
  success: HandoverResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const isAvalonChatError = Schema.is(AvalonChatError);
export const handoverHandler = McpToolAccess.actsAsCaller(
  Effect.fn("AvalonHandoverTool.handle")(
    function* (input: typeof HandoverInput.Type) {
      return yield* handover(yield* McpInvocationContext, input);
    },
    Effect.mapError((error) =>
      isAvalonChatError(error)
        ? error
        : new AvalonChatError({
            reason: "unavailable",
            message: "Avalon Flow couldn't do that right now.",
          }),
    ),
  ),
);
