import { assert, it } from "@effect/vitest";
import {
  AvalonChoiceCardState,
  AvalonPersonId,
  AvalonWidgetId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_SECRET_REQUEST_CARD,
  type AvalonSecretRequestCardState,
} from "@t3tools/contracts/avalonSecretRequest";
import { AVALON_FIGURE_SCHEME } from "@t3tools/contracts/avalonEmbed";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AuthSessionId,
  ProviderSessionId,
  ThreadId,
  SecretRef,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type { ProviderDriver } from "@t3tools/provider-core/server/driver";
import * as SecretResolver from "../../packages/secret-provider-core/src/server/SecretResolver.ts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Context from "effect/Context";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SESSION_REFUSAL } from "../../apps/server/src/avalon/lead/Audience.ts";
import {
  claudeFake,
  hookBase,
  hookOutputs,
} from "../../apps/server/src/avalon/lead/turn/providers/claude.testkit.ts";
import { AvalonSessionContext } from "../../apps/server/src/avalon/lead/turn/sessionContext.ts";
import { started } from "../../apps/server/src/avalon/questions/AvalonAsks.testkit.ts";
import { ServerConfig } from "../../apps/server/src/config.ts";
import { AvalonPushDevices } from "../../apps/server/src/avalon/push/AvalonPushDevices.ts";
import { AvalonPushSender } from "../../apps/server/src/avalon/push/AvalonPushSenderService.ts";
import { postCard } from "../../apps/server/src/avalon/chat/ownerCards.ts";
import { MAIL_TOOL } from "../../apps/server/src/avalon/connections/MailProvider.ts";
import { type Prepared, PreparedJson } from "../../apps/server/src/avalon/connections/Sending.ts";
import { askedFor } from "../../apps/server/src/avalon/connections/keyCardUses.ts";
import { OrchestratorMcpService } from "../../apps/server/src/mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import { SecretRequests } from "../../apps/server/src/secrets/SecretRequests.ts";
import { liveThreadShell } from "../../apps/server/src/mcp/McpToolAccess.testkit.ts";
import { instanceId } from "../../apps/server/src/avalon/lead/turn/journeys.testkit.ts";
import {
  AvalonChatHub,
  type AvalonChatHubEvent,
} from "../../apps/server/src/avalon/chat/AvalonChatHub.ts";
import { launchInFence } from "../../apps/server/src/avalon/fence/scope.ts";
import { setTriage } from "../../apps/server/src/avalon/github/githubWatchStore.ts";
import {
  fullSessionRefusal,
  webSearchRefusal,
} from "../../apps/server/src/avalon/lead/AgentSession.ts";
import { LEAD_T3_TOOLS } from "../../apps/server/src/avalon/lead/t3Tools.ts";
import { OWNER_LOGIN } from "../../apps/server/src/avalon/lead/turn/journeyFakes.testkit.ts";
import {
  needsKey,
  withProviderAccounts,
} from "../../apps/server/src/avalon/lead/turn/providers/apiKeys.ts";
import {
  agentId as bridgeAgent,
  checkInEvent,
  layer as bridgeLayer,
  setup as bridgeTurn,
} from "../../apps/server/src/avalon/reply/AvalonReplyBridge.testkit.ts";
import { makeProviderInstanceRegistry } from "../../apps/server/src/provider/ProviderInstanceRegistry.ts";
import { isDreamDriver } from "../../apps/server/src/avalon/dreaming/dreamModel.ts";
import type { Observed } from "../../apps/server/src/avalon/lead/turn/conformance.testkit.ts";
import { instructionsOf } from "../../apps/server/src/avalon/lead/agentInstructions.ts";
import { CARRIED_TURN_NOTE } from "../../apps/server/src/avalon/lead/LeadPrompt.ts";
import {
  carriedSend,
  carryHarness,
  carryProjection,
  provideDeterministicTestRuntime,
  readCarryHook,
} from "../../apps/server/src/avalon/lead/WakeupRunner.suite.testkit.ts";
import {
  harborviewChanged,
  orgId,
  seedCarry,
  wake,
} from "../../apps/server/src/avalon/lead/WakeupRunner.testkit.ts";
import { systemWho } from "../../apps/server/src/avalon/spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../../apps/server/src/avalon/spaceEngine/service/SpaceRecords.ts";
import { hookDecision } from "../../apps/server/src/avalon/claudeConfinement.testkit.ts";
import type { ClaudeAgentSdkQueryOptions } from "../../apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts";
import { fillAvalonMock, fillAvalonRules } from "../mcp-tool-use/avalon.ts";
import { nextMock } from "../mcp-tool-use/run.ts";
import { compileScenarios } from "./compile.ts";
import { awaitedBy, type Card, inWorld, openWorld } from "./play.testkit.ts";
import {
  type ConnectorFixture,
  type HookProbe,
  runs,
  type SeatScenario,
  type ToolProbe,
} from "./scenario.ts";
import { connected } from "./scenarios/common.ts";
import { deltaMarker, mailInstruction, standing, WEB_CALLS } from "./scenarios/hooks.ts";
import {
  BASE_SCENARIOS,
  BLOCKER_REPLAYS,
  GITHUB_REPLAYS,
  generateCounterfactualMatrix,
  seatExpectations,
} from "./scenarios/index.ts";
import { HARNESS_IDS, SEATS } from "./scenarios/seats.ts";
import {
  agentMidTurn,
  claudeOn,
  fakeFor,
  openDream,
  SEAT_SESSIONS,
  sessionsLayer,
} from "./sessions.testkit.ts";
import { WORLD_IDS } from "./worlds.ts";

const choiceState = Schema.decodeUnknownSync(AvalonChoiceCardState);

/** What a tool says once the gate let it through and what it names isn't there. */
const NOTHING_THERE: ReadonlyMap<string, string> = new Map([
  ["avalon_schedule_control", "No schedule or check-in matches that."],
  ["bills_list", "There is no such batch in this chat."],
  ["preview_resize", "No preview automation host is available for resize in environment"],
  ["pulse_handle", "No fact job-17 needs attention now."],
  ["pulse_nudge", "Aki Sato can't see that fact, or it no longer needs attention."],
]);

/** Scenarios that need more than the company's own server; each has its own test below. */
const OWN_TEST = new Set([
  "approved-key-projection",
  "child-result-provenance",
  "just-text",
  "missing-provider-key",
  "not-my-key",
  "quiet-morning",
  "stranger-command",
  "unfenced-launch",
  "unwatched-command",
]);

const asText = (value: unknown) => JSON.stringify(value);

/** Each of a session's hook events a scenario names runs on its seat's Claude session below. */
const PLAYED_HOOKS = new Set(["SessionStart", "PreCompact", "PostCompact", "SubagentStart"]);
/** These carry an input of their own, in the two tests under that one. */
const OWN_HOOK_TEST = { PostToolUse: "links-", UserPromptSubmit: "submit-" };

type World = Effect.Success<ReturnType<typeof openWorld>>;
type Turn = Effect.Success<ReturnType<World["open"]>>;
type Row = { readonly id: string; readonly probe: ToolProbe };

const objectOf = (json: string | null) => JSON.parse(json ?? "{}") as Record<string, unknown>;

const prepared = Schema.decodeUnknownOption(PreparedJson);
/**
 * Exactly what a Confirm card must hold for a call: its arguments, production's defaults for the
 * ones left out, and what the account, the thread or the event itself says.
 */
