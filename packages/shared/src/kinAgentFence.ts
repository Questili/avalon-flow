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
