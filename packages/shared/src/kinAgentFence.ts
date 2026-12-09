// @effect-diagnostics nodeBuiltinImport:off -- derives deterministic folder-safe fence ids with SHA-256.
import * as NodeCrypto from "node:crypto";

export type AgentFenceBackend = "linux-runner" | "local-sandbox" | "none";

export type AgentFenceInternetMode = "full" | "trusted" | "none";

export interface AgentFenceInternetPolicy {
  readonly mode: AgentFenceInternetMode;
  readonly trusted: ReadonlyArray<string>;
}

export interface AgentFenceRequest {
  readonly thread: string;
  readonly run: string;
  readonly provider: string;
  readonly internet?: AgentFenceInternetPolicy | undefined;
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
  const trimmed = rawId.trim();
  if (trimmed.length === 0) {
    throw new Error(`Fence ${prefix === "t" ? "thread" : "run"} id must be non-empty`);
  }
  const digest = NodeCrypto.createHash("sha256").update(trimmed, "utf8").digest("hex").slice(0, 32);
  return `${prefix}-${digest}`;
}
