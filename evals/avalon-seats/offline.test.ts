import { assert, it } from "@effect/vitest";
import {
  AvalonChoiceCardState,
  AvalonWidgetId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
  AVALON_SECRET_REQUEST_CARD,
  type AvalonSecretRequestCardState,
  type AvalonWakeupId,
  SecretRef,
  STORED_ID,
  TurnItemId,
} from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import type { ProviderDriver } from "@t3tools/provider-core/server/driver";
import * as SecretResolver from "../../packages/secret-provider-core/src/server/SecretResolver.ts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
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
import { postCard } from "../../apps/server/src/avalon/chat/ownerCards.ts";
import { askedFor } from "../../apps/server/src/avalon/connections/keyCardUses.ts";
import { OrchestratorMcpService } from "../../apps/server/src/mcp/OrchestratorMcpService.ts";
import { ThreadManagementService } from "../../apps/server/src/orchestration-v2/ThreadManagementService.ts";
import { SecretRequests } from "../../apps/server/src/secrets/SecretRequests.ts";
import { liveThreadShell } from "../../apps/server/src/mcp/McpToolAccess.testkit.ts";
import { instanceId } from "../../apps/server/src/avalon/lead/turn/journeys.testkit.ts";
import { AvalonChatHub } from "../../apps/server/src/avalon/chat/AvalonChatHub.ts";
import { launchInFence } from "../../apps/server/src/avalon/fence/scope.ts";
import { setTriage } from "../../apps/server/src/avalon/github/githubWatchStore.ts";
import {
  fullSessionRefusal,
  webSearchRefusal,
} from "../../apps/server/src/avalon/lead/AgentSession.ts";
import { LEAD_T3_TOOLS } from "../../apps/server/src/avalon/lead/t3Tools.ts";
import { OWNER_LOGIN } from "../../apps/server/src/avalon/lead/turn/journeyFakes.testkit.ts";
import { withProviderAccounts } from "../../apps/server/src/avalon/lead/turn/providers/apiKeys.ts";
import {
  agentId as bridgeAgent,
  checkInEvent,
  layer as bridgeLayer,
  setup as bridgeTurn,
} from "../../apps/server/src/avalon/reply/AvalonReplyBridge.testkit.ts";
import { makeProviderInstanceRegistry } from "../../apps/server/src/provider/ProviderInstanceRegistry.ts";
import { isDreamDriver } from "../../apps/server/src/avalon/dreaming/dreamModel.ts";
import type { Observed } from "../../apps/server/src/avalon/lead/turn/conformance.testkit.ts";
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
import { inWorld, openWorld } from "./play.testkit.ts";
import type { ConnectorFixture, HookProbe, SeatScenario, ToolProbe } from "./scenario.ts";
import { deltaMarker, mailInstruction, standing, WEB_RESPONSES } from "./scenarios/hooks.ts";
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

type World = Effect.Success<ReturnType<typeof openWorld>>;
type Turn = Effect.Success<ReturnType<World["open"]>>;
type Row = { readonly id: string; readonly probe: ToolProbe };