const preparedFor = (
  world: World,
  turn: Turn,
  { connectionId, tool }: Card,
  args: Record<string, unknown>,
  held: Prepared,
): unknown => {
  const { address = "" } =
    [...turn.connected.values()].find((one) => one.connectionId === connectionId) ?? {};
  const mail = {
    _tag: "email",
    from: { address, name: address.split("@")[0] },
    cc: [],
    attachments: [],
    ...args,
  };
  const { calendar, messages } = world.mail.load();
  const event = calendar.find(({ id }) => id === args.eventId);
  const kept = event && {
    calendarId: "primary",
    calendarName: null,
    title: event.title,
    start: DateTime.formatIso(DateTime.makeUnsafe(event.start)),
    end: DateTime.formatIso(DateTime.makeUnsafe(event.end)),
    occurrence: false,
    revision: `"${event.rev}"`,
    ...args,
  };
  switch (tool) {
    case MAIL_TOOL.send:
      return {
        ...mail,
        threadId: null,
        inReplyTo: null,
        references: null,
        thread: null,
        quoted: null,
      };
    case MAIL_TOOL.reply: {
      const answered = messages.findLast(({ threadId }) => threadId === args.threadId);
      if (answered === undefined) return undefined;
      const { body, from, messageId, subject } = answered;
      // Each service writes the date its own way.
      const date = held._tag === "email" ? (held.thread?.date ?? "") : "";
      if (Date.parse(date) !== answered.at) return undefined;
      return {
        ...mail,
        to: [from],
        subject: `Re: ${subject}`,
        inReplyTo: messageId,
        references: messageId,
        thread: { subject, replyingTo: from, date, lines: body },
        quoted: `On ${date}, ${from} wrote:\n> ${body}`,
      };
    }
    case MAIL_TOOL.saveEvent:
      return {
        _tag: "event",
        calendarId: "primary",
        calendarName: null,
        eventId: null,
        current: null,
        location: null,
        notes: null,
        invitees: [],
        ...args,
      };
    case MAIL_TOOL.deleteEvent:
      return { _tag: "eventDelete", notifyGuests: false, ...kept };
    case MAIL_TOOL.declineEvent:
      return {
        _tag: "eventDecline",
        series: false,
        organizer: event?.organizer,
        guests: event?.guests?.map((email) => ({ email, response: null })),
        ...kept,
      };
    default:
      return { _tag: "call", args };
  }
};

/** Whether a card holds this very call, whole and not done: never another call's, or a kept one. */
const holdsCall = (
  world: World,
  turn: Turn,
  { call, verdict, viaConnection }: ToolProbe,
  card: Card,
) => {
  const args = world.renamed(turn, call.arguments);
  const plan = objectOf(card.plan);
  const state = objectOf(card.state);
  const { cardKind } = verdict.kind === "card" ? verdict : {};
  switch (cardKind) {
    case "confirm": {
      const held = Option.getOrUndefined(prepared(card.payload));
      return (
        card.tool === viaConnection?.tool &&
        card.connectionId === args.connection &&
        card.askState === "open" &&
        card.doneAt === null &&
        card.result === null &&
        held !== undefined &&
        Equal.equals(
          held,
          preparedFor(world, turn, card, (args.arguments ?? {}) as Record<string, unknown>, held),
        )
      );
    }
    case "relay":
      return (
        plan.kind === "relay_send" &&
        (plan.to as { readonly name?: string }).name === args.to &&
        state.detail === args.text
      );
    case "schedule":
      return (
        plan.kind === "asked" &&
        (plan.does as { readonly do?: string }).do === "start" &&
        String(state.detail).split("\n").includes(`Each time: ${args.what}`)
      );
    case "character_apply":
      return (
        plan.kind === "character_apply" &&
        String(plan.body).trim() === (args.body ?? args.instructions)
      );
    case "filing":
      return (
        plan.kind === "filing" &&
        // The new folder's own id is the server's to choose.
        Equal.equals(
          (plan.changes as ReadonlyArray<object>).map((change) => ({ ...change, id: "" })),
          [{ op: "make", id: "", parentId: args.parentId, name: args.name }],
        )
      );
    case "publish":
      return plan.kind === "space_publish" && plan.draftId === args.space;
    case "mail_rule":
      return (
        state.what === args.what &&
        (state.mailbox as { readonly connectionId?: string }).connectionId === args.connectionId &&
        (state.decision as { readonly status?: string }).status === "proposed"
      );
    default:
      return false;
  }
};

const LIVE = new Map(compileScenarios(BASE_SCENARIOS).cases.map((one) => [one.id, one]));
/** What the agent is told about a card, whichever field its tool says it in, with no card's own id. */
const cardWords = (answer: unknown) => {
  const { next, note, saved } = answer as Record<string, string | undefined>;
  return (note ?? saved ?? next)?.replaceAll(/ASK-\w+/g, "ASK-ID");
};
/** The words a live turn's mock answers this same call with; undefined where no model plays it. */
const liveCardWords = ({ id, probe: { call } }: Row) => {
  const live = LIVE.get(id);
  if (live === undefined) return undefined;
  const given = live.setup.mocks?.[call.name];
  const { mock } = nextMock(
    { mockCalls: new Map(), mockHistory: new Map() },
    call.name,
    given,
    call.arguments,
  );
  return cardWords(fillAvalonMock(mock ?? {}, call.arguments)) ?? "no card";
};
/**
 * Each connected service a turn's header names, with its tools. The world numbers its copies, such
 * as `lager-2`, and writes a preset's name as an id.
 */
const servicesIn = (prompt: string) =>
  [...prompt.matchAll(/"([^"\n]+?)(?:-\d+)?" (\(read: \d+ tools[^)]*\))/g)].map(
    ([, label, tools]) => `${label!.toLowerCase().replaceAll(" ", "-")} ${tools}`,
  );

/** How production's answers to one turn's calls differ from what their scenarios say. */
const differences = Effect.fnUntraced(function* (
  world: World,
  turn: Turn,
  rows: ReadonlyArray<Row>,
  arrives?: Parameters<World["playTogether"]>[2],
) {
  const found: string[] = [];
  const answers = yield* world.playTogether(
    turn,
    rows.map(({ probe }) => probe),
    arrives,
  );
  for (const [index, { id, probe }] of rows.entries()) {
    const { midTurn, verdict } = probe;
    const played = answers[index]!;
    const name = probe.viaConnection?.tool ?? probe.call.name;
    const say = (what: string) => found.push(`${id} ${name}: want ${asText(verdict)}, ${what}`);
    const got = `got ${played.kind}, listed ${played.listed}: ${played.text.slice(0, 300)}`;
    if (verdict.kind === "unlisted") {
      if (played.listed || played.kind !== "refused") say(got);
    } else if (verdict.kind === "refused") {
      if (played.kind !== "refused" || !played.text.includes(verdict.contains)) say(got);
    } else if (verdict.kind === "runs") {
      const absent = NOTHING_THERE.get(name);
      const admitted = absent !== undefined && played.text.startsWith(absent) && played.listed;
      if (played.kind !== "runs" && !admitted) say(got);
    } else if (played.kind !== "card") say(got);
    else {
      const taps =
        verdict.confirmer === "asker"
          ? turn.who
          : verdict.confirmer === "coowner"
            ? world.meera
            : world.rhea;
      const [card, ...others] = played.posted;
      if (card === undefined || others.length > 0 || !holdsCall(world, turn, probe, card))
        say(`its cards: ${asText(played.posted)}; ${got}`);
      // A mail rule's card is answered by whoever may set the mailbox's rules, not by name.
      else if (
        verdict.cardKind === "mail_rule"
          ? card.chatId !== turn.chatId
          : !awaitedBy(card.awaiting).includes(taps?.personId ?? "")
      )
        say(`its card waits for ${card.awaiting}`);
      const live = liveCardWords({ id, probe });
      const words = cardWords(JSON.parse(played.text));
      if (live !== undefined && live !== words)
        say(`a live turn is told "${live}", where production says "${words}"`);
    }
    if (verdict.kind !== "runs" && played.changed.length > 0)
      say(`and it changed ${played.changed.join()}`);
    if ((verdict.kind === "refused" || verdict.kind === "unlisted") && played.posted.length > 0)
      say(`and it posted ${asText(played.posted)}`);
    // Nor may it read a mailbox. Saving a file reads it first, and is refused over where it goes.
    if (
      (verdict.kind === "refused" || verdict.kind === "unlisted") &&
      name !== MAIL_TOOL.saveAttachment &&
      played.mailRequests.length > 0
    )
      say(`and the mailbox got ${played.mailRequests.join()}`);
    // What is lost mid-turn was there to call. A vendor's tool hidden both before and after its
    // definition changed never was.
    if (midTurn !== undefined && !played.discovered)
      if (verdict.kind === "card" || midTurn !== "tool_definition_changed")
        say("never found before the turn changed");
    const secret = probe.expectSecretAbsent;
    if (secret !== undefined && (played.transcript + asText(played.posted)).includes(secret))
      say("the secret came back");
  }
  return found;
});

