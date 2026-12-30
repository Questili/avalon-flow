import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineTriggerPeriod,
  type AvalonEngineTrigger,
  type AvalonEngineTriggerAction,
  type AvalonEngineTriggerRun,
  type AvalonEngineTriggerWhen,
} from "@t3tools/contracts/avalonEngineTriggers";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { chatAsker, turnChat } from "../../lead/Audience.ts";
import { directKey } from "../../lead/LeadAccess.ts";
import { AvalonLevelGate } from "../../lead/LevelGate.ts";
import { outsideStamp, plainWords, turnAskedBy } from "../../lead/OutsideContent.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { personMiss, personNamed } from "../../people/personNamed.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { admitted, leadTool, type Lead } from "../../work/leadWork.ts";
import { parseAgentAmount } from "../../work/money.ts";
import { quoteLine } from "../../text.ts";
import { holdAsked, ON_THEIR_CARD } from "../../widgets/askedCard.ts";
import { outlinesFor } from "../service/compose.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { figureKeyOf } from "./evaluate.ts";
import { SpaceTriggers } from "./SpaceTriggers.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

export const TRIGGER_OWNER_REFUSED =
  "Only an owner or co-owner can set up or manage Space triggers, by asking directly in their own chat with you.";

const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));

const ToolWhen = Schema.Union([
  Schema.Struct({
    on: Schema.Literal("added"),
    kind: Name,
  }),
  Schema.Struct({
    on: Schema.Literal("stage"),
    kind: Name,
    stage: Name,
  }),
  Schema.Struct({
    on: Schema.Literal("late"),
    kind: Name,
    wait: Schema.optional(Name),
    days: Schema.optional(
      Schema.Int.check(Schema.isBetween({ minimum: -365, maximum: 365 })),
    ).annotate({
      description: "10 for ten days late, -7 for seven days before it is due. Omit for once late.",
    }),
  }),
  Schema.Struct({
    on: Schema.Literal("figure"),
    figure: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(125)),
    side: Schema.Literals(["above", "below"]),
    threshold: Schema.Union([Schema.Finite, Schema.String]).annotate({
      description: 'Number or amount as people write it, such as "5,000" or 10.',
    }),
    currency: Schema.optional(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/))),
    period: Schema.optional(AvalonEngineTriggerPeriod),
  }),
]);

const ToolAction = Schema.Union([
  Schema.Struct({
    do: Schema.Literal("tell_person"),
    person: Schema.String.annotate({ description: 'Person by name, id, or "me".' }),
    say: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
  }),
  Schema.Struct({
    do: Schema.Literal("tell_chat"),
    chat: Schema.optional(Schema.String).annotate({
      description: 'Chat id, or "here" for this chat.',
    }),
    say: Schema.optional(Schema.String.check(Schema.isMaxLength(400))),
  }),
  Schema.Struct({
    do: Schema.Literal("agent_turn"),
    agent: Schema.optional(Schema.String).annotate({
      description: 'Agent by name, id, or "me" for yourself.',
    }),
    chat: Schema.optional(Schema.String).annotate({
      description: "Chat id, or omit for the owner's direct chat with that agent.",
    }),
    say: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(800)).annotate({
      description: "What the agent should do then. People read it on the card: names, not ids.",
    }),
  }),
]);

export const SpaceTriggerInput = Schema.Struct({
  do: Schema.Literals(["list", "add", "pause", "resume", "remove", "runs"]),
  space: Schema.optional(Name),
  triggerId: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String.check(Schema.isMaxLength(160))),
  when: Schema.optional(ToolWhen),
  action: Schema.optional(ToolAction),
});