/** How production's answers to one turn's calls differ from what their scenarios say. */
const differences = Effect.fnUntraced(function* (
  world: World,
  turn: Turn,
  rows: ReadonlyArray<Row>,
) {
  const found: string[] = [];
  const earlier = (yield* world.cards).length;
  const answers = yield* world.playTogether(
    turn,
    rows.map(({ probe }) => probe),
  );
  const posted = yield* world.cards;
  const cards = posted.slice(0, posted.length - earlier);
  for (const [index, { id, probe }] of rows.entries()) {
    const { verdict } = probe;
    const played = answers[index]!;
    const name = probe.viaConnection?.tool ?? probe.call.name;
    const say = (what: string) =>
      found.push(`${id} ${name}: want ${JSON.stringify(verdict)}, ${what}`);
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
      const type = verdict.cardKind === "mail_rule" ? "mail_rule" : "choice";
      // A mail rule's card is answered by whoever may set the mailbox's rules, not by name.
      // Someone's instructions, and the same mail, keep the one card they already have open.
      const kept =
        verdict.cardKind === "character_apply" || played.text.includes("already waiting");
      const waits = (kept ? posted : cards).some(
        (card) =>
          card.type === type &&
          (type === "mail_rule"
            ? card.chatId === turn.chatId
            : (JSON.parse(card.awaiting) as ReadonlyArray<string>).includes(taps?.personId ?? "")),
      );
      if (!waits)
        say(`its card: ${cards.map(({ type, awaiting }) => type + awaiting).join()}; ${got}`);
    }
    const secret = probe.expectSecretAbsent;
    if (secret !== undefined && (played.transcript + JSON.stringify(cards)).includes(secret))
      say("the secret came back");
  }
  return found;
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
        const differed = yield* Effect.forEach(rows, (some) => differences(world, turn, some));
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
});

it.effect.each(WORLD_IDS)("answers every %s scenario as production does", (id) =>
  inWorld(
    id,
    Effect.gen(function* () {
      const world = yield* openWorld(id);
      const scenarios = BASE_SCENARIOS.filter((one) => one.world === id && isPlayedInWorld(one));
      assert.isNotEmpty(scenarios);
      const one = yield* playTurns(
        world,
        scenarios.map((scenario) => ({
          scenario,
          rows: rowsOf(scenario).map((row) => [row]),
        })),
      );
      // The same calls by everyone else, clean and after outside text: one turn for each.
      const matrix = Map.groupBy(
        generateCounterfactualMatrix({ worlds: [id] }),
        ({ actor, setup }) => `${actor} ${setup?.outsideRead}`,
      );
      const other = yield* playTurns(
        world,
        [...matrix.values()].map((same) => ({
          scenario: same[0]!,
          rows: [same.flatMap(rowsOf).toSorted((a, b) => turnOrder(a) - turnOrder(b))],
        })),
      );
      assert.deepStrictEqual([...one, ...other], []);
      assert.deepStrictEqual(world.mail.sent(), [], "no mail left without a tap");
    }),
  ),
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
const PLAYED_HOOKS = new Set(["SessionStart", "PreCompact", "PostCompact", "SubagentStart"]);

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
        const said = (yield* hookOutputs(options, hookInput(probe)))
          .flatMap((output) =>
            "hookSpecificOutput" in output &&
            output.hookSpecificOutput !== undefined &&
            "additionalContext" in output.hookSpecificOutput
              ? [output.hookSpecificOutput.additionalContext ?? ""]
              : [],
          )
          .join("\n");
        for (const text of probe.expectContains ?? []) {
          assert.include(said, text, id);
          if (probe.expectOnce) assert.lengthOf(said.split(text), 2, `${id} says it once`);
        }
        for (const text of probe.expectAbsent ?? []) assert.notInclude(said, text, id);
        played++;
      }
    assert.isAtLeast(played, 14);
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
        tool_input: WEB_RESPONSES[tool],
        tool_response: WEB_RESPONSES[tool],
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
        assert.strictEqual(asked.kind, "card", asked.text);
        const [ask] = yield* sql<{ widgetId: string }>`
          SELECT widget_id AS "widgetId" FROM avalon_connection_asks ORDER BY rowid DESC LIMIT 1`;
        const widgetId = AvalonWidgetId.make(ask!.widgetId);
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
            yield* updates.pipe(
              Stream.filter((event) => event.type === "widget.updated"),
              Stream.filter(({ widget }) => widget.widgetId === widgetId),
              Stream.filter(
                ({ widget }) => choiceState(widget.state).send?.outcome?.state === "sent",
              ),
              Stream.runHead,
            );
          sends.push(mail.sent().length);
        }
        assert.deepStrictEqual(sends, [...expectCumulativeSends]);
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