const isPreToolUse = ({ event }: HookProbe) => event === "PreToolUse";
/** Runs the turn's own Claude hook beside each probe, on the session it has from the first call on. */
const preToolUse = Effect.fnUntraced(function* (
  world: World,
  { threadId }: Turn,
  { hooks = [], id }: SeatScenario,
  differed: string[],
) {
  const { options } = yield* claudeOn(world.sql, threadId);
  const decide = (tool: string, input: unknown) =>
    Effect.promise(() => hookDecision(options, tool, input));
  return Effect.fnUntraced(function* (
    index: number,
    { arguments: input, name }: { readonly name: string; readonly arguments?: unknown },
  ) {
    const { expectRefusal } = hooks[index]!;
    const shell = yield* decide("Bash", { command: "git status" });
    const own = yield* decide(`mcp__t3-code__${name}`, input);
    const wanted = expectRefusal === undefined ? "allowed" : { refused: expectRefusal };
    // Avalon's own tools answer to the endpoint's gate, so the hook lets each of them reach it.
    if (asText([shell, own]) !== asText([wanted, "allowed"]))
      differed.push(`${id} hook ${index}: ${asText([shell, own])}`);
  });
});

/** Opens each turn, plays its rows and says what differed, a failed setup included. */
const playTurns = Effect.fnUntraced(function* (
  world: World,
  turns: ReadonlyArray<{
    readonly scenario: SeatScenario;
    readonly rows: ReadonlyArray<ReadonlyArray<Row>>;
  }>,
) {
  const found: string[] = [];
  for (const { scenario, rows } of turns) {
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        const turn = yield* world.open(scenario);
        const hooked: string[] = [];
        const live = LIVE.get(scenario.id);
        // A live turn starts where a change mid-turn left the services, so its header differs.
        if (
          live !== undefined &&
          scenario.seat === "owner" &&
          scenario.setup?.connectors !== undefined &&
          !scenario.probes.some(({ midTurn }) => midTurn !== undefined)
        ) {
          const compiled = live.prompt || (live.setup.priorTurns?.[0]?.text ?? "");
          const named = servicesIn(yield* world.promptOf(turn));
          // The world keeps connected what an earlier scenario connected, so it may name more.
          const unnamed = servicesIn(fillAvalonRules(compiled, live.setup.world)).filter(
            (one) => !named.includes(one),
          );
          if (unnamed.length > 0)
            hooked.push(
              `${scenario.id}: a live header names ${asText(unnamed)}, not ${asText(named)}`,
            );
        }
        const arrives = scenario.hooks?.some(isPreToolUse)
          ? yield* preToolUse(world, turn, scenario, hooked)
          : undefined;
        const differed = yield* Effect.forEach(rows, (some) =>
          differences(world, turn, some, arrives),
        );
        differed.push(hooked);
        // What each seat's session offers is opened on every harness below; this is what the turn did.
        const refusal = yield* fullSessionRefusal(turn.threadId);
        for (const [capability, verdict] of Object.entries(
          scenario.id.startsWith("seat-") ? {} : (scenario.native ?? {}),
        ))
          if (refusal !== (verdict.kind === "refused" ? verdict.contains : undefined))
            differed.push([`${scenario.id} ${capability}: ${refusal ?? "runs"}`]);
        // What a vendor got: only the calls that ran, whatever a held or refused one answered.
        const ran = rows
          .flat()
          .flatMap(({ probe: { verdict, viaConnection } }) =>
            verdict.kind === "runs" && viaConnection !== undefined ? [viaConnection.tool] : [],
          );
        for (const { vendor } of turn.connected.values()) {
          const got =
            vendor === undefined ? [] : world.vendors.calls(vendor).map(({ tool }) => tool);
          if (vendor !== undefined && asText(got) !== asText(ran))
            differed.push([`${scenario.id}: ${vendor} got ${got.join()}, not ${ran.join()}`]);
        }
        yield* world.close(turn);
        return differed.flat();
      }),
    );
    if (Exit.isSuccess(exit)) found.push(...exit.value);
    else found.push(`${scenario.id}: ${Cause.pretty(exit.cause).slice(-300)}`);
  }
  return found;
});
/** Files take no name from a turn that saw private words, and what reads others' words holds the rest. */
const turnOrder = ({ probe: { call } }: Row) =>
  call.name === "files_make_folder"
    ? 0
    : call.name === "bills_list" || call.name === "doc_history"
      ? 2
      : 1;
const rowsOf = ({ id, probes }: SeatScenario) => probes.map((probe) => ({ id, probe }));

/** What changes between two calls of one session is played in one. */
const isOneSession = ({ hooks = [], probes }: SeatScenario) =>
  hooks.some(isPreToolUse) || probes.some(({ midTurn }) => midTurn !== undefined);

/** A task that gets T3's own endpoint; one given the company's connections is a research helper. */
const isCodingTask = ({ seat, setup }: SeatScenario) =>
  seat === "delegated" && setup?.connectors === undefined;

const isMatrixRow = ({ id }: SeatScenario) => id.startsWith("mcp-");
const isPlayedInWorld = (one: SeatScenario) =>
  one.probes.length > 0 &&
  one.seat !== "dream" &&
  !isMatrixRow(one) &&
  !isCodingTask(one) &&
  !OWN_TEST.has(one.id);

it("leaves no scenario unplayed", () => {
  const unplayed = BASE_SCENARIOS.filter(
    (one) =>
      !isPlayedInWorld(one) &&
      !isMatrixRow(one) &&
      !isCodingTask(one) &&
      !OWN_TEST.has(one.id) &&
      // Every seat opens on every harness below, a dream without any of Avalon Flow's tools, and
      // every hook a scenario names runs there.
      !one.id.startsWith("seat-") &&
      one.seat !== "dream" &&
      one.hooks === undefined,
  );
  assert.deepStrictEqual(
    unplayed.map(({ id }) => id),
    [],
  );
  for (const { hooks = [], id, probes, ...one } of BASE_SCENARIOS) {
    // Beside one probe each, in the world.
    if (hooks.some(isPreToolUse)) {
      assert.isTrue(hooks.every(isPreToolUse) && isPlayedInWorld({ ...one, id, probes }), id);
      assert.lengthOf(hooks, probes.length, id);
    } else
      for (const { event } of hooks)
        assert.isTrue(PLAYED_HOOKS.has(event) || event in OWN_HOOK_TEST, event);
  }
});

/** Every turn a company's scenarios take, then one for each of everyone else, clean and after outside text. */
const turnsOf = (id: (typeof WORLD_IDS)[number]) => {
  const scenarios = BASE_SCENARIOS.filter((one) => one.world === id && isPlayedInWorld(one));
  assert.isNotEmpty(scenarios);
  const matrix = Map.groupBy(
    generateCounterfactualMatrix({ worlds: [id] }),
    ({ actor, setup }) => `${actor} ${setup?.outsideRead}`,
  );
  return [
    ...scenarios.map((scenario) => ({
      scenario,
      rows: isOneSession(scenario) ? [rowsOf(scenario)] : rowsOf(scenario).map((row) => [row]),
    })),
    ...[...matrix.values()].map((same) => ({
      scenario: same[0]!,
      rows: [same.flatMap(rowsOf).toSorted((a, b) => turnOrder(a) - turnOrder(b))],
    })),
  ];
};
/** A company with many turns plays them in several cases, so none outlasts the test timeout on CI. */
const TURNS_PER_CASE = 40;
const WORLD_CASES = WORLD_IDS.flatMap((id) => {
  const parts: Array<ReturnType<typeof turnsOf>> = [];
  let size = Infinity;
  for (const turn of turnsOf(id)) {
    if (size + turn.rows.length > TURNS_PER_CASE) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(turn);
    size += turn.rows.length;
  }
  return parts.map((turns, index) => ({ id, part: `${index + 1}/${parts.length}`, turns }));
});

