import type { KinAgentIntent } from "@t3tools/contracts";

export const FLOOR_GRANT_TTL_MS = 5 * 60_000;

export const noticeIntentAllowed = (intent: KinAgentIntent) =>
  intent === "evidence" || intent === "decision" || intent === "question";
