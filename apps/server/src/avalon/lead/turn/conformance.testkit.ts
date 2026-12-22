import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { ThreadId } from "@t3tools/contracts";

import type { ServerConfig } from "../../../config.ts";
import { type CompanyWork, workOfId } from "../sessionPolicy.ts";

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
  }) => Effect.Effect<Session, never, ServerConfig | FileSystem.FileSystem | Path.Path>;
}

/** What `companyWork` answers for the fixture threads: by their ids, and one delegated task. */
export const fixtureWork = (thread: ThreadId): CompanyWork =>
  thread === "task-from-lead" ? "task" : workOfId(thread);
