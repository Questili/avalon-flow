import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonBudget } from "@t3tools/contracts/avalonLead";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonDailyLimitAsks,
  avalonDailyLimitChoices,
  avalonDailyLimitUsed,
  avalonDailyLimitWaiting,
} from "./avalonBudget.ts";

const budget = (leadUnits: number | null, workerUnits: number | null): AvalonBudget => ({
  orgId: AvalonOrgId.make("invented-org"),
  day: "2026-11-15",
  leadUnits: 0,
  workerUnits: 0,
  limits: { leadUnits, workerUnits },
});

describe("the daily limit while the host switches limits off", () => {
  const spent = (limitsOn?: boolean): AvalonBudget => ({
    ...budget(5_000_000, 6_000_000),
    leadUnits: 2_500_000,
    workerUnits: 40_000,
    ...(limitsOn === undefined ? {} : { limitsOn }),
    waiting: {
      until: null,
      agents: [
        {
          agentId: AvalonAgentId.make("agent-finance"),
          name: "Finance",
          requests: 2,
          tasks: 0,
          other: 0,
        },
      ],
    },
  });

  it("says nothing waits for the limit", () => {
    expect(avalonDailyLimitWaiting(spent(false))).toEqual([]);
    expect(avalonDailyLimitWaiting(spent(true)).map((agent) => agent.line)).toEqual(["2 messages"]);
  });
});

describe("the daily limit", () => {
  it("names the host's limit among the choices, and keeps one set elsewhere choosable", () => {
    expect(avalonDailyLimitChoices(budget(10_000_000, 12_000_000)).current).toBe("2");
    const custom = avalonDailyLimitChoices(budget(3_000_000, 1_000_000));
    expect(custom.current).toBe("custom");
    expect(custom.choices[0]?.limits).toEqual({ leadUnits: 3_000_000, workerUnits: 1_000_000 });
    expect(custom.choices.find((choice) => choice.value === "0.5")?.limits).toEqual({
      leadUnits: 2_500_000,
      workerUnits: 3_000_000,
    });
    // A host that sends its own usual scales the choices from it.
    const scaled = {
      ...budget(1_000_000, 4_000_000),
      usual: { leadUnits: 500_000, workerUnits: 2_000_000 },
    };
    expect(avalonDailyLimitChoices(scaled).current).toBe("2");
    // Each choice names its amount, so "the usual" is never left unexplained.
    expect(avalonDailyLimitChoices(scaled).choices.map((choice) => choice.label)).toEqual([
      "No limit",
      "Half the usual (250k units a day)",
      "The usual (500k units a day)",
      "Twice the usual (1M units a day)",
      "Five times the usual (2.5M units a day)",
    ]);
  });

  it.each([
    [2_000_000, 6_000_000, "2M units a day"],
    [5_000_000, 3_000_000, "5M units a day"],
  ])("does not name a preset for the stored pair %i / %i", (leadUnits, workerUnits, label) => {
    const { choices, current } = avalonDailyLimitChoices(budget(leadUnits, workerUnits));
    expect(current).toBe("custom");
    expect(choices[0]).toEqual({
      value: current,
      label,
      limits: { leadUnits, workerUnits },
    });
  });

  it("says what today used against each limit, or in units where there is none", () => {
    expect(
      avalonDailyLimitUsed({
        ...budget(2_000_000, null),
        leadUnits: 500_000,
        workerUnits: 1_250_000,
      }),
    ).toBe("agents 25% of the limit, tasks they started 1.3M units");
    expect(
      avalonDailyLimitUsed({ ...budget(null, null), leadUnits: 2_500_000, workerUnits: 40_000 }),
    ).toBe("agents 2.5M units, tasks they started 40k units");
    // Owner work uses ownerUnits against leadUnits; teammates show against their own cap or the combined cap.
    expect(
      avalonDailyLimitUsed({
        ...budget(1_000_000, 2_000_000),
        leadUnits: 1_100_000,
        ownerUnits: 300_000,
        teammateUnits: 800_000,
        workerUnits: 0,
        limits: { leadUnits: 1_000_000, workerUnits: 2_000_000, teammateUnits: 1_000_000 },
      }),
    ).toBe(
      "agents 30% of the limit, teammates 80% of the limit, tasks they started 0% of the limit",
    );
    expect(
      avalonDailyLimitUsed({
        ...budget(1_000_000, 2_000_000),
        leadUnits: 1_100_000,
        ownerUnits: 300_000,
        teammateUnits: 800_000,
        workerUnits: 0,
      }),
    ).toBe(
      "agents 30% of the limit, combined for teammates 110% of the limit, tasks they started 0% of the limit",
    );
    expect(avalonDailyLimitUsed(null)).toBeNull();
  });

  it("names no limit, the default, and keeps a teammate's own share through a pick", () => {
    expect(avalonDailyLimitChoices(budget(null, null)).current).toBe("none");
    const shared = {
      ...budget(null, null),
      limits: { leadUnits: null, workerUnits: null, teammateUnits: 5 },
    };
    expect(
      avalonDailyLimitChoices(shared).choices.find((choice) => choice.value === "1")?.limits,
    ).toEqual({
      leadUnits: 5_000_000,
      workerUnits: 6_000_000,
      teammateUnits: 5,
    });
    // No limit is none for anyone, so it never pauses anyone's work, and it alone is asked first.
    const { choices, current } = avalonDailyLimitChoices(shared);
    expect(current).toBe("custom");
    expect(choices.find(avalonDailyLimitAsks)?.limits).toEqual({
      leadUnits: null,
      workerUnits: null,
      teammateUnits: null,
    });
    expect(choices.filter(avalonDailyLimitAsks).map((choice) => choice.value)).toEqual(["none"]);
  });

  it("says what waits for tomorrow", () => {
    const waiting: AvalonBudget = {
      ...budget(1, 1),
      waiting: {
        until: null,
        agents: [
          { agentId: AvalonAgentId.make("a1"), name: "Finance", requests: 2, tasks: 1, other: 0 },
          { agentId: AvalonAgentId.make("a2"), name: "Idle", requests: 0, tasks: 0, other: 0 },
        ],
      },
    };
    expect(avalonDailyLimitWaiting(waiting)).toEqual([
      { agentId: AvalonAgentId.make("a1"), name: "Finance", line: "2 messages, 1 task" },
    ]);
  });
});
