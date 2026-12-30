import { AvalonAgentId, AvalonChatError, type AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import { AvalonLeadCreateInput } from "@t3tools/contracts/avalonLead";
import { AVALON_PROVIDER_FACTS } from "@t3tools/contracts/avalonProviders";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { AvalonChatService, type ChoiceAnswerHandler } from "../chat/AvalonChatServiceKey.ts";
import type { CardPlan } from "../widgets/cardPlans.ts";
import { seedCharacters } from "./characters.ts";
import { holds } from "../people/handoverRows.ts";
import { shortHash } from "../shortHash.ts";
import {
  OUTSIDE_REFUSAL,
  CHECK_IT,
  outsideStamp,
  plainWords,
  turnAskedBy,
} from "./OutsideContent.ts";
import { turnAsker } from "./Audience.ts";
import { create, leadsIn, update } from "./AvalonLeadProvision.ts";
import { askAgentCard } from "./characterCard.ts";
import { isDevServer, avalonAgentModels } from "./leadModels.ts";
import type { resolveLead } from "./LeadMemory.ts";

export const AgentUpdateInput = Schema.Struct({
  agent: AvalonLeadCreateInput.fields.name,
  create: Schema.optional(
    Schema.Struct({
      domain: AvalonLeadCreateInput.fields.domain,
      purpose: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
    }),
  ),
  /** Work left once it exists, or runs on its new model: the tap wakes the agent to do it. */
  more: Schema.optional(Schema.Boolean),
  model: Schema.optional(TrimmedNonEmptyString),
  effort: Schema.optional(TrimmedNonEmptyString),
});
export type AgentUpdateInput = typeof AgentUpdateInput.Type;
export const AgentUpdateResult = Schema.Struct({ saved: Schema.String });

const refused = (reason: AvalonChatError["reason"], message: string) =>
  new AvalonChatError({ reason, message });
const decodeName = Schema.decodeUnknownEffect(AvalonLeadCreateInput.fields.name);
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9.]+/g, "");

const woken = (more: boolean | undefined) =>
  more === true ? ", which wakes you to do the rest" : "";
/** `agent_update`'s receipt while a new agent waits on its card. */
export const CREATE_WAITING = (name: string, more?: boolean) =>
  `On a card in chat: ${name} exists only once someone taps Create${woken(more)}. Say that in one line; nobody needs to ask again.`;
/** The same while an agent's new model waits. */
export const MODEL_WAITING = (more?: boolean) =>
  `On a card in chat: the model changes only on their tap on Change${woken(more)}. Say that in one line; nobody needs to ask again.`;

/** Effort's option id on each provider an agent runs on. */
const EFFORT_OPTIONS = new Set(AVALON_PROVIDER_FACTS.map((facts) => facts.effortOption));

/**
 * The model this host offers an agent that the owner's words name ("Sonnet", "opus 4.6"), with an
 * effort when that model has one by that name. Exact ids first, then the newest listed match.
 */
export const matchModel = (
  providers: ReadonlyArray<ServerProvider>,
  words: string,
  effort: string | undefined,
  current: ModelSelection,
  otherProviders = false,
  devServer = false,
): ModelSelection | string => {
  const offered = avalonAgentModels(providers, otherProviders, devServer);
  const wanted = squash(words);
  const found =
    offered.find(({ model }) => model.slug === words || model.aliases?.includes(words)) ??
    offered
      .filter(({ model }) => model.isLegacy !== true)
      .find(
        ({ model }) => squash(model.name).includes(wanted) || squash(model.slug).includes(wanted),
      );
  if (found === undefined && words !== current.model)
    return `This server offers no model called ${words}. It has: ${offered
      .filter(({ model }) => model.isLegacy !== true)
      .map(({ model }) => model.name)
      .join(", ")}.`;
  const instanceId = found?.instanceId ?? current.instanceId;
  const model = found?.model.slug ?? current.model;
  if (effort === undefined) return { instanceId, model };
  const choices =
    found?.model.capabilities?.optionDescriptors?.find((one) => EFFORT_OPTIONS.has(one.id)) ?? null;
  const choice =
    choices?.type === "select"
      ? choices.options.find(
          (one) => squash(one.id) === squash(effort) || squash(one.label) === squash(effort),
        )
      : undefined;
  if (choice === undefined) return `${found?.model.name ?? model} has no ${effort} effort here.`;
  return choice.id === "default"
    ? { instanceId, model }
    : { instanceId, model, options: [{ id: choices!.id, value: choice.id }] };
};