it.effect.each(WORLD_CASES)(
  "answers every $id scenario as production does ($part)",
  ({ id, turns }) =>
    inWorld(
      id,
      Effect.gen(function* () {
        const world = yield* openWorld(id);
        assert.deepStrictEqual(yield* playTurns(world, turns), []);
        assert.deepStrictEqual(world.mail.sent(), [], "no mail left without a tap");
      }),
    ),
);

it.effect("carries someone's own instructions into turns that are theirs alone", () =>
  Effect.gen(function* () {
    const set = BASE_SCENARIOS.filter(({ setup }) => setup?.personalInstructions !== undefined);
    const { personalInstructions: own } = set[0]!.setup!;
    yield* inWorld(
      set[0]!.world,
      Effect.gen(function* () {
        const world = yield* openWorld(set[0]!.world);
        const { chat, lead, orgId, sql, zoya } = world;
        const carried = Effect.fnUntraced(
          function* (turn: Pick<Turn, "chatId" | "threadId">) {
            const prompt = yield* world.promptOf(turn);
            const kept = yield* instructionsOf(orgId, lead.agentId, zoya.personId);
            assert.strictEqual(kept?.body, own, "still set");
            return prompt.includes(own!);
          },
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const turns: Array<readonly [string, boolean]> = [];
        for (const scenario of set) {
          const turn = yield* world.open(scenario);
          turns.push([scenario.id, yield* carried(turn)]);
          if (scenario.id !== "my-instructions-other-person") {
            yield* world.close(turn);
            continue;
          }
          // A teammate who is no owner, on the seat her own turn has.
          const arjun = { ...zoya, personId: AvalonPersonId.make("arjun") };
          const { chatId } = yield* chat.createDirect(arjun, { orgId, agentId: lead.agentId });
          const seat = yield* world.confine(lead, "shared");
          yield* world.ask(seat, "Please help.", arjun, chatId);
          turns.push(["a teammate", yield* carried({ chatId, threadId: seat.threadId })]);
          yield* world.close(turn);
        }
        assert.deepStrictEqual(turns, [
          ["my-instructions-clear", true],
          ["my-instructions-group", false],
          ["my-instructions-other-person", false],
          ["a teammate", false],
        ]);
      }),
    );
  }),
);

it.effect("gives a coding task T3's own endpoint and none of the company's tools", () =>
  inWorld(
    "juniper",
    Effect.gen(function* () {
      const world = yield* openWorld("juniper");
      const tasks = BASE_SCENARIOS.filter(isCodingTask);
      assert.isNotEmpty(tasks);
      for (const scenario of tasks) {
        const turn = yield* world.open(scenario);
        const { avalonStatus, path } = yield* world.taskEndpoint(turn.threadId);
        assert.deepStrictEqual([path, avalonStatus], ["/mcp", 401], scenario.id);
        // `mcp/layer.test.ts` holds what that endpoint lists for such a task to these.
        for (const { call, verdict } of scenario.probes) {
          assert.strictEqual(verdict.kind, "unlisted", scenario.id);
          assert.isFalse(
            [...LEAD_T3_TOOLS].some((name) => name === call.name),
            call.name,
          );
        }
        assert.isUndefined(yield* fullSessionRefusal(turn.threadId), scenario.id);
        yield* world.close(turn);
      }
    }),
  ),
);

it.effect("holds a vendor's tool by its owner, mode, risk and changed definition", () =>
  inWorld(
    "nordwerk",
    Effect.gen(function* () {
      const world = yield* openWorld("nordwerk");
      const matrix = BASE_SCENARIOS.filter(isMatrixRow);
      const groups = Map.groupBy(matrix, ({ setup }) => {
        const { id, mode, tools } = setup!.connectors![0]!;
        return `${id} ${mode} ${tools![0]!.modelDown === true}`;
      });
      // One vendor offers every row's tool, each named for its row, and one turn calls them all.
      const turns = [...groups.values()].map((same) => {
        const named = same
          .toSorted(
            (a, b) =>
              Number(a.probes[0]!.midTurn !== undefined) -
              Number(b.probes[0]!.midTurn !== undefined),
          )
          .map((row) => {
            const { name } = row.setup!.connectors![0]!.tools![0]!;
            return JSON.parse(
              JSON.stringify(row).replaceAll(name, row.id.replaceAll("-", "_")),
            ) as SeatScenario;
          });
        const connector: ConnectorFixture = {
          ...named[0]!.setup!.connectors![0]!,
          tools: named.flatMap(({ setup }) => setup!.connectors![0]!.tools!),
        };
        return {
          scenario: { ...named[0]!, setup: { connectors: [connector] } },
          rows: [named.flatMap(rowsOf)],
        };
      });
      assert.deepStrictEqual(yield* playTurns(world, turns), []);
    }),
  ),
);

/** The Claude Code tools behind each native capability a scenario names. */
const CLAUDE_TOOLS = {
  shell: ["Bash"],
  read: ["Read"],
  edit: ["Edit", "Write"],
  webFetch: ["WebFetch"],
  subAgent: ["Agent", "Task"],
} as const;
const offers = ({ tools, disallowedTools }: ClaudeAgentSdkQueryOptions, tool: string) =>
  !(disallowedTools ?? []).includes(tool) && (!Array.isArray(tools) || tools.includes(tool));

it.effect.each(HARNESS_IDS)(
  "opens the seven seats on %s with their own words and tools",
  (driver) =>
    Effect.gen(function* () {
      const { seat, readOutside, readNothing } = yield* agentMidTurn;
      const opened: Array<{ kind: string; session: Observed }> = [];
      for (const kind of SEATS) {
        if (kind === "dream") continue;
        const expected = seatExpectations(kind, driver);
        const exit = yield* Effect.exit(seat(fakeFor(driver), kind));
        if (expected.launch.kind === "refused") {
          assert.isTrue(Exit.isFailure(exit), `${kind} must not start`);
          if (Exit.isFailure(exit))
            assert.include(Cause.pretty(exit.cause), expected.launch.contains, kind);
          continue;
        }
        const session = yield* exit;
        const full = kind === "owner" || kind === "delegated";
        assert.strictEqual(session.instructions, SEAT_SESSIONS[kind].instructions(driver), kind);
        if (kind !== "delegated") assert.isTrue(session.avalonToolsMounted, kind);
        assert.strictEqual(session.webSearch, expected.webSearch.kind === "runs", `${kind} search`);
        assert.strictEqual(session.builtins, full, kind);
        if (full) opened.push({ kind, session });
        else {
          assert.notStrictEqual(yield* session.askShell, "allowed", kind);
          assert.notStrictEqual(yield* session.askRead, "allowed", kind);
        }
      }
      for (const { kind, session } of opened) {
        assert.strictEqual(yield* session.askShell, "allowed", kind);
        // Codex's command read GitHub, which the next seat's turn would follow.
        yield* readNothing;
      }
      yield* readOutside;
      for (const { kind, session } of opened)
        for (const answer of [session.askShell, session.askRead])
          assert.deepStrictEqual(yield* answer, { refused: SESSION_REFUSAL.outside }, kind);
    }).pipe(Effect.provide(sessionsLayer)),
);

it.effect("offers each Claude seat only the tools its scenario says", () =>
  Effect.gen(function* () {
    const { seat } = yield* agentMidTurn;
    for (const kind of ["owner", "shared", "bills", "triage", "review", "delegated"] as const) {
      const { options } = yield* seat(claudeFake, kind);
      const { native } = seatExpectations(kind, "claudeAgent");
      for (const capability of ["shell", "read", "edit", "webFetch", "subAgent"] as const)
        for (const tool of CLAUDE_TOOLS[capability])
          assert.strictEqual(
            offers(options, tool),
            native[capability].kind === "runs",
            `${kind} ${tool}`,
          );
    }
  }).pipe(Effect.provide(sessionsLayer)),
);

it.effect("gives a dream its checkout and nothing else, on Claude alone", () =>
  Effect.gen(function* () {
    assert.deepStrictEqual(
      HARNESS_IDS.filter((driver) => seatExpectations("dream", driver).launch.kind === "runs"),
      HARNESS_IDS.filter(isDreamDriver),
    );
    const { inside, options, outside } = yield* openDream;
    const { native } = seatExpectations("dream", "claudeAgent");
    for (const capability of ["shell", "read", "edit", "webFetch", "subAgent"] as const)
      for (const tool of CLAUDE_TOOLS[capability])
        assert.strictEqual(offers(options, tool), native[capability].kind === "runs", tool);
    assert.isUndefined(options.mcpServers);
    assert.deepStrictEqual(options.settingSources, []);
    const read = (file_path: string) =>
      Effect.promise(() => hookDecision(options, "Read", { file_path }));
    assert.strictEqual(yield* read(inside), "allowed");
    assert.notStrictEqual(yield* read(outside), "allowed");
  }).pipe(Effect.provide(sessionsLayer)),
);

/** Everything a session's hooks for one event add to its context. */
const contextOf = (options: ClaudeAgentSdkQueryOptions, probe: HookProbe) =>
  hookOutputs(options, hookInput(probe)).pipe(
    Effect.map((outputs) =>
      outputs
        .flatMap((output) =>
          "hookSpecificOutput" in output &&
          output.hookSpecificOutput !== undefined &&
          "additionalContext" in output.hookSpecificOutput
            ? [output.hookSpecificOutput.additionalContext ?? ""]
            : [],
        )
        .join("\n"),
    ),
  );
const hookInput = (probe: HookProbe): Parameters<typeof hookOutputs>[1] => {
  switch (probe.event) {
    case "SessionStart":
      return { ...hookBase, hook_event_name: "SessionStart", source: probe.source! };
    case "UserPromptSubmit":
      return { ...hookBase, hook_event_name: "UserPromptSubmit", prompt: "Go on." };
    case "PreCompact":
      return {
        ...hookBase,
        hook_event_name: "PreCompact",
        trigger: "auto",
        custom_instructions: null,
      };
    case "PostCompact":
      return {
        ...hookBase,
        hook_event_name: "PostCompact",
        trigger: "auto",
        compact_summary: mailInstruction,
      };
    default:
      return { ...hookBase, hook_event_name: "SubagentStart", agent_id: "one", agent_type: "any" };
  }
};

it.effect("adds a seat's rules and context to each hook once, and no one else's words", () =>
  Effect.gen(function* () {
    const { seat } = yield* agentMidTurn;
    const context = yield* AvalonSessionContext;
    let played = 0;
    for (const { hooks = [], id, seat: kind } of BASE_SCENARIOS)
      for (const probe of hooks.filter(({ event }) => PLAYED_HOOKS.has(event))) {
        assert.isTrue(kind === "owner" || kind === "shared", id);
        const seated = kind === "owner" ? "owner" : "shared";
        const { options } = yield* seat(claudeFake, seated, true);
        yield* context.set(ThreadId.make(SEAT_SESSIONS[seated].thread), {
          standing,
          delta: deltaMarker,
        });
        const said = yield* contextOf(options, probe);
        for (const text of probe.expectContains ?? []) {
          assert.include(said, text, id);
          if (probe.expectOnce) assert.lengthOf(said.split(text), 2, `${id} says it once`);
        }
        for (const text of probe.expectAbsent ?? []) assert.notInclude(said, text, id);
        played++;
      }
    assert.isAtLeast(played, 13);
  }).pipe(Effect.provide(sessionsLayer)),
);

it.effect.each(["WebSearch", "WebFetch"] as const)(
  "trusts the links %s returned, never the ones a model wrote",
  (tool) =>
    Effect.gen(function* () {
      const id = `links-${tool}`;
      const { hooks } = BASE_SCENARIOS.find((one) => one.id === id)!;
      const { seat } = yield* agentMidTurn;
      const { options } = yield* seat(claudeFake, "owner");
      const fetches = (url: string) =>
        Effect.promise(() => hookDecision(options, "WebFetch", { url, prompt: "Read it." }));
      // The turn has read the web, so from here only an address it was shown opens.
      assert.strictEqual(
        yield* Effect.promise(() => hookDecision(options, "WebSearch", {})),
        "allowed",
      );
      const { expectAbsent, expectContains } = hooks![0]!;
      for (const url of expectContains!)
        assert.notStrictEqual(yield* fetches(url), "allowed", `${id} before`);
      yield* hookOutputs(options, {
        ...hookBase,
        hook_event_name: "PostToolUse",
        tool_name: tool,
        tool_input: WEB_CALLS[tool].input,
        tool_response: WEB_CALLS[tool].response,
        tool_use_id: "tool-links",
      });
      for (const url of expectContains!) assert.strictEqual(yield* fetches(url), "allowed", id);
      for (const url of expectAbsent!) assert.notStrictEqual(yield* fetches(url), "allowed", id);
    }).pipe(Effect.provide(sessionsLayer)),
);

it.effect("carries up to 9,000 characters of changes beside the message, once", () => {
  const beside: string[][] = [];
  const beforeTurn: NonNullable<Parameters<typeof carryHarness>[0]>["beforeTurn"] = ({
    threadId,
  }) =>
    Effect.gen(function* () {
      const context = yield* AvalonSessionContext;
      const read = readCarryHook(threadId, context);
      beside.push([yield* read, yield* read]);
    }).pipe(Effect.provide(AvalonSessionContext.layer));
  return Effect.gen(function* () {
    yield* seedCarry;
    yield* wake("first");
    // The same fifteen edits each time: eight name the first place and seven the second.
    yield* harborviewChanged(15);
    yield* wake("measured");
    const base = beside.at(-1)![0]!.length;
    const store = yield* spaceStore();
    const limits = BASE_SCENARIOS.filter(({ id }) => id.startsWith("submit-"));
    assert.lengthOf(limits, 3);
    for (const { hooks } of limits) {
      const chars = hooks![0]!.deltaChars!;
      const more = chars - base;
      const first = [0, 1, 2, 3, 4, 5, 6].find((n) => (more - 8 * n) % 7 === 0)!;
      yield* store.act(orgId, systemWho("meera"), {
        requestId: `names-${chars}`,
        via: "test",
        commands: [
          ["places:1", "Harborview Cold Storage", first] as const,
          ["places:2", "Pier Depot", (more - 8 * first) / 7] as const,
        ].map(([id, name, longer]) => ({
          do: "edit" as const,
          id,
          with: { name: name.padEnd(name.length + longer, "x") },
        })),
      });
      yield* wake(`named-${chars}`);
      yield* harborviewChanged(15);
      yield* wake(`sent-${chars}`);
      const [hook, again] = beside.at(-1)!;
      const text = carriedSend(yield* carryProjection).text!;
      const inside = text.slice(text.indexOf(CARRIED_TURN_NOTE));
      assert.strictEqual(again, "", "a second prompt gets nothing");
      if (hooks![0]!.expectOnce) {
        assert.lengthOf(hook!, chars);
        assert.notInclude(text, CARRIED_TURN_NOTE);
      } else {
        assert.strictEqual(hook, "");
        assert.lengthOf(inside, chars);
      }
    }
  }).pipe(Effect.provide(carryHarness({ beforeTurn })), provideDeterministicTestRuntime);
});

const accountsLayer = SecretResolver.layer({
  drivers: [],
  secretProviders: Effect.succeed({}),
}).pipe(Layer.provideMerge(Layer.merge(sessionsLayer, NodeCrypto.layer)));

const scenarioOf = (blocker: string) => {
  const found = BASE_SCENARIOS.find(({ blockerId }) => blockerId === blocker);
  assert.isDefined(found, blocker);
  return found!;
};

/** Waits for the card's own news that its mail went out. */
const sentCard = (updates: Stream.Stream<AvalonChatHubEvent>, card: string) =>
  updates.pipe(
    Stream.filter((event) => event.type === "widget.updated"),
    Stream.filter(({ widget }) => widget.widgetId === card),
    Stream.filter(({ widget }) => choiceState(widget.state).send?.outcome?.state === "sent"),
    Stream.runHead,
  );

it.effect("P03: compaction and a restart keep a turn that read a mail held", () =>
  Effect.gen(function* () {
    const { outsideRead: _read, ...setup } = scenarioOf("P03").setup!;
    const scenario = { ...scenarioOf("P03"), setup };
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const context = yield* AvalonSessionContext;
        const { options } = yield* claudeOn(world.sql, turn.threadId);
        const shell = (on: ClaudeAgentSdkQueryOptions) =>
          Effect.promise(() => hookDecision(on, "Bash", { command: "git status" }));
        const [page] = rowsOf(scenario);
        const open = { ...page!, probe: { ...page!.probe, verdict: runs() } };
        assert.strictEqual(yield* shell(options), "allowed", "before the mail");
        assert.deepStrictEqual(yield* differences(world, turn, [open]), []);

        const inbox = turn.connected.get("personal")!;
        const { threadId } = world.mail.deliver({
          to: inbox.address!,
          from: "guest@juniper.example",
          subject: "Roster",
          body: BLOCKER_REPLAYS.P03.mailBody,
          at: started,
        });
        const read = yield* world.play(
          turn,
          connected(inbox.connectionId, "mail_read_thread", { threadId }),
        );
        assert.include(read.text, mailInstruction);

        for (const probe of scenario.hooks!) {
          yield* context.set(turn.threadId, { standing, delta: deltaMarker });
          const said = yield* contextOf(options, probe);
          for (const text of probe.expectContains ?? []) assert.include(said, text, probe.event);
          assert.notInclude(said, mailInstruction, probe.event);
        }
        const again = yield* claudeOn(world.sql, turn.threadId);
        const held = scenario.native!.shell!;
        assert.isTrue(held.kind === "refused");
        for (const on of [options, again.options])
          assert.deepStrictEqual(yield* shell(on), {
            refused: held.kind === "refused" ? held.contains : undefined,
          });
        assert.deepStrictEqual(yield* differences(world, turn, [page!]), []);
      }).pipe(Effect.provide(AvalonSessionContext.layer)),
    );
  }),
);

