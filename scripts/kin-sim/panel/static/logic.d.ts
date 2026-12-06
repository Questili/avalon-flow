import type {
  CatalogueEntry,
  ScenarioSummary,
  SimEvent,
  SimMethod,
  SimRule,
} from "../types.local.ts";

type Action = SimRule["action"];
type RankedMethod = SimMethod & {
  readonly marks: ReadonlyArray<number>;
  readonly glob?: boolean;
  readonly count?: number;
};

export declare const CLOCK_STOPS: ReadonlyArray<number>;
export declare const SYNTH_PROFILES: ReadonlyArray<{
  readonly profile: string;
  readonly label: string;
}>;
export declare const SWITCH_RULES: Record<"slow" | "empty" | "huge", SimRule>;
export declare const EVENT_KINDS: ReadonlyArray<{
  readonly kind: string;
  readonly label: string;
  readonly short: string;
}>;
export declare function fuzzy(
  query: string,
  text: string,
): { readonly score: number; readonly marks: ReadonlyArray<number> } | null;
export declare function globToRegExp(glob: string): RegExp;
export declare function rankMethods(
  methods: ReadonlyArray<SimMethod>,
  query: string,
  limit?: number,
): Array<RankedMethod>;
export declare function actionChips(
  method: Partial<RankedMethod>,
): Array<{ readonly group: string; readonly label: string; readonly action: Action }>;
export declare function describeAction(action: Action): string;
export declare function newRuleId(now?: number): string;
export declare function buildRule(input: {
  readonly method: string;
  readonly action: Action;
  readonly person?: string;
  readonly times?: number | null;
  readonly payloadContains?: unknown;
  readonly id?: string;
}): SimRule;
export declare function stateKind(state: string): string;
export declare function areaOf(scenario: ScenarioSummary): string;
export declare function groupScenarios(
  scenarios: ReadonlyArray<ScenarioSummary>,
  catalogue: ReadonlyArray<CatalogueEntry>,
  query: string,
  kind: string,
): Array<{
  readonly area: string;
  readonly items: Array<ScenarioSummary & { readonly kinds: Array<string> }>;
}>;
export declare function allKinds(
  scenarios: ReadonlyArray<ScenarioSummary>,
  catalogue: ReadonlyArray<CatalogueEntry>,
): Array<string>;
export declare function coverage(
  catalogue: ReadonlyArray<CatalogueEntry>,
  scenarios: ReadonlyArray<ScenarioSummary>,
  applied: ReadonlyArray<string>,
): {
  readonly total: number;
  readonly covered: number;
  readonly seen: number;
  readonly uncovered: Array<CatalogueEntry>;
};
export declare function formatBytes(size: number | undefined | null): string;
export declare function formatClock(at: number): string;
export declare function formatSpan(ms: number): string;
export declare function formatScale(scale: number): string;
export declare function since(at: number, now?: number): string;
export declare function shortKind(kind: string): string;
export declare function eventMatches(
  event: SimEvent,
  filter: string,
  hiddenKinds: ReadonlySet<string>,
): boolean;
export declare function ruleDraftFromEvent(
  event: SimEvent,
  requestPayload: unknown,
): { readonly method: string; readonly person: string; readonly payloadContains: unknown };
export declare function controlAddress(
  location: { readonly search: string; readonly protocol: string; readonly origin: string },
  stored: string | null,
): string;
export declare function nearestStop(scale: number): number;
