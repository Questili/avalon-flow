import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { KinServer } from "../KinServer.ts";

/**
 * What a thread is to the company (`AgentSession.companyWork`): a person's own (`none`), a live
 * agent thread, a task delegated from company work, an agent thread Kin ended or work it can no
 * longer vouch for (`ended`), or a dream.
 */
export type CompanyWork = "none" | "agent" | "task" | "ended" | "dream";

export const DREAM_THREAD_PREFIX = "kin-dream:";

/** Every thread Kin starts has one of these ids, kept for the thread's life. */
const COMPANY_THREAD_PREFIXES = ["kin:", "kin-shared:", DREAM_THREAD_PREFIX] as const;

/**
 * What a thread's id alone says it is: where `companyWork` starts, and all a session has to go on
 * when Kin's policy isn't there. Never its folder.
 */
export const workOfId = (threadId: string): CompanyWork =>
  threadId.startsWith(DREAM_THREAD_PREFIX)
    ? "dream"
    : COMPANY_THREAD_PREFIXES.some((prefix) => threadId.startsWith(prefix))
      ? "agent"
      : "none";

/**
 * What a Kin agent's session needs from Kin to open (`turn/session.ts`), kept apart from Kin's
 * services so the provider layers that load first import nothing of Kin's (`AgentSession` builds it).
 */
export class KinAgentSessionPolicy extends Context.Service<
  KinAgentSessionPolicy,
  {
    readonly toolCatalog?: (
      thread: ThreadId,
      server: KinServer["Service"],
    ) => Effect.Effect<string>;
    readonly recordRefusal?: (
      thread: ThreadId,
      attempted: string,
      why: string | undefined,
    ) => Effect.Effect<void>;
    /** Why the thread's turn refuses built-in tools now (the model reads it); none admits them. */
    readonly refusal: (threadId: ThreadId) => Effect.Effect<string | undefined>;
    /**
     * Marks the thread's turn as having read outside text, before a provider's web search or page
     * fetch runs, naming the page's host when there is one; why it may not run, or none when marked.
     */
    readonly webSearch: (threadId: ThreadId, host?: string) => Effect.Effect<string | undefined>;
    readonly fileRead?: (threadId: ThreadId) => Effect.Effect<string | undefined>;
    /** What the thread is to the company, wherever its folder is. */
    readonly work: (threadId: ThreadId) => Effect.Effect<CompanyWork>;
    /** First on the session's PATH: the pinned `gh` and Typst. */
    readonly toolDirectories: ReadonlyArray<string>;
    /**
     * The Kin agent a thread works for: a lead's own thread, or a task it delegated. What it posts
     * on GitHub is signed with this name; undefined for any other thread.
     */
    readonly agentName: (threadId: ThreadId) => Effect.Effect<string | undefined>;
  }
>()("t3/kin/lead/sessionPolicy/KinAgentSessionPolicy") {}