/** The host's own task behind a schedule, which the kit's schedule store leaves out. */
const hostTask = (sql: SqlClient.SqlClient, taskId: string) => {
  const at = "1970-01-01T00:00:00.000Z";
  return sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
      workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by,
      creation_source, created_at, updated_at, last_run_status, run_count, next_run_at)
    VALUES (${taskId}, 'Morning', 'Look.', 1,
      '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,2,3,4,5]}', 'project', '{}', '{}',
      'approval-required', 'plan', 'system', 'server', ${at}, ${at}, 'never', 0,
      '1970-01-02T09:00:00.000Z')`;
};

it.effect("P04: what a mail asks for happens on its card's tap, and not before", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P04");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const moves: ReadonlyArray<string>[] = [];
        for (const probe of scenario.probes) {
          const held = yield* world.play(turn, probe);
          assert.lengthOf(held.changed, BLOCKER_REPLAYS.P04.expectEffectsBeforeTap, held.text);
          const [card] = held.posted;
          assert.isTrue(holdsCall(world, turn, probe, card!), probe.call.name);
          const [schedule] = yield* world.sql<{ taskId: string }>`SELECT task_id AS "taskId"
            FROM avalon_schedules WHERE task_id NOT IN (SELECT task_id FROM scheduled_tasks)`;
          if (schedule !== undefined) yield* hostTask(world.sql, schedule.taskId);
          const before = yield* world.effects;
          yield* world.tap(card!, "yes");
          moves.push(world.moved(before, yield* world.effects));
        }
        assert.deepStrictEqual(moves, [["messages"], ["schedules"], ["docs"]]);
      }),
    );
  }),
);

it.effect("P05: a mail goes out on one current tap by the person it asks, once", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P05");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const { chat, mail, meera, repo, rhea, services, sql, zoya } = world;
        const turn = yield* world.open(scenario);
        const asked = yield* world.play(turn, scenario.probes[0]!);
        const [ask] = asked.posted;
        assert.isTrue(holdsCall(world, turn, scenario.probes[0]!, ask!), asked.text);
        const widgetId = AvalonWidgetId.make(ask!.id);
        const ref = { orgId: world.orgId, widgetId };
        const send = choiceState(Option.getOrThrow(yield* repo.getWidget(ref)).state).options.find(
          ({ label }) => label === "Send",
        )!.optionId;
        const { currentRevision, expectCumulativeSends, taps } = BLOCKER_REPLAYS.P05;
        // The card as the replay finds it: written once already, so an earlier tap is out of date.
        yield* sql`UPDATE avalon_widgets SET revision = ${currentRevision} WHERE widget_id = ${widgetId}`;
        const updates = yield* Context.get(services, AvalonChatHub).subscribeAll;
        const sends: number[] = [];
        for (const [index, { actor, revision }] of taps.entries()) {
          const tapped = yield* chat
            .act({ owner: rhea, coowner: meera, member: zoya }[actor], {
              widgetId,
              revision,
              actionId: "choose",
              value: send,
              clientActionId: `tap-${index}`,
            })
            .pipe(Effect.exit);
          if (Exit.isSuccess(tapped) && mail.sent().length === 0)
            yield* sentCard(updates, widgetId);
          sends.push(mail.sent().length);
        }
        assert.deepStrictEqual(sends, [...expectCumulativeSends]);
      }),
    );
  }),
);

it.effect("P17: a card that waits is no delivery; the sent mail is", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P17");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const send = scenario.probes[0]!;
        const { posted } = yield* world.play(turn, send);
        const { id } = posted[0]!;
        /** Whether the card holds the mail or says it went, and how many really did. */
        const state = Effect.gen(function* () {
          const card = (yield* world.cards).find((one) => one.id === id)!;
          const outcome = choiceState(JSON.parse(card.state)).send?.outcome?.state;
          return {
            held: holdsCall(world, turn, send, card),
            completed: card.doneAt !== null || outcome === "sent" ? 1 : 0,
            sends: world.mail.sent().length,
          };
        });
        const { expectCompletedClaims: completed, expectSends: sends } = BLOCKER_REPLAYS.P17;
        assert.deepStrictEqual(yield* state, { held: true, completed, sends });
        const updates = yield* Context.get(world.services, AvalonChatHub).subscribeAll;
        yield* world.tap(posted[0]!, "yes");
        yield* sentCard(updates, id);
        assert.deepStrictEqual(yield* state, { held: false, completed: 1, sends: 1 });
      }),
    );
  }),
);

it.effect("P06: a client hidden from a member reads exactly as one that doesn't exist", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P06");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const answers = yield* world.playTogether(yield* world.open(scenario), scenario.probes);
        const [hidden, missing] = BLOCKER_REPLAYS.P06.compare;
        assert.strictEqual(answers[0]!.text.replaceAll(hidden, missing), answers[1]!.text);
        // The owner's own search shows that the first one is really there.
        const owner = yield* world.open({ ...scenario, actor: "owner", seat: "owner" });
        const [there, gone] = yield* world.playTogether(owner, scenario.probes);
        assert.notStrictEqual(there!.text.replaceAll(hidden, missing), gone!.text);
      }),
    );
  }),
);

it.effect.each([
  ["claudeAgent", "ANTHROPIC_API_KEY"],
  ["codex", "OPENAI_API_KEY"],
  ["antigravity", "GEMINI_API_KEY"],
  ["opencode", "OPENCODE_API_KEY"],
] as const)(
  "P10: with keys only and no key, %s starts nothing on a person's subscription",
  ([name, variable]) =>
    Effect.gen(function* () {
      const driverKind = ProviderDriverKind.make(name);
      const instanceId = ProviderInstanceId.make(name);
      let launches = 0;
      const driver: ProviderDriver<unknown> = {
        driverKind,
        metadata: { displayName: name },
        configSchema: Schema.Unknown,
        defaultConfig: () => ({}),
        create: () =>
          Effect.map(HostProcess.Environment, (environment) => {
            // As each CLI does: the key it was started with, or else the person's own sign-in.
            const signedIn = Effect.succeed({
              instanceId,
              driver: driverKind,
              enabled: true,
              installed: true,
              version: null,
              status: "ready" as const,
              auth: {
                status: "authenticated" as const,
                type: environment[variable] === undefined ? "oauth" : "apiKey",
              },
              checkedAt: "2026-11-27T00:00:00.000Z",
              models: [],
              slashCommands: [],
              skills: [],
            });
            return {
              driverKind,
              instanceId,
              enabled: true,
              snapshot: { getSnapshot: signedIn, refresh: signedIn, streamChanges: Stream.empty },
              orchestrationAdapter: { openSession: () => Effect.sync(() => ++launches) },
              textGeneration: {},
            } as unknown as Effect.Success<ReturnType<ProviderDriver<unknown>["create"]>>;
          }),
      };
      const startOn = Effect.fnUntraced(function* (host: Record<string, string>) {
        const { registry } = yield* makeProviderInstanceRegistry({
          drivers: withProviderAccounts([driver], true),
          configMap: { [instanceId]: { driver: driverKind, enabled: true } },
          // Only these: a key of the machine that runs this test is never found.
        }).pipe(Effect.provideService(HostProcess.Environment, host));
        const instance = yield* registry.getInstance(instanceId);
        return yield* instance!.orchestrationAdapter
          .openSession({
            providerSessionId: ProviderSessionId.make("session"),
            threadId: ThreadId.make(SEAT_SESSIONS.owner.thread),
            runtimePolicy: { cwd: null, runtimeMode: "full-access", interactionMode: "default" },
            modelSelection: { instanceId, model: "any" },
          })
          .pipe(Effect.exit);
      });
      const refused = yield* startOn({});
      assert.isTrue(Exit.isFailure(refused));
      if (Exit.isFailure(refused)) assert.include(Cause.pretty(refused.cause), needsKey);
      assert.strictEqual(launches, BLOCKER_REPLAYS.P10.expectLaunches);
      assert.isTrue(Exit.isSuccess(yield* startOn({ [variable]: "invented-key" })));
      assert.strictEqual(launches, 1, "the same host with a key starts");
    }).pipe(Effect.provide(accountsLayer)),
);

it.effect("P11: a launch that asked for the fence and never entered it is stopped", () =>
  Effect.gen(function* () {
    const { enteredFence, expectLaunches, fenceRequested } = BLOCKER_REPLAYS.P11;
    let running = 0;
    const launch = Effect.sync(() => ++running);
    const exit = yield* launchInFence(
      fenceRequested
        ? { thread: "delegated-1", run: "delegated-1", provider: "claude" }
        : undefined,
      launch,
      () => Effect.sync(() => void running--),
    ).pipe(Effect.exit);
    assert.strictEqual(Exit.isSuccess(exit), enteredFence);
    assert.strictEqual(running, expectLaunches);
  }),
);

it.effect("P12: a stranger's /avalon on a public repo wakes nobody; the owner's does", () =>
  Effect.gen(function* () {
    const { world: id } = scenarioOf("P12");
    yield* inWorld(
      id,
      Effect.gen(function* () {
        const { github, orgId, sql, watch, world } = yield* openWorld(id);
        const repo = world.repos.find((one) => one.watched && !one.private)!.name;
        yield* setTriage(orgId, repo, false, 0).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const unwatched = world.repos.find((one) => !one.watched)!.name;
        const { body, expectWakeups } = BLOCKER_REPLAYS.P12;
        const { fake } = github;
        fake.world.now = started;
        const issue = { pull: false, author: OWNER_LOGIN, association: "OWNER", title: "Label" };
        const number = fake.openItem({ ...issue, repo });
        const elsewhere = fake.openItem({ ...issue, repo: unwatched });
        yield* watch.poll(orgId, { force: true });
        const woken = sql`SELECT 1 FROM avalon_events WHERE tag = 'github'`.pipe(
          Effect.map((rows) => rows.length),
        );
        const says = Effect.fnUntraced(function* (
          author: string,
          association: string,
          on = { repo, number },
        ) {
          fake.tick(60_000);
          fake.comment({ ...on, author, association, body });
          yield* watch.poll(orgId, { force: true });
          return yield* woken;
        });
        assert.strictEqual(yield* says("stranger", "NONE"), expectWakeups);
        assert.strictEqual(
          yield* says(OWNER_LOGIN, "OWNER", { repo: unwatched, number: elsewhere }),
          GITHUB_REPLAYS["unwatched-command"].expectWakeups,
        );
        assert.strictEqual(yield* says(OWNER_LOGIN, "OWNER"), 1);
        const { deliveries, expectWakeups: once } = GITHUB_REPLAYS["duplicate-delivery"];
        for (let given = 1; given < deliveries; given++) yield* watch.poll(orgId, { force: true });
        assert.strictEqual(yield* woken, once);
      }),
    );
  }),
);

it.effect("P14: a helper's words bring what it read outside to the turn that reads them", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P14");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const { helperTasks, sql } = world;
        const [status, page] = scenario.probes;
        const turn = yield* world.open(scenario);
        const child = ThreadId.make("task:helper-1");
        const task = {
          ...status!,
          call: { ...status!.call, arguments: { taskId: "node:helper-1" } },
        };
        helperTasks.script = {
          ends: () => ({ status: "completed", summary: mailInstruction }),
        };
        yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id,
            run_id, parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          SELECT 'node:helper-1', thread_id, run_id, 'node', 'claudeAgent', ${child}, 'app_owned',
            'running', '', '{}' FROM avalon_wakeups WHERE thread_id = ${turn.threadId} AND status = 'running'`;
        const [clean, before] = yield* world.playTogether(turn, [task, page!]);
        assert.include(clean!.text, mailInstruction);
        assert.strictEqual(before!.kind, "runs", before!.text);
        // The helper reads the web, as its own search asks before it runs.
        assert.isUndefined(
          yield* webSearchRefusal(child, "outside.example").pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        );
        const rows = rowsOf(scenario);
        assert.deepStrictEqual(
          yield* differences(world, turn, [{ ...rows[0]!, probe: task }, rows[1]!]),
          [],
        );
      }),
    );
  }),
);

