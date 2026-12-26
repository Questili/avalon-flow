import type { AgentProviderId } from "./protocol.ts";

// Fixed provider API host table (amendment B3.2); never taken from the client request.
// Measured 9 Dec 2026 with fake keys under "no internet": Claude Code 2.1.337 used only
// api.anthropic.com and Codex 0.174.0 used api.openai.com and chatgpt.com, both via the proxy.
// Login refresh hosts (claude.ai, platform.claude.com, auth.openai.com) were not measured.
export const PROVIDER_HOSTS: Readonly<Record<AgentProviderId, ReadonlyArray<string>>> = {
  claude: ["api.anthropic.com", "claude.ai", "platform.claude.com"],
  codex: ["api.openai.com", "chatgpt.com", "auth.openai.com"],
  antigravity: ["generativelanguage.googleapis.com"],
  opencode: ["opencode.ai"],
  none: [],
};

export interface ProviderSecretFamily {
  readonly provider: AgentProviderId;
  /** Each sign-in variable and the request header that carries it. */
  readonly keys: Readonly<Record<string, string>>;
  readonly hosts: ReadonlyArray<string>;
  readonly baseUrlKey: string;
  readonly defaultBaseUrl: string;
}

// The sign-ins the credential proxy keeps to their provider's own hosts.
export const PROVIDER_SECRETS: ReadonlyArray<ProviderSecretFamily> = [
  {
    provider: "claude",
    keys: {
      ANTHROPIC_API_KEY: "x-api-key",
      ANTHROPIC_AUTH_TOKEN: "authorization",
      CLAUDE_CODE_OAUTH_TOKEN: "authorization",
    },
    hosts: PROVIDER_HOSTS.claude,
    baseUrlKey: "ANTHROPIC_BASE_URL",
    defaultBaseUrl: "https://api.anthropic.com",
  },
  {
    provider: "antigravity",
    keys: { GEMINI_API_KEY: "x-goog-api-key" },
    hosts: PROVIDER_HOSTS.antigravity,
    baseUrlKey: "GOOGLE_GEMINI_BASE_URL",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
  },
  {
    provider: "opencode",
    keys: { OPENCODE_API_KEY: "authorization" },
    hosts: PROVIDER_HOSTS.opencode,
    baseUrlKey: "OPENCODE_BASE_URL",
    defaultBaseUrl: "https://opencode.ai/zen/v1",
  },
  {
    provider: "codex",
    keys: { OPENAI_API_KEY: "authorization", CODEX_API_KEY: "authorization" },
    hosts: PROVIDER_HOSTS.codex,
    baseUrlKey: "OPENAI_BASE_URL",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
];

export function isAgentProviderId(value: unknown): value is AgentProviderId {
  return (
    value === "claude" ||
    value === "codex" ||
    value === "antigravity" ||
    value === "opencode" ||
    value === "none"
  );
}

export function providerHosts(provider: AgentProviderId): ReadonlyArray<string> {
  return PROVIDER_HOSTS[provider];
}