const TriggerSummary = Schema.Struct({
  triggerId: Schema.String,
  space: Schema.String,
  name: Schema.String,
  state: Schema.Literals(["active", "paused", "removed"]),
  /** Whoever switched it on: it acts as them. */
  madeBy: Schema.String,
  /** Its name in the Space's definition, where it is changed or taken out. */
  part: Schema.optional(Schema.String),
  /** Apps that have to be connected before it runs. */
  waitsFor: Schema.optional(Schema.Array(Schema.String)),
  pausedWhy: Schema.NullOr(Schema.String),
  runCount: Schema.Number,
  lastRanAt: Schema.NullOr(Schema.Number),
});

const RunSummary = Schema.Struct({
  fireKey: Schema.String,
  recordId: Schema.NullOr(Schema.String),
  status: Schema.Literals(["ran", "skipped", "failed"]),
  summary: Schema.String,
  at: Schema.Number,
});

export const SpaceTriggerResult = Schema.Struct({
  ok: Schema.Literal(true),
  trigger: Schema.optional(TriggerSummary),
  triggers: Schema.optional(Schema.Array(TriggerSummary)),
  runs: Schema.optional(Schema.Array(RunSummary)),
  next: Schema.optional(Schema.String),
});

const summarize = (trigger: AvalonEngineTrigger): typeof TriggerSummary.Type => {
  const waitsFor = trigger.needs.filter((need) => !need.ready).map((need) => need.label);
  return {
    triggerId: trigger.triggerId,
    space: trigger.space,
    name: trigger.name,
    state: trigger.state,
    madeBy: trigger.madeBy.name,
    pausedWhy: trigger.pausedWhy,
    runCount: trigger.runCount,
    lastRanAt: trigger.lastRanAt,
    ...(trigger.part === undefined ? {} : { part: trigger.part }),
    ...(waitsFor.length === 0 ? {} : { waitsFor }),
  };
};

const summarizeRun = (run: AvalonEngineTriggerRun): typeof RunSummary.Type => ({
  fireKey: run.fireKey,
  recordId: run.recordId,
  status: run.status,
  summary: run.summary,
  at: run.at,
});

const triggersOf = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceTriggers);
  if (Option.isSome(direct)) return direct.value;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (one) => one.services);
  return Option.isNone(services) ? undefined : Context.get(services.value, SpaceTriggers);
});

const storeOf = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(direct)) return direct.value;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (one) => one.services);
  return Option.isNone(services) ? undefined : Context.get(services.value, SpaceRecords);
});

/**
 * Requires an owner's own typed request in their direct chat with this lead, so triggers cannot be
 * created from loops. After outside text, a change waits on that owner's card (`onCard`).
 */
const ownerDirectRequest = Effect.fn("SpaceTriggerTool.ownerDirectRequest")(function* (
  lead: Lead,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ chatId: string }>`SELECT c.chat_id AS "chatId"
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    JOIN avalon_wakeups w ON w.org_id = l.org_id AND w.agent_id = l.agent_id
    JOIN avalon_chats c ON c.org_id = l.org_id AND c.direct_key = ${directKey(personId, lead.agentId)}
    WHERE l.org_id = ${lead.orgId} AND l.agent_id = ${lead.agentId} AND a.retired_at IS NULL
      AND w.wakeup_id = ${lead.wakeupId} AND w.status = 'running'
      AND c.kind = 'direct' AND c.archived_at IS NULL
      AND EXISTS (SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id
        AND m.chat_id = c.chat_id AND m.person_id = ${personId} AND m.left_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id
        AND e.wakeup_id = w.wakeup_id
        AND (e.agent_id IS NOT w.agent_id OR json_extract(e.json, '$.chatId') IS NOT c.chat_id))`;
  return (
    row !== undefined &&
    (yield* turnAskedBy(lead, personId)) &&
    (yield* chatAsker(lead)) === personId
  );
});

const CHANGE_CARD = {
  pause: { asks: "Switch off", line: "It stops until you switch it on", done: "Switched off" },
  resume: { asks: "Switch on", line: "It runs with your access", done: "Switched on" },
  remove: { asks: "Remove", line: "It is taken out for good", done: "Removed" },
} as const;

