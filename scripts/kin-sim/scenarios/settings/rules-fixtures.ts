import { answer } from "./fixtures.ts";

export const paperRule = "Ask before changing a client's quoted paper grade.";

export function standingRules(text: string) {
  return answer("kin.memory.readRules", {
    text,
    revision: null,
    changedAt: null,
    changedBy: null,
    lastSyncedAt: null,
  });
}
