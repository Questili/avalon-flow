import type { AgentProviderId } from "./protocol.ts";

// Fixed provider API host table (amendment B3.2); never taken from the client request.
// Measured 9 Dec 2026 with fake keys under "no internet": Claude Code 2.1.337 used only
// api.anthropic.com and Codex 0.174.0 used api.openai.com and chatgpt.com, both via the proxy.
// Login refresh hosts (claude.ai, platform.claude.com, auth.openai.com) were not measured.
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
