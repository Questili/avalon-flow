import type { AvalonOrgId } from "@t3tools/contracts";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";

/**
 * Why a company session ended. `removed` and `sign_out` take everything this device held for it;
 * `session_lapsed` keeps unsent messages to go out after the same person signs in again.
 */
export type SessionEndReason = "sign_out" | "removed" | "session_lapsed";

/**
 * `orgId` names whose session it is: the company, or, on a client that reaches one company per
 * host, that host's environment.
 */
export interface SessionEndTarget<Owner extends string = AvalonOrgId> {
  readonly orgId: Owner;
  readonly sessionId: string;
  readonly reason: SessionEndReason;
}

/** One place that holds a session's data: the memory store, disk cache, outbox, push token, drafts. */
export interface SessionCleanupAdapter<Owner extends string = AvalonOrgId> {
  readonly name: string;
  readonly evict: (target: SessionEndTarget<Owner>) => void | Promise<void>;
}

export type SessionCleanupOutcome =
  | { readonly name: string; readonly outcome: "done" }
  | { readonly name: string; readonly outcome: "failed"; readonly error: unknown }
  | { readonly name: string; readonly outcome: "timed_out" };

export interface SessionEvictionReport<
  Owner extends string = AvalonOrgId,
> extends SessionEndTarget<Owner> {
  /** One per adapter registered when the eviction began, in registration order. */
  readonly results: ReadonlyArray<SessionCleanupOutcome>;
  readonly ok: boolean;
}

/** Calls `run` after `ms` and returns a cancel. */
export type SessionEvictorTimer = (run: () => void, ms: number) => () => void;

const realTimer: SessionEvictorTimer = (run, ms) =>
  scheduleAvalonBounded({ delayMs: ms, maxRuns: 1 }, run);

/** One stuck adapter (a disk that never answers) must not hold the rest of sign-out. */
const SESSION_EVICT_ADAPTER_TIMEOUT_MS = 5_000;
/** The longest delay `setTimeout` honours; anything above fires at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * `removed > sign_out > session_lapsed`: a stronger end arriving while a weaker one runs gets its
 * own pass, so every adapter sees the strongest reason.
 */
const strength = (reason: SessionEndReason) =>
  reason === "removed" ? 2 : reason === "sign_out" ? 1 : 0;

export interface SessionEvictor<Owner extends string = AvalonOrgId> {
  /** Returns a function that unregisters it. */
  readonly register: (adapter: SessionCleanupAdapter<Owner>) => () => void;
  /**
   * Runs every adapter at once and settles when each has finished, failed or timed out. A call for
   * a session already ending for an equal or stronger reason gets that run's report; a stronger
   * one starts its own pass once that one settles.
   */
  readonly evict: (target: SessionEndTarget<Owner>) => Promise<SessionEvictionReport<Owner>>;
}

export function createSessionEvictor<Owner extends string = AvalonOrgId>(options?: {
  readonly timeoutMs?: number;
  readonly timer?: SessionEvictorTimer;
}): SessionEvictor<Owner> {
  const timeoutMs = options?.timeoutMs ?? SESSION_EVICT_ADAPTER_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError(`timeoutMs must be a whole number from 1 to ${MAX_TIMEOUT_MS}`);
  }
  const timer = options?.timer ?? realTimer;
  const adapters = new Set<SessionCleanupAdapter<Owner>>();
  const running = new Map<
    string,
    { readonly reason: SessionEndReason; readonly report: Promise<SessionEvictionReport<Owner>> }
  >();

  const runOne = (adapter: SessionCleanupAdapter<Owner>, target: SessionEndTarget<Owner>) =>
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
      if (settled) {
        cancel();
        return;
      }
      try {
        Promise.resolve(adapter.evict(target)).then(
          () => settle({ name: adapter.name, outcome: "done" }),
          (error: unknown) => settle({ name: adapter.name, outcome: "failed", error }),
        );
      } catch (error) {
        settle({ name: adapter.name, outcome: "failed", error });
      }
    });

  const runAll = (target: SessionEndTarget<Owner>) =>
    Promise.all([...adapters].map((adapter) => runOne(adapter, target))).then(
      (results): SessionEvictionReport<Owner> => ({
        ...target,
        results,
        ok: results.every((r) => r.outcome === "done"),
      }),
    );

  return {
    register: (adapter) => {
      adapters.add(adapter);
      return () => adapters.delete(adapter);
    },
    evict: (target) => {
      const key = `${target.orgId}\u0000${target.sessionId}`;
      const inFlight = running.get(key);
      if (inFlight !== undefined && strength(inFlight.reason) >= strength(target.reason)) {
        return inFlight.report;
      }
      const started =
        inFlight === undefined
          ? runAll(target)
          : inFlight.report.then(
              () => runAll(target),
              () => runAll(target),
            );
      const entry = {
        reason: target.reason,
        report: started.finally(() => {
          if (running.get(key) === entry) running.delete(key);
        }),
      };
      running.set(key, entry);
      return entry.report;
    },
  };
}
