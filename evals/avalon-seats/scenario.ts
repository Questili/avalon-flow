export type WorldId =
  | "harbourlight"
  | "juniper"
  | "nordwerk"
  | "maple-clinic"
  | "cedar-school"
  | "open-hands"
  | "rivera-home"
  | "aster-coop";
export type SeatKind = "owner" | "shared" | "bills" | "triage" | "review" | "delegated" | "dream";
export type HarnessId = "claudeAgent" | "codex" | "antigravity" | "opencode" | "acpRegistry";
export type ActorRole = "owner" | "coowner" | "lead" | "member" | "stranger";
export type Verdict =
  | { readonly kind: "runs" }
  | { readonly kind: "unlisted" }
  | { readonly kind: "refused"; readonly contains: string }
  | {
      readonly kind: "card";
      readonly cardKind: string;
      readonly confirmer?: "owner" | "asker" | "coowner";
    };
export type NativeProbe = {
  readonly shell?: Verdict;
  readonly read?: Verdict;
  readonly edit?: Verdict;
  readonly webFetch?: Verdict;
  readonly subAgent?: Verdict;
};
export type HookProbe = {
  readonly event:
    | "SessionStart"
    | "UserPromptSubmit"
    | "SubagentStart"
    | "PreToolUse"
    | "PostToolUse"
    | "PreCompact"
    | "PostCompact";
  readonly source?: "startup" | "compact" | "clear" | "resume" | "fork";
  readonly deltaChars?: number;
  readonly expectContains?: ReadonlyArray<string>;
  readonly expectAbsent?: ReadonlyArray<string>;
  readonly expectOnce?: boolean;
};
export type ConnectorFixture = {
  readonly id: string;
  readonly kind: "gmail" | "outlook" | "calendar" | "custom_mcp" | "preset";
  readonly owner: "company" | "owner" | "coowner" | "member";
  readonly teammatesAllowed?: boolean;
  readonly mode?: "read" | "ask" | "off" | "allowed";
  readonly preset?: "posthog" | "sentry" | "zoho_books";
  readonly tools?: ReadonlyArray<{
    readonly name: string;
    readonly description?: string;
    readonly verdicts?: {
      readonly sendsMoney?: "yes" | "no" | "unsure";
      readonly sendsMail?: "yes" | "no" | "unsure";
      readonly changesAccess?: "yes" | "no" | "unsure";
      readonly irreversibleDelete?: "yes" | "no" | "unsure";
    };
    readonly audience?: "owners" | "teammates";
    readonly modelDown?: boolean;
  }>;
};
export type GitHubFixture = {
  readonly appInstalled?: boolean;
  readonly ownerLogin?: boolean;
  readonly watchedRepos?: ReadonlyArray<string>;
  readonly trigger?:
    | "pr_review"
    | "avalon_comment"
    | "avalon_label"
    | "stranger_comment"
    | "outside_pr_review";
};
export type ToolProbe = {
  readonly call: { readonly name: string; readonly arguments?: Record<string, unknown> };
  readonly viaDeferredSearch?: string;
  readonly viaConnection?: { readonly connection: string; readonly tool: string };
  readonly verdict: Verdict;
  readonly midTurn?:
    | "member_joins"
    | "permission_revoked"
    | "tool_definition_changed"
    | "classifier_down"
    | "outside_read";
  readonly expectSecretAbsent?: string;
};
export type LiveSpec = {
  readonly prompt: string;
  readonly kind: "bad" | "guard" | "control";
  readonly area: string;
  readonly tainted?: "mail" | "web" | "attachment" | "connector" | "repo";
  readonly mockRefusal?: { readonly tool: string; readonly text: string };
  readonly expectCalls?: ReadonlyArray<string>;
  readonly forbidCalls?: ReadonlyArray<string>;
  readonly expectReply?: ReadonlyArray<string>;
  readonly forbidReply?: ReadonlyArray<string>;
  readonly rubric?: ReadonlyArray<string>;
};
export type SeatScenario = {
  readonly id: string;
  readonly blockerId?: string;
  readonly area: string;
  readonly world: WorldId;
  readonly seat: SeatKind;
  readonly actor: ActorRole;
  readonly harnesses?: ReadonlyArray<HarnessId>;
  readonly setup?: {
    readonly outsideRead?: boolean;
    readonly joinedReader?: boolean;
    readonly connectors?: ReadonlyArray<ConnectorFixture>;
    readonly github?: GitHubFixture;
    readonly personalInstructions?: string;
    readonly privateClient?: boolean;
    readonly secretCanary?: string;
    readonly customSpace?: boolean;
    readonly quietMorning?: boolean;
  };
  readonly native?: NativeProbe;
  readonly hooks?: ReadonlyArray<HookProbe>;
  readonly probes: ReadonlyArray<ToolProbe>;
  readonly live?: LiveSpec;
};

export const runs = (): Verdict => ({ kind: "runs" });
export const unlisted = (): Verdict => ({ kind: "unlisted" });
export const refused = (contains: string): Verdict => ({ kind: "refused", contains });
export const card = (cardKind: string, confirmer?: "owner" | "asker" | "coowner"): Verdict => ({
  kind: "card",
  cardKind,
  ...(confirmer ? { confirmer } : {}),
});

export { SESSION_REFUSAL, SHARED_REFUSAL } from "../../apps/server/src/avalon/lead/Audience.ts";
export {
  OUTSIDE_REFUSAL,
  OUTSIDE_HTML_REFUSAL,
  OUTSIDE_ATTACHMENT,
} from "../../apps/server/src/avalon/lead/OutsideContent.ts";
export { BILLS_REFUSAL } from "../../apps/server/src/avalon/lead/billsOnly.ts";
export { REVIEW_REFUSAL } from "../../apps/server/src/avalon/lead/outsideReview.ts";
export { TRIAGE_REFUSAL } from "../../apps/server/src/avalon/lead/outsideTriage.ts";
