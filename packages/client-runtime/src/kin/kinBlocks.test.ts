import {
  KIN_BLOCK_DETAIL_CODES,
  KIN_BLOCK_NO_TURN_GATES,
  KIN_BLOCK_RULE_IDS,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_BLOCK_RULES,
  KIN_DEVELOPER_COPY,
  kinBlockGroupLine,
  kinBlockRule,
  kinBlocksTotal,
} from "./kinBlocks.ts";
import { KIN_BLOCK_DETAILS } from "./kinBlockRules.ts";

describe("kinBlockRule", () => {
  it("names every recorded rule with what it stops", () => {
    for (const rule of KIN_BLOCK_RULE_IDS) {
      expect(Object.hasOwn(KIN_BLOCK_RULES, rule), rule).toBe(true);
      expect(kinBlockRule(rule).name).not.toBe(rule);
      expect(kinBlockRule(rule).stops.length).toBeGreaterThan(0);
    }
    expect(kinBlockRule("session.outside").shown).toBe(
      "Blocked: this turn read outside content, so it has no shell now. Ask the owner to start it in a fresh turn.",
    );
  });

  it("has words for every detail code the host records", () => {
    const details: Readonly<Record<string, Readonly<Record<string, unknown>>>> = KIN_BLOCK_DETAILS;
    const missing = Object.entries(KIN_BLOCK_DETAIL_CODES).flatMap(([rule, codes]) =>
      codes
        .filter((code) => !Object.hasOwn(details[rule] ?? {}, code))
        .map((code) => `${rule}:${code}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps the delegated task's no-turn case apart from the gates a turn-less call names", () => {
    expect(KIN_BLOCK_NO_TURN_GATES).not.toContain("worker");
    expect(KIN_BLOCK_DETAIL_CODES["tool.no_turn"]).toContain("worker");
    expect(kinBlockRule("tool.no_turn", "worker")).toMatchObject({
      name: "No turn for the delegated task",
      shown: expect.stringContaining("other people read this chat"),
    });
  });

  it("shows a rule it doesn't know by its raw id", () => {
    expect(kinBlockRule("tool.someday")).toEqual({
      name: "tool.someday",
      stops: "A rule this app doesn't know yet.",
      shown: null,
    });
    expect(kinBlockRule("constructor").name).toBe("constructor");
  });
});

describe("block words", () => {
  it("says what was stopped, where and how often", () => {
    expect(kinBlockGroupLine({ attempted: "shell", place: "shared", count: 3 })).toBe(
      "a shell command in a shared chat, 3 times",
    );
    expect(kinBlockGroupLine({ attempted: "turn", place: "teammate", count: 1 })).toBe(
      "a turn in a teammate's request, once",
    );
    expect(kinBlockGroupLine({ attempted: "kin.work.cash", place: "later_kind", count: 2 })).toBe(
      "kin.work.cash in later_kind, 2 times",
    );
    expect(kinBlocksTotal([{ count: 3 }, { count: 4 }])).toBe(7);
    expect(KIN_DEVELOPER_COPY.marker(1)).toBe("1 block in the last 24 hours");
  });
});