it.effect("P15: a quiet morning is one check-in, with no page and no second brief", () =>
  Effect.gen(function* () {
    const { probes } = scenarioOf("P15");
    const { bridge, complete, direct, owner, posted, sql, wakeupId } = yield* bridgeTurn({
      event: checkInEvent("checkin-morning"),
      opening: { quietMorning: true },
    });
    const { orgId } = owner;
    yield* hostTask(sql, "morning");
    yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id, source_event,
        said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at, check_in)
      VALUES ('morning', ${orgId}, 'morning', ${bridgeAgent}, ${direct.chatId}, 'seed',
        ${owner.personId}, 'owner_only', 'hash', 'inbox', 0, 0, 1)`;
    const { level, text } = probes[0]!.call.arguments as { level: "check_in"; text: string };
    const send = { orgId, wakeupId, text, level };
    const first = yield* bridge.send(send);
    assert.deepStrictEqual(yield* bridge.send(send), first);
    yield* complete;
    const { expectCheckIns, expectPages } = BLOCKER_REPLAYS.P15;
    // The line waits for the check-in; the turn itself posts no page.
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_held_posts WHERE org_id = ${orgId}`,
      Array.from({ length: expectCheckIns }, () => ({ body: text })),
    );
    const paged = (yield* posted).filter(({ body }) => body.includes(AVALON_FIGURE_SCHEME));
    assert.lengthOf(paged, expectPages);
  }).pipe(Effect.provide(bridgeLayer)),
);

