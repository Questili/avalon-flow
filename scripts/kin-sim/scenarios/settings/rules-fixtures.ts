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
      message: "The paper catalogue rules changed while the form was open.",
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
      message: "The fixture's standing rules are too large.",
      revision: "2".repeat(40),
      sizeBytes: 24_000,
      maxBytes: 16_000,
    },
  },
};
