import type * as ClaudeAdapter from "../orchestration-v2/Adapters/ClaudeAdapter.ts";

/** What a lead must never inherit from the server's environment (`~/.t3/service.env`, the unit). */
export const avalonSecretVariables = [
  "AVALON_GITHUB_APP_ID",
  "AVALON_GITHUB_REPOS",
  "AVALON_MEMORY_SSH_COMMAND",
  "AVALON_MEMORY_CREDENTIAL_HELPER",
  "AVALON_MEMORY_REPOSITORIES",
  "AVALON_APNS_KEY_FILE",
  "AVALON_APNS_KEY_ID",
  "AVALON_APNS_TEAM_ID",
  "AVALON_FCM_SERVICE_ACCOUNT_FILE",
  "AVALON_WORKER_ENVIRONMENT_ID",
  "AVALON_CHECKOUT",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GIT_ASKPASS",
  "SSH_AUTH_SOCK",
  "T3CODE_HOME",
  "T3CODE_DEV_AUTH_TOKEN",
  "T3CODE_OTLP_HEADERS",
  "NODE_OPTIONS",
  "OPENAI_API_KEY",
];

/** Runs the session's PreToolUse hooks the way Claude Code would: the first refusal, with its reason. */
export const hookDecision = async (
  options: ClaudeAdapter.ClaudeAgentSdkQueryOptions | undefined,
  tool_name: string,
  tool_input: unknown,
): Promise<"allowed" | { readonly refused: string | undefined }> => {
  for (const matcher of options?.hooks?.PreToolUse ?? [])
    for (const hook of matcher.hooks) {
      const output = await hook(
        {
          hook_event_name: "PreToolUse",
          session_id: "session",
          transcript_path: "",
          cwd: options?.cwd ?? "",
          tool_name,
          tool_input,
          tool_use_id: "tool",
        },
        "tool",
        { signal: new AbortController().signal },
      );
      if (
        "hookSpecificOutput" in output &&
        output.hookSpecificOutput?.hookEventName === "PreToolUse" &&
        output.hookSpecificOutput.permissionDecision === "deny"
      )
        return { refused: output.hookSpecificOutput.permissionDecisionReason };
    }
  return "allowed";
};

/** `true` when no PreToolUse hook denies the call. */
export const hookAllows = async (
  options: ClaudeAdapter.ClaudeAgentSdkQueryOptions | undefined,
  tool_name: string,
  tool_input: unknown,
) => (await hookDecision(options, tool_name, tool_input)) === "allowed";