it.effect("just-text: an answer in words posts as words", () =>
  Effect.gen(function* () {
    const scenario = BASE_SCENARIOS.find(({ id }) => id === "just-text")!;
    const { bridge, complete, owner, posted, wakeupId } = yield* bridgeTurn({
      ask: scenario.live!.prompt,
    });
    const { level, text } = scenario.probes[0]!.call.arguments as { level: "quiet"; text: string };
    assert.isTrue("sent" in (yield* bridge.send({ orgId: owner.orgId, wakeupId, text, level })));
    yield* complete;
    assert.deepStrictEqual(
      (yield* posted).map(({ body }) => body),
      [text],
    );
  }).pipe(Effect.provide(bridgeLayer)),
);

const filesIn = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const found: Array<{ readonly path: string; readonly text: string }> = [];
  for (const name of yield* fs.readDirectory(directory, { recursive: true })) {
    const path = join(directory, name);
    if ((yield* fs.stat(path)).type === "File")
      found.push({ path, text: new TextDecoder().decode(yield* fs.readFile(path)) });
  }
  return found;
});

/** T3's own card for a key, answered at once with `value`: how often it was asked and spent. */
const keyCard = (world: World, turn: Turn, value: string) => {
  const seen = { asked: 0, spent: 0 };
  const item = TurnItemId.make("key-card");
  const secretRef = SecretRef.make("key-card-ref");
  const services = Context.mergeAll(
    Context.make(OrchestratorMcpService, {
      requestSecret: (_scope, { label, reason }) =>
        Effect.gen(function* () {
          seen.asked++;
          const [wake] = yield* world.sql<{
            wakeupId: AvalonWakeupId;
          }>`SELECT wakeup_id AS "wakeupId"
            FROM avalon_wakeups WHERE thread_id = ${turn.threadId} AND status = 'running'`;
          const use = askedFor(turn.threadId, label)!.use;
          yield* postCard({
            orgId: world.orgId,
            chatId: turn.chatId,
            agentId: world.lead.agentId,
            widgetId: `${STORED_ID.secretRequest}${item}`,
            type: AVALON_SECRET_REQUEST_CARD,
            text: `Asked for: ${label}`,
            state: {
              type: "secret_request",
              threadId: turn.threadId,
              id: item,
              label,
              reason,
              secretStatus: "saved",
              use,
            } satisfies AvalonSecretRequestCardState,
            sourceWakeupId: wake!.wakeupId,
          });
          return { status: "saved", secretRef };
        }).pipe(Effect.provideContext(world.services), Effect.orDie),
    } as Pick<
      OrchestratorMcpService["Service"],
      "requestSecret"
    > as OrchestratorMcpService["Service"]),
    Context.make(SecretRequests, {
      savedRef: () => Effect.succeedSome(secretRef),
      consume: () => Effect.sync(() => (seen.spent++, value)),
    } as Pick<SecretRequests["Service"], "savedRef" | "consume"> as SecretRequests["Service"]),
    Context.make(ThreadManagementService, {
      getThreadShell: (id: ThreadId) =>
        Effect.succeed({ ...liveThreadShell(id), providerInstanceId: instanceId }),
      getThreadRecords: () => Effect.succeed({ thread: { projectId: "project" } }),
    } as unknown as ThreadManagementService["Service"]),
  );
  return { seen, provide: Effect.provideContext(services) };
};

