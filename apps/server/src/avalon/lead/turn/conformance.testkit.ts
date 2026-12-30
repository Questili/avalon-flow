import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../../config.ts";
import { AvalonServer, type Services as AvalonServices } from "../../AvalonServer.ts";
import { avalonSecretVariables } from "../../claudeConfinement.testkit.ts";
import { AvalonAgentSessionPolicy, type CompanyWork, workOfId } from "../sessionPolicy.ts";
import { acpFake, antigravityFake } from "./providers/acp.testkit.ts";
import { claudeFake } from "./providers/claude.testkit.ts";
import { codexFake } from "./providers/codex.testkit.ts";
import { openCodeFake } from "./providers/opencode.testkit.ts";

/** `person`: the provider's own ask, shown to whoever watches the thread, as on any T3 thread. */
export type Answer = "allowed" | "person" | { readonly refused: string | undefined };

/** What a provider's session ends up with, in Avalon's words, whatever the provider's protocol. */
export interface Observed {
  /** Avalon changed the session T3 would have opened. */
  readonly changed: boolean;
  /** The system prompt the model gets; undefined leaves the provider's own. */
  readonly instructions: string | undefined;
  /** Avalon's MCP tools are wired into the session, independently of when their schemas load. */
  readonly avalonToolsMounted: boolean;
  /** Some or all Avalon tool schemas are held back until lookup. */
  readonly holdsBack: boolean;
  /** The held-back tools are ones the model in use can find and call. */
  readonly deferredFindable: boolean;
  /** Any of the user's own skills, settings, plugins or MCP servers can reach the session. */
  readonly personalConfig: boolean;
  /**
   * Where the provider launches on a profile linked to the user's own (Antigravity's ~/.gemini):
   * whether this session asks for one without their servers, rules and skills. Undefined elsewhere.
   */
  readonly withoutUserProfile?: boolean;
  /** A tool server other than T3's own is mounted: from T3's Tools settings or the user's config. */
  readonly outsideServers: boolean;
  /** Each way the provider starts a session (start, load, resume, fork): did another server reach it? */
  readonly starts: Effect.Effect<Readonly<Record<string, boolean>>>;
  /** The provider's own shell, file and web-fetch tools exist in the session at all. */
  readonly builtins: boolean;
  /** The provider's own web search, which runs at its vendor, is in the session. */
  readonly webSearch: boolean;
  readonly shell:
    | {
        readonly path: string | undefined;
        readonly agentName: string | undefined;
        /** The host's variables that reach the shell's environment. */
        readonly variables: ReadonlyArray<string>;
      }
    | undefined;
  /** What Avalon answers when the session asks to run a shell command now. */
  readonly askShell: Effect.Effect<Answer>;
  /** What Avalon answers when it asks to read a file in the agent's own memory checkout now. */
  readonly askRead: Effect.Effect<Answer>;
}

/**
 * A provider's test double for the conformance suite: it drives the provider's T3 seam, through
 * its descriptor's `install`, with a recording stand-in for the provider process.
 */
export interface ProviderFake<Session extends Observed = Observed> {
  readonly driver: string;
  /** Models the provider runs, the first its default; one its catalog lacks, if it has a catalog. */
  readonly models: ReadonlyArray<string>;
  readonly open: (input: {
    readonly thread: string;
    readonly cwd: string;
    readonly model: string;
    /** The host's environment, Avalon's secrets included, as the provider would inherit it. */
    readonly environment: Readonly<Record<string, string>>;
    /** T3's browser tools are on, which is when Claude's subagents get a start hook. */
    readonly browserTools?: boolean;
  }) => Effect.Effect<
    Session,
    never,
    ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  >;
}

/** What `companyWork` answers for the fixture threads: by their ids, and one delegated task. */
export const fixtureWork = (thread: ThreadId): CompanyWork =>
  thread === "task-from-lead" ? "task" : workOfId(thread);

/** Every registered provider has a fake; a provider without one fails here, not in production. */
export const FAKES: ReadonlyArray<ProviderFake> = [
  claudeFake,
  codexFake,
  acpFake,
  antigravityFake,
  openCodeFake,
];

export const AGENT = "Tech lead";
export const PINNED = "/avalon-home/avalon-tools/gh-pinned";
export const host = {
  PATH: "/usr/bin",
  HOME: "/home/avalon",
  KIRO_API_KEY: "kiro-sign-in",
  ...Object.fromEntries(avalonSecretVariables.map((name) => [name, "secret"])),
};

/** Avalon's policy as `AgentSession` builds it, with the turn's state set by each case. */
export const avalon = (
  refusal: (thread: ThreadId) => string | undefined,
  policy?: (thread: ThreadId) => Effect.Effect<string | undefined>,
  onPlan?: () => void,
  webRead?: (thread: ThreadId, host: string | undefined) => Effect.Effect<string | undefined>,
  record?: AvalonAgentSessionPolicy["Service"]["recordRefusal"],
  catalog?: string,
  work?: AvalonAgentSessionPolicy["Service"]["work"],
  sql?: SqlClient.SqlClient,
) => {
  const policies = Context.make(
    AvalonAgentSessionPolicy,
    AvalonAgentSessionPolicy.of({
      ...(record === undefined ? {} : { recordRefusal: record }),
      ...(catalog === undefined ? {} : { toolCatalog: () => Effect.succeed(catalog) }),
      refusal: (thread) => policy?.(thread) ?? Effect.sync(() => refusal(thread)),
      webSearch: webRead ?? ((thread) => Effect.sync(() => refusal(thread))),
      work: (thread) =>
        Effect.suspend(() => {
          onPlan?.();
          return work?.(thread) ?? Effect.succeed(fixtureWork(thread));
        }),
      toolDirectories: [PINNED],
      agentName: () => Effect.succeed(AGENT),
    }),
  );
  return Layer.succeed(AvalonServer, {
    taskCardUpdater: Layer.empty,
    services: Option.some(
      (sql === undefined
        ? policies
        : Context.add(policies, SqlClient.SqlClient, sql)) as Context.Context<AvalonServices>,
    ),
    subscribeForViewer: Option.none(),
  });
};

/** Opens a seat through the production planner and the provider's own descriptor. */
export const open = <Session extends Observed>(
  fake: ProviderFake<Session>,
  thread: string,
  options: {
    readonly cwd?: (stateDir: string) => string;
    readonly refusal?: (thread: ThreadId) => string | undefined;
    /** Avalon's own check, run on a database, in place of `refusal`. */
    readonly policy?: (thread: ThreadId) => Effect.Effect<string | undefined>;
    readonly enabled?: boolean;
    readonly model?: string;
    readonly onPlan?: () => void;
    readonly webRead?: Parameters<typeof avalon>[3];
    readonly record?: Parameters<typeof avalon>[4];
    readonly catalog?: string;
    readonly work?: Parameters<typeof avalon>[6];
    readonly sql?: SqlClient.SqlClient;
    readonly browserTools?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const cwd = options.cwd?.(stateDir) ?? `${stateDir}/kin/demo-a/memory-read`;
    return yield* fake.open({
      thread,
      cwd,
      model: options.model ?? fake.models[0] ?? "",
      environment: host,
      ...(options.browserTools === undefined ? {} : { browserTools: options.browserTools }),
    });
  }).pipe(
    Effect.provide(
      Layer.merge(
        avalon(
          options.refusal ?? (() => undefined),
          options.policy,
          options.onPlan,
          options.webRead,
          options.record,
          options.catalog,
          options.work,
          options.sql,
        ),
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ AVALON_ENABLED: options.enabled ?? true }),
        ),
      ),
    ),
  );