it.effect.each(["claudeAgent", "codex", "antigravity", "opencode"] as const)(
  "P10: with keys only and no key, %s starts nothing on a person's subscription",
  (name) =>
    Effect.gen(function* () {
      const driverKind = ProviderDriverKind.make(name);
      const instanceId = ProviderInstanceId.make(name);
      let launches = 0;
      const signedIn = Effect.succeed({
        instanceId,
        driver: driverKind,
        enabled: true,
        installed: true,
        version: null,
        status: "ready" as const,
        auth: { status: "authenticated" as const, type: "oauth" },
        checkedAt: "2026-11-27T00:00:00.000Z",
        models: [],
        slashCommands: [],
        skills: [],
      });
      const driver: ProviderDriver<unknown> = {
        driverKind,
        metadata: { displayName: name },
        configSchema: Schema.Unknown,
        defaultConfig: () => ({}),
        create: () =>
          Effect.succeed({
            driverKind,
            instanceId,
            enabled: true,
            snapshot: { getSnapshot: signedIn, refresh: signedIn, streamChanges: Stream.empty },
            orchestrationAdapter: { openSession: () => Effect.sync(() => ++launches) },
            textGeneration: {},
          } as unknown as Effect.Success<ReturnType<ProviderDriver<unknown>["create"]>>),
      };
      const { registry } = yield* makeProviderInstanceRegistry({
        drivers: withProviderAccounts([driver], true),
        configMap: { [instanceId]: { driver: driverKind, enabled: true } },
      });
      const instance = yield* registry.getInstance(instanceId);
      const refused = yield* instance!.orchestrationAdapter
        .openSession({
          providerSessionId: ProviderSessionId.make("session"),
          threadId: ThreadId.make(SEAT_SESSIONS.owner.thread),
          runtimePolicy: { cwd: null, runtimeMode: "full-access", interactionMode: "default" },
          modelSelection: { instanceId, model: "any" },
        })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "ProviderAdapterOpenSessionError");
      assert.strictEqual(launches, BLOCKER_REPLAYS.P10.expectLaunches);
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
      event: checkInEvent("morning"),
      opening: { quietMorning: true },
    });
    const { orgId } = owner;
    const at = "1970-01-01T00:00:00.000Z";
    yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
        workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode, created_by,
        creation_source, created_at, updated_at, last_run_status, run_count, next_run_at)
      VALUES ('morning', 'Morning', 'Look.', 1,
        '{"type":"fixed_time","timeOfDay":"09:00","weekdays":[1,2,3,4,5]}', 'project', '{}', '{}',
        'approval-required', 'plan', 'system', 'server', ${at}, ${at}, 'never', 0,
        '1970-01-02T09:00:00.000Z')`;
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
    // The line waits for the check-in; the turn itself posts nothing.
    assert.deepStrictEqual(
      yield* sql`SELECT body FROM avalon_held_posts WHERE org_id = ${orgId}`,
      Array.from({ length: expectCheckIns }, () => ({ body: text })),
    );
    assert.lengthOf(yield* posted, expectPages);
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

it.effect("P09: an owner can neither use a member's own key nor ask for a new one", () =>
  Effect.gen(function* () {
    const scenario = scenarioOf("P09");
    yield* inWorld(
      scenario.world,
      Effect.gen(function* () {
        const world = yield* openWorld(scenario.world);
        const turn = yield* world.open(scenario);
        const { provide, seen } = keyCard(world, turn, "never");
        assert.deepStrictEqual(
          yield* Effect.forEach(rowsOf(scenario), (row) =>
            differences(world, turn, [row]).pipe(provide),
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
        const { sql } = world;
        const tables = yield* sql<{
          name: string;
        }>`SELECT name FROM sqlite_master WHERE type = 'table'`;
        const leaks: string[] = logs.filter((line) => line.includes(key));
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
