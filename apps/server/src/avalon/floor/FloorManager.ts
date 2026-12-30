import type { AvalonAgentIntent } from "@t3tools/contracts/avalonChat";

export const FLOOR_GRANT_TTL_MS = 5 * 60_000;

export const noticeIntentAllowed = (intent: AvalonAgentIntent) =>
  intent === "evidence" || intent === "decision" || intent === "question";
