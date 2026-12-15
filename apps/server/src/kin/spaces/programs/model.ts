import type { KinSpaceList } from "@t3tools/contracts";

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
const actions = [
  "createTask",
  "updateRecord",
  "createEntry",
  "linkRecords",
  "requestApproval",
  "sendMessage",
] as const;
export type Action = (typeof actions)[number];
export const ACTIONS: ReadonlySet<string> = new Set(actions);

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
  | {
      readonly when: "date";
      readonly list: KinSpaceList;
      readonly field: string;
      readonly days: number;
    }
  | { readonly when: "recordButton"; readonly list: KinSpaceList }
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
  /** An updateRecord title worked out from the record or a saved value, not typed. */
  readonly computedTitle?: true;
}

export function clientEquality(term: Term | undefined): string | undefined {
  if (!term || typeof term !== "object" || !("calculation" in term) || term.calculation !== "equal")
    return;
  const [a, b] = term.values;
  const field = typeof a === "string" ? b : a;
  const value = typeof a === "string" ? a : b;
  if (
    field &&
    typeof field === "object" &&
    "field" in field &&
    field.field === "client" &&
    typeof value === "string"
  )
    return value;
}

export function visitProcess(
  process: Process,
  visitor: { readonly onTerm: (term: Term) => void; readonly onStep?: (step: Step) => void },
): void {
  const visitTerm = (term: Term): void => {
    visitor.onTerm(term);
    if (
      term !== null &&
      typeof term === "object" &&
      !Array.isArray(term) &&
      "values" in term &&
      Array.isArray(term.values)
    ) {
      for (const part of term.values) visitTerm(part);
    }
  };
  const visitSteps = (list: readonly Step[]): void => {
    for (const step of list) {
      visitor.onStep?.(step);
      if ("action" in step) {
        for (const arg of Object.values(step.with)) visitTerm(arg);
      } else if ("remember" in step) visitTerm(step.value);
      else if ("if" in step) {
        visitTerm(step.if);
        visitSteps(step.then);
        if (step.otherwise !== undefined) visitSteps(step.otherwise);
      } else if ("forEach" in step) {
        for (const item of step.forEach) visitTerm(item);
        visitSteps(step.steps);
      } else if ("waitMinutes" in step) visitTerm(step.waitMinutes);
      else if ("waitUntil" in step) visitTerm(step.waitUntil);
    }
  };
  if (process.condition !== undefined) visitTerm(process.condition);
  visitSteps(process.steps);
  for (const body of Object.values(process.routines ?? {})) visitSteps(body);
  for (const move of process.transitions ?? []) if (move.when !== undefined) visitTerm(move.when);
  for (const figure of Object.values(process.figures ?? {})) visitTerm(figure);
}

/** Steps that write into entries the team sees: a workflow on a private list may not take them. */
const TEAM_WRITES: ReadonlySet<string> = new Set(["createEntry", "updateRecord", "linkRecords"]);
export function writesTeamEntries(process: Process): boolean {
  let found = false;
  visitProcess(process, {
    onTerm: () => {},
    onStep: (step) => {
      if ("action" in step && TEAM_WRITES.has(step.action)) found = true;
    },
  });
  return found;
}

/** Whether it can go on once `list` ("list:…") is private: a date start on it, writing no team entry. */
export const runsOnPrivateList = (process: Process, list: string) =>
  process.start.when === "date" && process.start.list === list && !writesTeamEntries(process);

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
