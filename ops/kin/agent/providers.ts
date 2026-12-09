import type { AgentProviderId } from "./protocol.ts";

// Fixed provider API host table (amendment B3.2); never taken from the client request.
export const PROVIDER_HOSTS: Readonly<Record<AgentProviderId, ReadonlyArray<string>>> = {
  claude: ["api.anthropic.com", "claude.ai", "platform.claude.com"],
  codex: ["api.openai.com", "chatgpt.com", "auth.openai.com"],
  none: [],
};

export function isAgentProviderId(value: unknown): value is AgentProviderId {
  return value === "claude" || value === "codex" || value === "none";
}

export function providerHosts(provider: AgentProviderId): ReadonlyArray<string> {
  return PROVIDER_HOSTS[provider];
}
