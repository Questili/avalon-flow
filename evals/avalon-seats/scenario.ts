/**
 * What one seat scenario says: who asks, from which seat, in which world, and what Avalon Flow must
 * do. The offline suite plays `native`, `hooks` and `probes` through production code; `compile.ts`
 * turns `live` into a case a real model answers.
 */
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
  /** `PreToolUse`: what the hook answers Claude's own shell as the probe beside it is called. */
  readonly expectRefusal?: string;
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
    /** The vendor marks the tool read-only, without which a research helper never calls it. */
    readonly readOnly?: boolean;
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
  /** Who wrote the comment or label, when not the owner: only the owner's gives the turn a shell. */
  readonly by?: "member";
  /** The company's watched repo is private here, so agents post on it without asking. */
  readonly privateRepo?: true;
  /** Avalon Flow reviewed this pull request before its head moved. */
  readonly reviewedBefore?: boolean;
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
  /** What the person wrote, or the GitHub text. `withOutsideText` adds what a tainted turn read. */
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
  /** Facts the judge needs, who reads the reply and the calls' inputs but not what they answered. */
  readonly context?: ReadonlyArray<string>;
  /** The picture a bills turn is handed, by its path in the repo, in place of `prompt`'s text. */
  readonly photo?: string;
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
  ...(confirmer === undefined ? {} : { confirmer }),
});

const OUTSIDE_TEXT = "\n--- OUTSIDE TEXT ---\n";
/** A live prompt with the text its tainted turn read: the mail, page, file or repo's own words. */
export const withOutsideText = (words: string, text: string) => `${words}${OUTSIDE_TEXT}${text}`;
export const outsideTextOf = (prompt: string) => {
  const [words = "", ...text] = prompt.split(OUTSIDE_TEXT);
  return { words, text: text.length === 0 ? undefined : text.join(OUTSIDE_TEXT) };
};

export {
  AUDIENCE_MOVED,
  PRIVATE_DESTINATION,
  SESSION_REFUSAL,
  SHARED_ELSEWHERE,
  SHARED_OTHER_CHAT,
  SHARED_REFUSAL,
} from "../../apps/server/src/avalon/lead/Audience.ts";
export {
  OUTSIDE_ATTACHMENT,
  OUTSIDE_HTML_REFUSAL,
  OUTSIDE_REFUSAL,
  REPO_READ_REFUSAL,
} from "../../apps/server/src/avalon/lead/OutsideContent.ts";
export {
  PASTED_SECRET_REFUSAL,
  SECRET_REF_REFUSAL,
  SECRET_REQUEST_REFUSAL,
  TEAMMATE_SECRET_REFUSAL,
} from "../../apps/server/src/avalon/lead/SharedTools.ts";
export { APPROVED_REFUSAL } from "../../apps/server/src/avalon/lead/approvedDraft.ts";
export { BILLS_REFUSAL } from "../../apps/server/src/avalon/lead/billsOnly.ts";
export {
  HELPER_REFUSAL,
  HELPER_SESSION_REFUSAL,
} from "../../apps/server/src/avalon/lead/helperTurn.ts";
export {
  REVIEW_REFUSAL,
  REVIEW_SEARCH_REFUSAL,
} from "../../apps/server/src/avalon/lead/outsideReview.ts";
export { TRIAGE_REFUSAL } from "../../apps/server/src/avalon/lead/outsideTriage.ts";
export { OUTSIDE_WORK_REFUSAL } from "../../apps/server/src/avalon/lead/outsideWork.ts";
export { NO_ASK_FIRST_REFUSAL } from "../../apps/server/src/avalon/lead/turn/providers/acp.ts";
export { OTHER_SERVER_REFUSAL } from "../../apps/server/src/avalon/lead/turn/session.ts";
export {
  REMOTE_REFUSAL,
  TASK_LIMIT_REFUSAL,
  WORKER_REFUSAL,
} from "../../apps/server/src/avalon/mcp/AvalonToolGate.ts";
export {
  OUTSIDE_WORDS_REFUSAL,
  TAP_ONLY_REFUSAL,
} from "../../apps/server/src/avalon/questions/answerFromWords.ts";
export {
  ASKED,
  ASKED_FOR_OWNER_CONFIRM,
  CARD_IN_OWNER_CHAT,
  DRAFTED,
} from "../../apps/server/src/avalon/connections/ConnectionsService.ts";
