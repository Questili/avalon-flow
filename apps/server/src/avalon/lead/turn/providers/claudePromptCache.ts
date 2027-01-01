import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { HOUR_MS, MINUTE_MS } from "../../../durations.ts";
import type { PromptStorePrices } from "../../promptStore.ts";

const readCounts = (message: SDKMessage) => {
  if (
    message.type !== "stream_event" ||
    message.parent_tool_use_id !== null ||
    message.event?.type !== "message_start"
  )
    return undefined;
  const usage = message.event.message?.usage;
  if (usage == null) return undefined;
  return {
    read: usage?.cache_read_input_tokens ?? 0,
    written: usage?.cache_creation_input_tokens ?? 0,
    input: usage?.input_tokens ?? 0,
  };
};

/** https://platform.claude.com/docs/en/build-with-claude/prompt-caching#pricing */
const prices: PromptStorePrices = { shortMs: 5 * MINUTE_MS, short: 1.25, hour: 2, read: 0.1 };

export const claudePromptCache = { lifetimeMs: HOUR_MS, prices, readCounts };
