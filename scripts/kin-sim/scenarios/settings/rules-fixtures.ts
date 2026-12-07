import type { SimRule } from "../../types.ts";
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

export const paperRules = standingRules(
  Array.from(
    { length: 32 },
    (_, index) => `File catalogue edition ${index + 1} under its own date.`,
  ).join("\n"),
);

export const staleRules: SimRule = {
  id: "fault.settings.standing-rules.stale",
  match: { method: "kin.memory.saveRules" },
  action: {
    kind: "fail",
    error: {
      _tag: "KinMemoryRulesChanged",
      message: "Standing rules changed since you opened them.",
      current: {
        text: "",
        revision: "1".repeat(40),
        changedAt: "2026-12-05T09:00:00.000Z",
        changedBy: "Meera Iyer",
        lastSyncedAt: null,
      },
    },
  },
};

export const oversizeRules: SimRule = {
  id: "fault.settings.standing-rules.too-large",
  match: { method: "kin.memory.readRules" },
  action: {
    kind: "fail",
    error: {
      _tag: "KinMemoryRulesTooLarge",
      message:
        "The saved standing rules are 270000 bytes, above the 262144-byte limit; replace them with a shorter rulebook.",
      revision: "2".repeat(40),
      sizeBytes: 270_000,
      maxBytes: 262_144,
    },
  },
};
