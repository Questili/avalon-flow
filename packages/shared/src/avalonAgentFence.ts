// oxlint-disable effecttsgo/node-builtin-import -- derives deterministic folder-safe fence ids with SHA-256.
import * as NodeCrypto from "node:crypto";

export type AgentFenceBackend = "linux-runner" | "local-sandbox" | "none";

export type AgentFenceInternetMode = "full" | "trusted" | "none";

export interface AgentFenceInternetPolicy {
  readonly mode: AgentFenceInternetMode;
  readonly trusted: ReadonlyArray<string>;
}

/** The sign-in a fenced run may carry; the runner refuses any other (`ops/avalon/agent/providers.ts`). */
export type AgentFenceProviderId = "claude" | "codex" | "opencode" | "antigravity" | "none";

export const isAgentFenceProviderId = (value: unknown): value is AgentFenceProviderId =>
  value === "claude" ||
  value === "codex" ||
  value === "antigravity" ||
  value === "opencode" ||
  value === "none";

/** Sign-ins beyond the provider's own that a fenced run is given, through the host's proxy. */
export interface AgentFenceCredentials {
  readonly github?: boolean | undefined;
}

export interface AgentFenceRequest {
  readonly thread: string;
  readonly run: string;
  readonly provider: AgentFenceProviderId;
  /** Omitted means no internet beyond the provider's own hosts. */
  readonly internet?: AgentFenceInternetPolicy | undefined;
  readonly credentials?: AgentFenceCredentials | undefined;
}

export interface AgentFenceStatus {
  readonly backend: AgentFenceBackend;
  readonly label: string;
  readonly reason?: string | undefined;
  readonly fenceVersion?: number | undefined;
}

export function agentFenceLabel(backend: AgentFenceBackend, reason?: string): string {
  if (backend === "linux-runner") return "Agent fence: on (separate user and sandbox)";
  if (backend === "local-sandbox") return "fence only (same user)";
  return reason ? `off: ${reason}` : "off";
}

/**
 * Derive a deterministic, folder-safe fence identifier (`^[a-z0-9-]{1,64}$`)
 * from any raw thread or run identifier (e.g. `mcp:launch:<64hex>`,
 * `thread:delegated-task:command%3A...`, `kin:lead`, or a plain UUID).
 */
export function agentFenceFolderId(rawId: string, prefix: "t" | "r" = "t"): string {
  if (rawId.trim().length === 0) {
    throw new Error(`Fence ${prefix === "t" ? "thread" : "run"} id must be non-empty`);
  }
  // Hash the id as given: two ids that differ only by spaces are two threads with two folders.
  const digest = NodeCrypto.createHash("sha256").update(rawId, "utf8").digest("hex").slice(0, 32);
  return `${prefix}-${digest}`;
}
