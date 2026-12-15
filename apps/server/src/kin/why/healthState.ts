import type { KinOrgId } from "@t3tools/contracts";
import type { SqlClient } from "effect/sql/SqlClient";

type Guard = "ready" | "unavailable" | "not_configured";
interface PulseFailure {
  readonly count: number;
  readonly since: number;
}
interface State {
  memory: ReadonlySet<KinOrgId> | undefined;
  guard: Guard | undefined;
  handlerErrors: Map<KinOrgId, number>;
  pulseErrors: Map<KinOrgId, PulseFailure>;
  /** Scheduled turns that posted text without their page (`KinReplyBridge.notePageMiss`). */
  pageMisses: Map<KinOrgId, PulseFailure>;
}
const states = new WeakMap<SqlClient, State>();
export function whyHealthState(sql: SqlClient) {
  const current = states.get(sql);
  if (current !== undefined) return current;
  const state: State = {
    memory: undefined,
    guard: undefined,
    handlerErrors: new Map(),
    pulseErrors: new Map(),
    pageMisses: new Map(),
  };
  states.set(sql, state);
  return state;
}
