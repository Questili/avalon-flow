import {
  AVALON_HANDOVERS,
  AVALON_SCOPED_HANDOVERS,
  AvalonChatError,
  AvalonChatId,
  AvalonHandoverThing,
  AvalonPersonId,
  OrchestratorMcpFailure,
  type AvalonOrgId,
  STORED_ID,
} from "@t3tools/contracts";
import { McpSchema, Tool } from "effect/ai";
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
import type { HandoverPlan } from "../widgets/cardPlans.ts";
import { HANDOVER_WORDS, handoverShown } from "./handoverCard.ts";
import { holders, list } from "./AvalonHandovers.ts";
import { isOwnerLevelSql } from "./AvalonAccess.ts";
import { personMiss, personNamed } from "./personNamed.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export const HandoverInput = Schema.Struct({
  action: Schema.Literals(["give", "take_back", "list"]),
  person: Schema.optional(AvalonToolText(80)).annotate({
    description: "As list_people names them. give and take_back need one.",
  }),
  thing: Schema.optional(AvalonHandoverThing),
  mailbox: Schema.optional(AvalonToolText(120)).annotate({
    description: "For mailbox: the shared mailbox's name or address.",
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
  return {
    lines:
      lines.length === 0
        ? [only === undefined ? "No teammate holds any." : "Holds none."]
        : [...lines, ...(only === undefined ? ["Owners hold every one."] : [])],
  };
});

const runChange = Effect.fn("AvalonHandoverTool.change")(function* (
  lead: Lead,
  input: typeof HandoverInput.Type,
) {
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
  const plan: HandoverPlan = {
    kind: "handover",
    give,
    personId: person.id,
    personName: person.name,
    thing,
    ...(box === null ? {} : { scope: box.id }),
    thingName: nameOf(thing, box?.label),
  };
  // An owner who asks answers the card here; anyone else's ask goes to the owners.
  const asker = yield* turnAsker(lead);
  const ownerAsked = asker !== null && (yield* turnAskerIsOwnerLevel(lead));
  const chat = ownerAsked ? yield* turnChat(lead) : undefined;
  const shown = handoverShown(plan);
  const lets = thing === "mailbox" ? "read and send from it" : HANDOVER_WORDS[thing].lets;
  const askerName =
    asker === null || ownerAsked ? undefined : (yield* names(lead.orgId)).get(asker)?.name;
  yield* (yield* AvalonChatService).openHostAsk({
    source: "host",
    orgId: lead.orgId,
    agentId: lead.agentId,
    to: ownerAsked ? AvalonPersonId.make(asker) : { level: "owner" },
    about: [person.name],
    clientId: `${STORED_ID.handover}${lead.wakeupId}:${person.id}:${thing}:${box?.id ?? ""}:${give}`,
    ...(chat === undefined ? {} : { askerChatId: AvalonChatId.make(chat.chatId) }),
    render: () => ({
      question: give
        ? `Give ${person.name} ${plan.thingName}?`
        : `Take back ${plan.thingName} from ${person.name}?`,
      detail: [
        give
          ? `${person.name} can ${lets} until an owner takes it back.`
          : `${person.name} will no longer ${lets}.`,
        ...(askerName === undefined ? [] : [`${askerName} asked.`]),
      ].join(" "),
      options: [
        { label: shown.label, kind: undefined },
        { label: "Not now", kind: undefined },
      ],
      plans: [{ plan, label: shown.label, line: shown.line }, undefined],
    }),
  });
  return {
    lines: [shown.line],
    next: ownerAsked
      ? "Nothing has changed yet: it applies when they tap the card in this chat. Say so in one line."
      : "Nothing has changed yet: the owners have a card, and it applies when one of them taps it. Say so in one line.",
  };
});

/** `list` reads only, so it needs no chat service. */
export const handoverList = leadTool(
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
  description: `Who may do an owner's thing, and handing one to a teammate until taken back. Things: ${AVALON_HANDOVERS.join(", ")} (books records and confirms money; mailbox is one shared mailbox). list answers now. give and take_back post one card, to the asker if an owner, else to the owners; nothing changes until it is tapped.`,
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
