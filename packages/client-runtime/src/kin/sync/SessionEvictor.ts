import type { KinOrgId } from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";

/**
 * Why a company session ended. `removed` and `sign_out` take everything this device held for it;
 * `session_lapsed` keeps unsent messages to go out after the same person signs in again.
 */
export type SessionEndReason = "sign_out" | "removed" | "session_lapsed";

export interface SessionEndTarget {
  readonly orgId: KinOrgId;
  readonly sessionId: string;
  readonly reason: SessionEndReason;
}

/** One place that holds a session's data: the memory store, disk cache, outbox, push token, drafts. */
export interface SessionCleanupAdapter {
  readonly name: string;
  readonly evict: (target: SessionEndTarget) => void | Promise<void>;
}

export type SessionCleanupOutcome =
  | { readonly name: string; readonly outcome: "done" }
  | { readonly name: string; readonly outcome: "failed"; readonly error: unknown }
  | { readonly name: string; readonly outcome: "timed_out" };

export interface SessionEvictionReport extends SessionEndTarget {
  /** One per adapter registered when the eviction began, in registration order. */
  readonly results: ReadonlyArray<SessionCleanupOutcome>;
  readonly ok: boolean;
}

/** Calls `run` after `ms` and returns a cancel. */
export type SessionEvictorTimer = (run: () => void, ms: number) => () => void;

const realTimer: SessionEvictorTimer = (run, ms) =>
  scheduleKinBounded({ delayMs: ms, maxRuns: 1 }, run);

/** One stuck adapter (a disk that never answers) must not hold the rest of sign-out. */
const SESSION_EVICT_ADAPTER_TIMEOUT_MS = 5_000;

export interface SessionEvictor {
  /** Returns a function that unregisters it. */
  readonly register: (adapter: SessionCleanupAdapter) => () => void;
  /**
   * Runs every adapter at once and settles when each has finished, failed or timed out. A second
   * call for the same session while one runs gets the same report.
   */
  readonly evict: (target: SessionEndTarget) => Promise<SessionEvictionReport>;
}

export function createSessionEvictor(options?: {
  readonly timeoutMs?: number;
  readonly timer?: SessionEvictorTimer;
}): SessionEvictor {
  const timeoutMs = options?.timeoutMs ?? SESSION_EVICT_ADAPTER_TIMEOUT_MS;
  const timer = options?.timer ?? realTimer;
  const adapters = new Set<SessionCleanupAdapter>();
  const running = new Map<string, Promise<SessionEvictionReport>>();

  const runOne = (adapter: SessionCleanupAdapter, target: SessionEndTarget) =>
    new Promise<SessionCleanupOutcome>((resolve) => {
      let settled = false;
      let cancel: (() => void) | undefined;
      const settle = (outcome: SessionCleanupOutcome) => {
        if (settled) return;
        settled = true;
        cancel?.();
        resolve(outcome);
      };
      cancel = timer(() => settle({ name: adapter.name, outcome: "timed_out" }), timeoutMs);
      try {
        Promise.resolve(adapter.evict(target)).then(
          () => settle({ name: adapter.name, outcome: "done" }),
          (error: unknown) => settle({ name: adapter.name, outcome: "failed", error }),
        );
      } catch (error) {
        settle({ name: adapter.name, outcome: "failed", error });
      }
    });

  return {
    register: (adapter) => {
      adapters.add(adapter);
      return () => adapters.delete(adapter);
    },
    evict: (target) => {
      const key = `${target.orgId}\u0000${target.sessionId}`;
      const inFlight = running.get(key);
      if (inFlight !== undefined) return inFlight;
      const report = Promise.all([...adapters].map((adapter) => runOne(adapter, target))).then(
        (results): SessionEvictionReport => {
          running.delete(key);
          return { ...target, results, ok: results.every((r) => r.outcome === "done") };
        },
      );
      running.set(key, report);
      return report;
    },
  };
}
