// Copied from the simulator spec until CORE lands scripts/kin-sim/types.ts.

export interface SimRule {
  readonly id: string;
  readonly match: {
    readonly method: string;
    readonly person?: string;
    readonly payloadContains?: unknown;
  };
  readonly action:
    | { readonly kind: "delay"; readonly ms: number; readonly jitterMs?: number }
    | { readonly kind: "fail"; readonly error: unknown }
    | { readonly kind: "defect"; readonly message: string }
    | { readonly kind: "hang" }
    | { readonly kind: "pace"; readonly itemMs: number }
    | { readonly kind: "cut"; readonly afterItems: number }
    | { readonly kind: "replace"; readonly value: unknown }
    | { readonly kind: "synth"; readonly profile: string }
    | { readonly kind: "tape" };
  readonly times?: number;
}

export interface TapeEntry {
  readonly t: number;
  readonly conn: string;
  readonly person?: string;
  readonly kind: "request" | "exit" | "item" | "open" | "close";
  readonly id?: string;
  readonly method?: string;
  readonly payload?: unknown;
}

export type Role = "owner" | "co-owner" | "lead" | "teammate";

export interface CatalogueEntry {
  readonly id: string;
  readonly surface: "web" | "desktop" | "phone";
  readonly screen: string;
  readonly reach: string;
  readonly state: string;
  readonly roles: ReadonlyArray<Role>;
  readonly source: string;
  readonly cause: string;
  readonly scenario?: string;
}

/** What the panel needs of a scenario: the parts of `SimScenario` that can travel as JSON. */
export interface ScenarioSummary {
  readonly id: string;
  readonly title: string;
  readonly covers: ReadonlyArray<string>;
  readonly as: Role;
  readonly open: { readonly web?: string; readonly phone?: string };
}

/** `GET /sim/methods`, one per RPC. */
export interface SimMethod {
  readonly method: string;
  readonly stream: boolean;
  readonly errors: ReadonlyArray<string>;
}

export interface SimConnection {
  readonly conn: string;
  readonly person?: string;
  readonly surface?: string;
  readonly since: number;
}

/** `GET /sim/state`. `instance`, `hits`, `offlineUntil` and `tape.path` are panel amendments. */
export interface SimState {
  readonly instance?: string;
  readonly mode: string;
  readonly rules: ReadonlyArray<SimRule & { readonly hits?: number }>;
  readonly tape: {
    readonly loaded: boolean;
    readonly recording: boolean;
    readonly path?: string;
    readonly playing?: boolean;
    readonly at?: number;
  };
  readonly clock: { readonly scale: number };
  readonly connections: ReadonlyArray<SimConnection>;
  readonly offlineUntil?: number | null;
  readonly methods: ReadonlyArray<string>;
}

/** One line of `GET /sim/events`. */
export interface SimEvent {
  readonly seq: number;
  readonly at: number;
  readonly kind: "request" | "exit" | "item" | "rule" | "connection" | "clock" | "tape";
  readonly conn?: string;
  readonly person?: string;
  readonly method?: string;
  readonly id?: string;
  readonly ms?: number;
  readonly size?: number;
  readonly ok?: boolean;
  readonly rule?: string;
  readonly note?: string;
  readonly payload?: unknown;
}
