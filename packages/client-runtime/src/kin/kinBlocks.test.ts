import { KinAgentId, KinMemberId, KinPersonId, KinWakeupId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_BLOCK_RULES,
  KIN_DEVELOPER_COPY,
  kinBlockGroupLine,
  kinBlockRule,
  kinBlocksTotal,
  kinLatestAgentTurn,
  kinTurnBlockCount,
  kinTurnBlocksHint,
} from "./kinBlocks.ts";

// The rule ids the host records today (`apps/server/src/kin/blocks`).
const RECORDED = [
  "session.none",
  "session.approved",
  "session.aborted",
  "session.shared",
  "session.answer",
  "session.outside",
  "session.bills",
  "session.triage",
  "session.review",
  "tool.other_machine",
  "tool.review",
  "tool.bills",
  "tool.approved",
  "tool.shared",
  "tool.private_repo",
  "tool.outside",
  "tool.private",
  "tool.helper_model",
  "tool.section",
  "tool.triage",
  "tool.no_turn",
  "tool.worker",
  "cap.daily_task",
  "role",
  "hold.quiet",
  "hold.off",
  "hold.away",
  "cap.daily",
  "cap.daily_teammates",
];

describe("kinBlockRule", () => {
  it("names every recorded rule with what it stops", () => {
    for (const rule of RECORDED) {
      expect(Object.hasOwn(KIN_BLOCK_RULES, rule), rule).toBe(true);
      expect(kinBlockRule(rule).name).not.toBe(rule);
      expect(kinBlockRule(rule).stops.length).toBeGreaterThan(0);
    }
    expect(kinBlockRule("session.outside").shown).toBe(
      "Blocked: this turn read outside content, so it has no shell now. Ask the owner to start it in a fresh turn.",
    );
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
      "shell in a shared chat, 3 times",
    );
    expect(kinBlockGroupLine({ attempted: "turn", place: "teammate", count: 1 })).toBe(
      "a turn in a teammate's request, once",
    );
    expect(kinBlockGroupLine({ attempted: "kin.work.cash", place: "later_kind", count: 2 })).toBe(
      "kin.work.cash in later_kind, 2 times",
    );
    expect(kinBlocksTotal([{ count: 3 }, { count: 4 }])).toBe(7);
    expect(KIN_DEVELOPER_COPY.marker(1)).toBe("1 block in the last 24 hours");
    expect(kinTurnBlocksHint(2)).toBe("2 things were blocked in this reply");
  });

  it("finds the latest agent turn and counts its blocks", () => {
    const agent = (turn: string | undefined) => ({
      author: {
        _tag: "agent" as const,
        agentId: KinAgentId.make("growth"),
        memberId: KinMemberId.make("m-growth"),
        ownerPersonId: KinPersonId.make("owner"),
        threadId: ThreadId.make("thread"),
      },
      ...(turn === undefined ? {} : { sourceWakeupId: KinWakeupId.make(turn) }),
    });
    const human = {
      author: {
        _tag: "human" as const,
        personId: KinPersonId.make("owner"),
        memberId: KinMemberId.make("m-owner"),
      },
    };
    expect(kinLatestAgentTurn([agent("w-1"), human, agent("w-2"), human])).toBe("w-2");
    expect(kinLatestAgentTurn([human])).toBeNull();
    expect(kinLatestAgentTurn([agent("w-1"), agent(undefined)])).toBeNull();
    const blocks = ["w-2", "w-1", "w-2", null].map((id) => ({
      wakeupId: id === null ? null : KinWakeupId.make(id),
    }));
    expect(kinTurnBlockCount(blocks, "w-2")).toBe(2);
  });
});
