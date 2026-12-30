import type { AvalonHostStatus, AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import { describe, expect, it } from "vite-plus/test";

import { avalonHostButtons } from "./avalonHostActions.ts";
import { avalonHostPageView } from "./avalonHostCare.ts";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const failing = (area: AvalonHostStatusRow["area"]): AvalonHostStatusRow => ({
  area,
  state: "failing",
  since: "2026-12-06T08:00:00.000Z",
  checkedAt: "2026-12-06T09:30:00.000Z",
  sentence: "It stopped.",
  action: null,
});
const buttons = (
  causes: ReadonlyArray<string>,
  rows: ReadonlyArray<AvalonHostStatusRow>,
  cards: "first" | "all",
) =>
  avalonHostButtons({
    view: avalonHostPageView(
      {
        host: true,
        space: null,
        backup: null,
        agents: {
          running: 0,
          held: 2,
          troubles: causes.map((cause) => ({
            widgetId: cause,
            card: {
              cause,
              agents: [{ agentId: "ledger", name: "Ledger" }],
              count: 2,
              openedAt: "2026-12-06T09:00:00.000Z",
              closed: null,
            },
          })),
        },
        version: "1.0.0",
        startedAt: "2026-12-06T08:00:00.000Z",
      } as unknown as AvalonHostStatus,
      NOW,
    ),
    rows,
    now: NOW,
    can: { canFreeSpace: true, canBackUp: true, canRetry: true },
    cards,
  });

describe("the computer page's buttons", () => {
  it("gives a problem to its Status row, and to its section once the row is gone", () => {
    const wrong = buttons([], [failing("agents"), failing("backup")], "all");
    expect([...wrong.offered]).toEqual(["free_space"]);
    expect([wrong.inSection("retry"), wrong.inSection("back_up")]).toEqual([false, false]);
    const fine = buttons([], [], "all");
    expect([fine.inSection("retry"), fine.inSection("back_up")]).toEqual([true, true]);
  });

  it("leaves a card's button off the row and the section", () => {
    const { offered, inSection } = buttons(["unreachable"], [failing("agents")], "all");
    expect(offered.has("retry")).toBe(true);
    expect(inSection("retry")).toBe(false);
  });

  it("keeps the section's button where a card folds its own away", () => {
    // Out of space leads with Free up space now; a signed-out account leads with signing in.
    expect(buttons(["space"], [], "first").inSection("free_space")).toBe(false);
    expect(buttons(["signin"], [], "first").inSection("free_space")).toBe(true);
  });
});
