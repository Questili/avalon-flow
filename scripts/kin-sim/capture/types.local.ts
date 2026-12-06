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

export type Role = "owner" | "co-owner" | "lead" | "teammate";
export type Step = {
  readonly do: "tap" | "type" | "wait" | "scroll";
  readonly target?: string;
  readonly value?: string;
  readonly ms?: number;
};
export type Settle = "idle" | { readonly ms: number } | { readonly text: string };
export type Theme = "light" | "dark";
export type Surface = "web" | "phone";

export interface SimMethod {
  readonly method: string;
  readonly stream: boolean;
  readonly errors: ReadonlyArray<string>;
}

export interface SimState {
  readonly mode: "live" | "shaped" | "taped" | "synthetic";
  readonly rules: ReadonlyArray<SimRule>;
  readonly tape: { readonly loaded: string | null; readonly recording: string | null };
  readonly clock: { readonly scale: number };
  readonly connections: ReadonlyArray<{
    readonly conn: string;
    readonly person?: string;
    readonly since: number;
  }>;
  readonly methods: ReadonlyArray<SimMethod>;
}

export interface SimTurn {
  readonly agent: string;
  readonly person: string;
  readonly say?: string;
  readonly reply?: string;
  readonly calls?: ReadonlyArray<{ readonly name: string; readonly arguments?: unknown }>;
  readonly holdSeconds?: number;
  readonly fail?: boolean;
  readonly timeoutMs?: number;
}

export interface SimHandle {
  readonly web: string;
  readonly server: string;
  readonly control: string;
  readonly state: () => Promise<SimState>;
  readonly methods: () => Promise<ReadonlyArray<SimMethod>>;
  readonly setRules: (rules: ReadonlyArray<SimRule>) => Promise<void>;
  readonly addRule: (rule: SimRule) => Promise<void>;
  readonly removeRule: (id: string) => Promise<void>;
  readonly recordTape: (path?: string) => Promise<void>;
  readonly stopTape: () => Promise<void>;
  readonly loadTape: (path: string) => Promise<void>;
  readonly unloadTape: () => Promise<void>;
  readonly clock: (scale: number) => Promise<void>;
  readonly drop: (conn?: string) => Promise<void>;
  readonly offline: (ms: number) => Promise<void>;
  readonly online: () => Promise<void>;
  readonly inject: (method: string, item: unknown, payloadContains?: unknown) => Promise<number>;
  readonly rpc: (person: string, method: string, payload?: unknown) => Promise<unknown>;
  readonly agentSay: (turn: SimTurn) => Promise<
    ReadonlyArray<{
      readonly name: string;
      readonly response?: unknown;
      readonly error?: string;
    }>
  >;
}

export interface SimScenario {
  readonly id: string;
  readonly title: string;
  readonly covers: ReadonlyArray<string>;
  readonly as: Role;
  readonly setup?: (sim: SimHandle) => Promise<void>;
  readonly rules?: ReadonlyArray<SimRule>;
  readonly tape?: string;
  readonly clock?: number;
  readonly open: { readonly web?: string; readonly phone?: string };
  readonly steps?: ReadonlyArray<Step>;
  readonly settle: Settle;
  readonly motion?: boolean;
}

export interface Variant {
  readonly surface: Surface;
  readonly theme: Theme;
  readonly size: number | "normal" | "largest";
}