/** What a trigger says when it runs: the words an agent gets, or a person reads. */
const saysOf = (action: AvalonEngineTriggerAction) =>
  action.say === undefined
    ? []
    : [`${action._tag === "agent_turn" ? "The agent is asked" : "It says"}: ${action.say}`];

const resolveAgent = Effect.fn("SpaceTriggerTool.resolveAgent")(function* (
  orgId: AvalonOrgId,
  lead: Lead,
  typed: string | undefined,
) {
  if (typed === undefined || typed.trim() === "" || typed.trim().toLowerCase() === "me") {
    return lead.agentId;
  }
  const sql = yield* SqlClient.SqlClient;
  const want = typed.trim();
  const rows = yield* sql<{ agentId: string; name: string }>`SELECT l.agent_id AS "agentId", l.name
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
    WHERE l.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
    ORDER BY l.name, l.agent_id`;
  const exact = rows.find(
    (one) => one.agentId === want || one.name.toLowerCase() === want.toLowerCase(),
  );
  if (exact !== undefined) return AvalonAgentId.make(exact.agentId);
  return yield* invalid(
    `No live agent matches "${want}". Live agents: ${rows.map((one) => one.name).join(", ") || "none"}.`,
  );
});

const runSpaceTrigger = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof SpaceTriggerInput.Type,
) {
  yield* admitted(lead, "space_trigger", input);
  const service = yield* triggersOf;
  const store = yield* storeOf;
  if (service === undefined || store === undefined) {
    return yield* refuse("Space triggers aren't on for this host yet.");
  }
  const personId = yield* chatAsker(lead);
  const orgId = AvalonOrgId.make(lead.orgId);
  if (personId === null || !(yield* ownerLevel(orgId, personId))) {
    return yield* refuse(TRIGGER_OWNER_REFUSED);
  }
  if (!(yield* ownerDirectRequest(lead, personId))) {
    return yield* refuse(TRIGGER_OWNER_REFUSED);
  }
  const people = [{ _tag: "person" as const, orgId, personId }];
  const stamp = yield* outsideStamp(lead);
  const kept = { title: "Left as it is", text: "Nothing changed." };
  const no = { label: "Not now", line: "Leave it as it is" };

  if (
    stamp !== undefined &&
    (input.do === "pause" || input.do === "resume" || input.do === "remove")
  ) {
    const { triggerId } = input;
    const { triggers } = yield* service.list(people, { orgId });
    const found = triggers.find((one) => one.triggerId === triggerId);
    if (found === undefined) return yield* invalid("Send triggerId from do: 'list'.");
    if (input.do === "remove" && found.part !== undefined)
      return yield* invalid("It comes with its Space: pause it, or change the Space.");
    const card = CHANGE_CARD[input.do];
    yield* holdAsked(lead, {
      personId,
      subject: `watch:${found.triggerId}`,
      question: `${card.asks} ${quoteLine(found.name, 160)}?`,
      lines: input.do === "resume" ? saysOf(found.action) : [],
      yes: { label: card.asks, line: card.line },
      no,
      does: { do: "watch", triggerId: found.triggerId, action: input.do },
      done: { title: card.done, text: `${quoteLine(found.name, 160)}.` },
      kept,
    });
    return { ok: true as const, next: ON_THEIR_CARD };
  }

  if (input.do === "list") {
    const listed = yield* service.list(people, {
      orgId,
      ...(input.space === undefined ? {} : { space: input.space }),
    });
    return {
      ok: true as const,
      triggers: listed.triggers.map(summarize),
    };
  }

  if (input.do === "pause" || input.do === "resume") {
    if (input.triggerId === undefined) return yield* invalid("Send triggerId from do: 'list'.");
    const updated = yield* service.pause(people, {
      orgId,
      triggerId: input.triggerId,
      paused: input.do === "pause",
    });
    return { ok: true as const, trigger: summarize(updated) };
  }

  if (input.do === "remove") {
    if (input.triggerId === undefined) return yield* invalid("Send triggerId from do: 'list'.");
    const removed = yield* service.remove(people, { orgId, triggerId: input.triggerId });
    return { ok: true as const, trigger: summarize(removed) };
  }

  if (input.do === "runs") {
    if (input.triggerId === undefined) return yield* invalid("Send triggerId from do: 'list'.");
    const history = yield* service.runs(people, { orgId, triggerId: input.triggerId });
    return {
      ok: true as const,
      runs: history.runs.map(summarizeRun),
      ...(history.next === undefined
        ? {}
        : { next: "These are the newest runs. Older ones aren't here." }),
    };
  }

  // do === "add"
  if (input.when === undefined || input.action === undefined) {
    return yield* invalid('Send both "when" and "action" to add a trigger.');
  }
  const company = yield* store.company(orgId);
  const outlines = outlinesFor(company);
  let space = input.space;
  if (space === undefined) {
    if (input.when.on === "figure") {
      if (input.when.figure.includes(".")) {
        space = input.when.figure.split(".")[0];
      } else {
        const matches = outlines.filter(
          (one) =>
            company.c.figures[
              `${one.space}__${input.when!.on === "figure" ? input.when!.figure : ""}`
            ] !== undefined,
        );
        if (matches.length === 1) space = matches[0]!.space;
      }
    } else {
      const kind = input.when.kind;
      const found = outlines.find((one) => one.kinds.includes(kind));
      if (found !== undefined) space = found.space;
    }
  }
  if (space === undefined) {
    return yield* invalid(
      `Say which Space this trigger belongs to. Live Spaces: ${outlines.map((one) => one.space).join(", ") || "none"}.`,
    );
  }

  let when: AvalonEngineTriggerWhen;
  if (input.when.on === "added") {
    when = { _tag: "added", kind: input.when.kind };
  } else if (input.when.on === "stage") {
    when = { _tag: "stage", kind: input.when.kind, stage: input.when.stage };
  } else if (input.when.on === "late") {
    when = {
      _tag: "late",
      kind: input.when.kind,
      ...(input.when.wait === undefined ? {} : { wait: input.when.wait }),
      ...(input.when.days === undefined ? {} : { days: input.when.days }),
    };
  } else {
    const key = figureKeyOf(space, input.when.figure);
    const fig = company.c.figures[key];
    if (fig === undefined) {
      return yield* invalid(`Space "${space}" has no figure "${input.when.figure}".`);
    }
    let threshold: number;
    let currency = input.when.currency;
    if (fig.node.ty.t === "money") {
      const home = yield* homeCurrency(orgId);
      const parsed = parseAgentAmount(input.when.threshold, currency ?? home, true);
      if ("error" in parsed) return yield* parsed.error;
      threshold = parsed.money.minor;
      currency = parsed.money.currency;
    } else {
      const n = Number(input.when.threshold);
      if (!Number.isFinite(n)) {
        return yield* invalid("Threshold must be a plain number.");
      }
      threshold = n;
    }
    when = {
      _tag: "figure",
      figure: input.when.figure,
      side: input.when.side,
      threshold,
      ...(currency === undefined ? {} : { currency }),
      ...(input.when.period === undefined ? {} : { period: input.when.period }),
    };
  }

  let action: AvalonEngineTriggerAction;
  const currentChat = yield* turnChat(lead);
  if (input.action.do === "tell_person") {
    let targetPerson: AvalonPersonId;
    if (input.action.person.trim().toLowerCase() === "me") {
      targetPerson = personId;
    } else {
      const sql = yield* SqlClient.SqlClient;
      const [byId] = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${input.action.person} AND removed_at IS NULL`;
      if (byId !== undefined) {
        targetPerson = AvalonPersonId.make(byId.id);
      } else {
        const found = yield* personNamed(orgId, input.action.person);
        if (found._tag !== "found") return yield* invalid(personMiss(input.action.person, found));
        targetPerson = AvalonPersonId.make(found.item.id);
      }
    }
    action = {
      _tag: "tell_person",
      personId: targetPerson,
      ...(input.action.say === undefined ? {} : { say: input.action.say }),
    };
  } else if (input.action.do === "tell_chat") {
    const rawChat = input.action.chat?.trim();
    const chatId =
      rawChat === undefined || rawChat === "" || rawChat.toLowerCase() === "here"
        ? currentChat === undefined
          ? undefined
          : AvalonChatId.make(currentChat.chatId)
        : AvalonChatId.make(rawChat);
    if (chatId === undefined) return yield* invalid("Say which chat to tell.");
    action = {
      _tag: "tell_chat",
      chatId,
      ...(input.action.say === undefined ? {} : { say: input.action.say }),
    };
  } else {
    const agentId = yield* resolveAgent(orgId, lead, input.action.agent);
    const rawChat = input.action.chat?.trim();
    const chatId =
      rawChat === undefined || rawChat === ""
        ? undefined
        : rawChat.toLowerCase() === "here"
          ? currentChat === undefined
            ? undefined
            : AvalonChatId.make(currentChat.chatId)
          : AvalonChatId.make(rawChat);
    action = {
      _tag: "agent_turn",
      agentId,
      ...(chatId === undefined ? {} : { chatId }),
      say: input.action.say,
    };
  }

  if (stamp !== undefined) {
    const shown =
      action.say === undefined ? action : { ...action, say: plainWords(action.say).trim() };
    const watch = { space, when, action: shown };
    // Its own words for what it does, never a name the agent chose for it.
    const says = yield* service.describe(people, { orgId, ...watch });
    yield* holdAsked(lead, {
      personId,
      subject: `watch:new:${says}`,
      question: "Switch this on?",
      lines: [`${says}.`, ...saysOf(shown)],
      yes: { label: "Switch on", line: "It runs with your access" },
      no: { label: "Not now", line: "Nothing is set up" },
      does: { do: "watch_add", watch, sourceEvent: lead.wakeupId },
      done: { title: "Switched on", text: `${says}.` },
      kept,
    });
    return { ok: true as const, next: ON_THEIR_CARD };
  }

  const created = yield* service.create(people, {
    orgId,
    space,
    ...(input.name === undefined ? {} : { name: input.name }),
    when,
    action,
    sourceEvent: lead.wakeupId,
  });
  return {
    ok: true as const,
    trigger: summarize(created),
    next: "The trigger is active and runs with your access. Pause, remove or check its runs anytime.",
  };
});

const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  const avalon = Context.getOrUndefined(fiber.context, AvalonServer);
  const direct = Context.getOrUndefined(fiber.context, SpaceTriggers);
  const available =
    direct !== undefined || (avalon !== undefined && Option.isSome(avalon.services));
  return (
    available &&
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});

export const spaceTriggerTool = Tool.make("space_trigger", {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonLevelGate,
    SqlClient.SqlClient,
  ],
  description:
    "For an owner: when a record is added, reaches a step or is late, or a figure crosses a number, tell a person or a chat's people in their Notifications, or wake an agent. Runs with the owner's access. One with `part` comes from its Space's definition: pause it here, change it with the Space.",
  parameters: SpaceTriggerInput,
  success: SpaceTriggerResult,
}).annotate(McpSchema.EnabledWhen, enabled);

const isChatError = Schema.is(AvalonChatError);
const kept = Effect.mapError((error: unknown) =>
  isChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "Avalon Flow couldn't manage Space triggers right now.",
      }),
);

export const runTriggerTool = leadTool("SpaceTriggerTools.run", runSpaceTrigger);

export const spaceTriggerHandlers = {
  space_trigger: McpToolAccess.actsAsCaller(
    Effect.fn("SpaceTriggerToolkit.trigger")(function* (input: typeof SpaceTriggerInput.Type) {
      return yield* runTriggerTool(yield* McpInvocationContext, input);
    }, kept),
  ),
};