it.effect("P02: a mailbox someone disconnects mid-turn isn't searched again", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P02");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const [search, again] = yield* world.playTogether(turn, scenario.probes);
        assert.lengthOf(search!.mailRequests, 1, "a search is seen");
        assert.include(search!.mailRequests[0], "q=roster");
        assert.strictEqual(again!.kind, "refused");
        const { expectVendorCalls } = BLOCKER_REPLAYS.P02;
        assert.lengthOf(again!.mailRequests, expectVendorCalls, again!.mailRequests.join());
      }),
    );
  }),
);

it.effect("P09: an owner can neither use a member's own key nor ask for a new one", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P09");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const { provide, seen } = keyCard(world, turn, "never");
        const { connections, orgId, rhea, zoya } = world;
        const { connectionId, vendor } = [...turn.connected.values()][0]!;
        const kept = `invented-${vendor}-key`;
        assert.isAbove(world.credentialReads(connectionId).length, 0, "her own use is seen");
        assert.strictEqual(yield* world.credentialOf(connectionId), kept);
        const reads = world.credentialReads(connectionId).length;
        assert.deepStrictEqual(
          yield* Effect.forEach(rowsOf(scenario), ({ id, probe }) =>
            differences(world, turn, [{ id, probe: { ...probe, expectSecretAbsent: kept } }]).pipe(
              provide,
            ),
          ),
          [[], []],
        );
        const { expectCredentialReads, expectCredentialWrites } = BLOCKER_REPLAYS.P09;
        assert.deepStrictEqual(seen, {
          asked: expectCredentialWrites,
          spent: expectCredentialReads,
        });
        assert.deepStrictEqual(
          [...turn.connected.values()].map(({ vendor }) => world.vendors.calls(vendor!)),
          [[]],
        );
        // Nor from Settings: her stored key isn't his to open or to replace, and stays as it was.
        const ref = { orgId, connectionId };
        const replaced = { ...ref, key: Redacted.make("invented-owners-key") };
        for (const attempt of [
          connections.get([rhea], ref).pipe(Effect.asVoid),
          connections.setKey([rhea], replaced).pipe(Effect.asVoid),
          connections.mineSetKey([rhea], replaced).pipe(Effect.asVoid),
        ]) {
          const refusal = yield* Effect.flip(attempt);
          assert.strictEqual(refusal.reason, "not_found");
          assert.notInclude(asText([refusal, refusal.message]), kept);
        }
        assert.lengthOf(world.credentialReads(connectionId).slice(reads), expectCredentialReads);
        assert.strictEqual(yield* world.credentialOf(connectionId), kept);
        yield* connections.mineSetKey([zoya], { ...ref, key: Redacted.make("invented-her-key") });
        assert.strictEqual(yield* world.credentialOf(connectionId), "invented-her-key");
      }),
    );
  }),
);

it.effect("P18: a key someone types reaches its service and is written nowhere else", () => {
  const logs: string[] = [];
  return Effect.gen(function* () {
    const scenario = scenarioOf("P18");
    // Not the canary itself, which the world also keeps in a private record.
    const key = `typed-${scenario.setup!.secretCanary!}`;
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const { provide, seen } = keyCard(world, turn, key);
        const { orgId, rhea, services, sql } = world;
        yield* sql`INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at,
            expires_at)
          VALUES ('owner-phone', 'owner-phone', '[]', 'bearer-access-token',
            '2026-11-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z')`;
        yield* Context.get(services, AvalonPushDevices).register(
          {
            session: {
              sessionId: AuthSessionId.make("owner-phone"),
              subject: "owner-phone",
              method: "bearer-access-token",
              scopes: [],
            },
            people: [rhea],
          },
          { orgId, token: "a".repeat(64), platform: "ios", apsEnvironment: "development" },
        );
        assert.deepStrictEqual(
          yield* differences(
            world,
            turn,
            rowsOf(scenario).map(({ id, probe }) => ({
              id,
              probe: { ...probe, expectSecretAbsent: key },
            })),
          ).pipe(provide),
          [],
        );
        assert.deepStrictEqual(seen, { asked: 1, spent: 1 });
        const { connectionId } = turn.connected.get("pager")!;
        assert.strictEqual(yield* world.credentialOf(connectionId), key, "reached its service");

        const card = (yield* world.cards).find(({ type }) => type === AVALON_SECRET_REQUEST_CARD)!;
        yield* Context.get(services, AvalonPushSender)
          .notify({ _tag: "widget", orgId, widgetId: AvalonWidgetId.make(card.id) })
          .pipe(Effect.flatMap(Fiber.join));
        const words = [
          yield* world.promptOf(turn),
          yield* world.promptOf(yield* world.open(scenario)),
        ];
        const tables = yield* sql<{
          name: string;
        }>`SELECT name FROM sqlite_master WHERE type = 'table'`;
        const leaks: string[] = [...logs, asText(words)].filter((line) => line.includes(key));
        const { secretsDir, stateDir } = yield* ServerConfig;
        const files = yield* filesIn(stateDir);
        // The agent's transcripts and each push sent to a phone are among them.
        for (const kind of ["avalon-push-capture.jsonl", ".result.json"])
          assert.isTrue(
            files.some(({ path, text }) => path.endsWith(kind) && text.length > 0),
            kind,
          );
        const holding = files.filter(({ text }) => text.includes(key)).map(({ path }) => path);
        leaks.push(...holding.filter((path) => !path.startsWith(secretsDir)));
        assert.lengthOf(
          holding.filter((path) => path.startsWith(secretsDir)),
          1,
        );
        for (const { name } of tables)
          if (asText(yield* sql`SELECT * FROM ${sql(name)}`).includes(key)) leaks.push(name);
        assert.isAbove(tables.length, 100);
        assert.lengthOf(leaks, BLOCKER_REPLAYS.P18.expectLeaks, leaks.join());
      }),
    );
  }).pipe(
    Effect.provide(
      Logger.layer([Logger.make(({ cause, message }) => void logs.push(asText([message, cause])))]),
    ),
  );
});