/** Request creation on a card, or save a model change through the agent page's writer. */
export const updateAgent = Effect.fn("AvalonAgentUpdate.update")(function* (
  lead: Effect.Success<ReturnType<typeof resolveLead>>,
  input: AgentUpdateInput,
) {
  const asker = yield* turnAsker(lead);
  const stamp = yield* outsideStamp(lead);
  // After outside text the card may only reach the person who asked, so they must hold Agents.
  if (
    stamp !== undefined &&
    (asker === null ||
      !(yield* turnAskedBy(lead, asker)) ||
      !(yield* holds(lead.orgId, asker, "agents")))
  )
    return yield* refused("not_allowed", OUTSIDE_REFUSAL);
  const after = stamp === undefined ? "" : `\n\n${CHECK_IT}`;
  if (asker !== null && input.create !== undefined) {
    const name = yield* decodeName(plainWords(input.agent)).pipe(
      Effect.mapError(() => refused("invalid_state", "Give the agent a name people can read.")),
    );
    const plan = {
      kind: "agent_create" as const,
      request: `${lead.wakeupId}:create:${shortHash(name, 16)}`,
      name,
      domain: input.create.domain,
      charter: plainWords(input.create.purpose),
      ...(input.more === true ? { more: true as const } : {}),
    };
    yield* askAgentCard(lead, asker, {
      clientMessageId: `${STORED_ID.agentCreate}${lead.wakeupId}:${shortHash(name, 16)}`,
      question: `Create ${name}?`,
      detail: `Area: ${plan.domain}\n\nWhat it does: ${plan.charter}${after}`,
      whileOpen: "The agent starts only if you choose Create.",
      plans: [
        { ...plan, create: true },
        { ...plan, create: false },
      ],
      actions: [
        { label: "Create", line: `Add ${name} with the default model` },
        { label: "Not now", line: "Leave the agents as they are" },
      ],
    });
    return { saved: CREATE_WAITING(name, input.more) };
  }
  if (asker === null || !(yield* holds(lead.orgId, asker, "agents")))
    return yield* refused("not_allowed", "Only the owner or a co-owner changes an agent's model.");
  const named = input.agent.trim().toLowerCase();
  const agent = (yield* leadsIn(lead.orgId, { liveOnly: true })).find(
    (entry) => entry.name.toLowerCase() === named || entry.domain === named.replace(/\s+/g, "-"),
  );
  if (agent === undefined)
    return yield* refused("not_found", `No agent is called ${input.agent}. Nothing changed.`);
  if (input.model === undefined && input.effort === undefined)
    return yield* refused("invalid_state", "Say which model or effort. Nothing changed.");
  // Not every MCP context carries the host's settings; without them nothing is changed.
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  if (Option.isNone(settings))
    return yield* refused("unavailable", "Avalon Flow can't change models from here right now.");
  const { avalonNonClaudeAgents } = yield* settings.value.getSettings;
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  const providers = Option.isSome(registry) ? yield* registry.value.getProviders : [];
  const model = matchModel(
    providers,
    input.model ?? agent.model.model,
    input.effort,
    agent.model,
    avalonNonClaudeAgents,
    yield* isDevServer,
  );
  if (typeof model === "string") return yield* refused("invalid_state", model);
  const effort = model.options?.find((option) => EFFORT_OPTIONS.has(option.id))?.value;
  const runsOn = `${model.model}${typeof effort === "string" ? ` at ${effort} effort` : ""}`;
  const plan = {
    kind: "agent_create" as const,
    request: `${lead.wakeupId}:model:${agent.agentId}`,
    name: agent.name,
    domain: agent.domain,
    charter: "",
    agentId: agent.agentId,
    model,
    ...(input.more === true ? { more: true as const } : {}),
  };
  yield* askAgentCard(lead, asker, {
    clientMessageId: `${STORED_ID.agentModel}${lead.wakeupId}:${agent.agentId}`,
    question: `Run ${agent.name} on ${runsOn}?`,
    detail: `Now: ${agent.model.model}${after}`,
    whileOpen: "The model changes only if you choose Change.",
    plans: [
      { ...plan, create: true },
      { ...plan, create: false },
    ],
    actions: [
      { label: "Change", line: `${agent.name} runs on ${runsOn} from its next reply` },
      { label: "Not now", line: `${agent.name} stays on ${agent.model.model}` },
    ],
  });
  return { saved: MODEL_WAITING(input.more) };
});

