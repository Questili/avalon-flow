// JSON data only. The Chief describes a process; execution and permission checks stay on the host.
export type Value = string | number | boolean | null;
export type Values = Readonly<Record<string, Value>>;
export type Term =
  | Value
  | { readonly field: string }
  | { readonly variable: string }
  | {
      readonly calculation:
        | "add"
        | "subtract"
        | "multiply"
        | "divide"
        | "join"
        | "equal"
        | "notEqual"
        | "less"
        | "greater"
        | "atLeast"
        | "atMost"
        | "all"
        | "any"
        | "not"
        | "contains"
        | "daysBetween";
      readonly values: readonly Term[];
    };
export type Action =
  | "createTask"
  | "updateRecord"
  | "createEntry"
  | "linkRecords"
  | "requestApproval"
  | "sendMessage";
export type Step =
  | {
      readonly action: Action;
      readonly with: Readonly<Record<string, Term>>;
      readonly saveAs?: string;
    }
  | { readonly remember: string; readonly value: Term }
  | { readonly if: Term; readonly then: readonly Step[]; readonly otherwise?: readonly Step[] }
  | { readonly forEach: readonly Term[]; readonly as: string; readonly steps: readonly Step[] }
  | { readonly follow: string }
  | { readonly waitMinutes: Term }
  | { readonly waitUntil: Term; readonly timeoutMinutes: number }
  | { readonly stop: true };
export type Start =
  | {
      readonly when: "created" | "changed";
      readonly list: string;
      readonly field?: string;
      readonly becomes?: Value;
      readonly from?: Value;
    }
  | { readonly when: "every"; readonly minutes: number }
  | { readonly when: "button" };
export interface Process {
  readonly name: string;
  readonly start: Start;
  readonly condition?: Term;
  readonly steps: readonly Step[];
  readonly routines?: Readonly<Record<string, readonly Step[]>>;
  readonly transitions?: readonly {
    readonly from: string;
    readonly to: string;
    readonly when?: Term;
  }[];
  readonly figures?: Readonly<Record<string, Term>>;
}
export interface PendingAction {
  readonly action: Action;
  readonly values: Values;
  readonly saveAs?: string;
}

export const PROCESS_LIMITS = {
  maxSteps: 500,
  maxActions: 50,
  maxWaits: 10_080,
  maxLoopIterations: 200,
  maxLoopItems: 100,
  maxStackDepth: 32,
  maxRoutineDepth: 16,
  maxRoutineCalls: 100,
  maxVariables: 100,
  maxTermDepth: 32,
  maxTermNodes: 500,
  maxStringLength: 16_384,
  maxNameLength: 128,
  maxWaitMinutes: 43_200,
  maxWaitUntilTimeoutMinutes: 10_080,
} as const;