/** The first holder to answer settles the request in every recipient's chat. */
export const runAgentCreation = Effect.fn("AvalonAgentUpdate.create")(function* (
  tap: Parameters<ChoiceAnswerHandler>[0],
  plan: Extract<CardPlan, { kind: "agent_create" }>,
) {
  const { orgId, personId } = tap;
  if (tap.via !== "tap" || !(yield* holds(orgId, personId, "agents")))
    return yield* refused("not_allowed", "You can’t answer this request.");
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const others = yield* sql<{ widgetId: AvalonWidgetId }>`SELECT w.widget_id AS "widgetId"
    FROM avalon_widgets w JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
    WHERE w.org_id = ${orgId} AND w.closed_at IS NULL AND w.widget_id <> ${tap.widget.widgetId}
      AND p.option_id = 'option-1' AND json_extract(p.plan_json, '$.kind') = 'agent_create'
      AND json_extract(p.plan_json, '$.request') = ${plan.request} ORDER BY w.widget_id`;
  if (plan.create && plan.model !== undefined) {
    const settings = yield* Effect.serviceOption(ServerSettingsService);
    if (Option.isNone(settings))
      return yield* refused("unavailable", "Agent settings are unavailable.");
    yield* update({
      editor: { _tag: "person", personId },
      orgId,
      agentId: AvalonAgentId.make(plan.agentId!),
      fields: { model: plan.model },
    }).pipe(
      Effect.provideService(ServerSettingsService, settings.value),
      Effect.catchTags({
        AvalonLeadProvisionError: (e) => Effect.fail(refused("invalid_state", e.message)),
        ServerSettingsError: () =>
          Effect.fail(refused("unavailable", "Agent settings are unavailable.")),
      }),
    );
  } else if (plan.create) {
    const settings = yield* Effect.serviceOption(ServerSettingsService);
    const unavailable = refused("unavailable", "Agent settings are unavailable.");
    if (Option.isNone(settings)) return yield* unavailable;
    yield* create({
      creator: { _tag: "person", personId },
      name: plan.name,
      domain: plan.domain,
      charter: plan.charter,
      workerProjects: [],
    }).pipe(
      Effect.provideService(ServerSettingsService, settings.value),
      Effect.catchTags({
        AvalonLeadProvisionError: (e) => Effect.fail(refused("invalid_state", e.message)),
        ServerSettingsError: () => Effect.fail(unavailable),
      }),
    );
    yield* seedCharacters(orgId);
  }
  const outcome =
    plan.model !== undefined
      ? plan.create
        ? {
            title: "Changed",
            text: `${plan.name} runs on ${plan.model.model} from its next reply.`,
          }
        : { title: "Not changed", text: `${plan.name} stays on its model.` }
      : plan.create
        ? { title: `Created ${plan.name}`, text: `${plan.name} is ready.` }
        : { title: "Not created", text: "The agents stayed as they were." };
  for (const { widgetId } of others) yield* chat.closeReplaced({ orgId, widgetId, outcome });
  return outcome;
});
