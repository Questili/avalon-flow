import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonComputerNeedsAttention,
  avalonComputerNotices,
  avalonHostStatusFailure,
  avalonHostStatusView,
  avalonRestartHandledLine,
} from "./avalonHostStatus.ts";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const fine = (area: AvalonHostStatusRow["area"], sentence = "Fine here."): AvalonHostStatusRow => ({
  area,
  state: "ok",
  since: "2026-12-06T08:00:00.000Z",
  checkedAt: "2026-12-06T09:00:00.000Z",
  sentence,
  action: null,
});
const AREAS = [
  "memory_online",
  "memory_writes",
  "memory_nightly",
  "backup",
  "disk_space",
  "last_restart",
  "provider_plan",
  "agents",
  "connections",
] as const;
const allFine = AREAS.map((area) =>
  area === "last_restart" ? fine(area, "Avalon Flow restarted after being offline.") : fine(area),
);
const can = { canFreeSpace: true, canBackUp: true, canRetry: true };
const replace = (row: AvalonHostStatusRow) =>
  allFine.map((one) => (one.area === row.area ? row : one));

describe("avalonHostStatusView", () => {
  it("says one quiet line when every area is fine", () => {
    expect(avalonComputerNeedsAttention(allFine)).toBe(false);
    const view = avalonHostStatusView(allFine, NOW, can);
    expect(view.rows).toEqual([]);
    expect(view.fine).toMatch(/^Everything is working\. Checked .+\.$/);
  });

  it("leaves space to the page's own section, and never says everything works while it is low", () => {
    const rows = replace({ ...fine("disk_space"), state: "failing" });
    const view = avalonHostStatusView(rows, NOW, can, undefined, true);
    expect(view.rows).toEqual([]);
    expect(view.fine).toBe("Space needs attention. Everything else is working.");
    const agentsToo = rows.map((row) =>
      row.area === "agents" ? { ...row, state: "failing" as const } : row,
    );
    const both = avalonHostStatusView(agentsToo, NOW, can, undefined, true);
    expect(both.rows.map((row) => row.area)).toEqual(["agents"]);
    expect(both.fine).toBeNull();
  });

  it("lists only what is wrong, failing first, with no line beside it that things work", () => {
    const rows = replace({
      ...fine("memory_writes"),
      state: "failing",
      sentence: "Avalon Flow couldn't finish saving a memory update.",
    }).map((row) =>
      row.area === "last_restart"
        ? {
            ...row,
            state: "needs_attention" as const,
            sentence:
              "Avalon Flow restarted and skipped some work that arrived while it was offline.",
            action: "Open the affected chat or scheduled task to try the work again.",
            episode: "1796000000000",
          }
        : row,
    );
    expect(avalonComputerNeedsAttention(rows.filter((row) => row.state !== "failing"))).toBe(false);
    expect(
      avalonComputerNeedsAttention(rows.filter((row) => row.state !== "needs_attention")),
    ).toBe(true);
    expect(avalonComputerNeedsAttention(replace({ ...fine("backup"), state: "failing" }))).toBe(
      true,
    );
    expect(
      avalonComputerNeedsAttention(
        AREAS.map((area) => ({ ...fine(area), state: "needs_attention" as const })),
      ),
    ).toBe(false);
    const view = avalonHostStatusView(rows, NOW, can);
    expect(view.fine).toBeNull();
    expect(view.rows.map((row) => [row.area, row.stateLabel, row.control])).toEqual([
      ["memory_writes", "Failing", null],
      ["last_restart", "Needs attention", "mark_handled"],
    ]);
    const restart = view.rows[1]!;
    expect(restart.episode).toBe("1796000000000");
    expect(restart.action).toBe("Open the affected chat or scheduled task to try the work again.");
    expect(restart.when).toMatch(/^Since .+, checked .+$/);
    expect(restart.accessibilityLabel).toBe(
      "Last restart. Needs attention. Avalon Flow restarted and skipped some work that arrived while it was offline. Open the affected chat or scheduled task to try the work again.",
    );
  });

  it("reuses the page's own control only where the page can run it", () => {
    const failing = (area: AvalonHostStatusRow["area"]): AvalonHostStatusRow => ({
      ...fine(area),
      state: "failing",
      action: "Something to do.",
    });
    const rows = ["disk_space", "backup", "agents", "connections", "provider_plan"].map((area) =>
      failing(area as AvalonHostStatusRow["area"]),
    );
    const controls = (abilities: typeof can | null) =>
      avalonHostStatusView(rows, NOW, abilities).rows.map((row) => row.control);
    expect(controls(can)).toEqual(["free_space", "back_up", "retry", "open_connections", null]);
    expect(controls(null)).toEqual([null, null, null, "open_connections", null]);
    expect(
      controls({ canFreeSpace: false, canBackUp: false, canRetry: false }).filter(Boolean),
    ).toEqual(["open_connections"]);
  });

  it("offers Mark as handled only on a restart that names its episode", () => {
    const row: AvalonHostStatusRow = { ...fine("last_restart"), state: "needs_attention" };
    expect(avalonHostStatusView([row], NOW, can).rows[0]!.control).toBeNull();
  });

  it("is not all-fine when the server sent nothing", () => {
    expect(avalonHostStatusView([], NOW, can)).toEqual({ rows: [], fine: null });
  });
});

describe("computer notices", () => {
  it("keeps the original time and words but drops a stale action on recovery", () => {
    const event = {
      messageId: `${STORED_ID.noLead}org:since:1` as never,
      createdAt: "2026-12-06T07:15:00.000Z",
      body: "No agent is running",
      waiting: true,
    };
    const down = replace({ ...fine("agents"), state: "failing", action: "Resume an agent." });
    const [before] = avalonComputerNotices([event], down, NOW, can);
    const [after] = avalonComputerNotices([{ ...event, waiting: false }], allFine, NOW, can);
    expect(before).toMatchObject({
      status: "Now: Failing",
      openAgents: true,
      action: "Resume an agent.",
    });
    expect(after).toMatchObject({
      body: event.body,
      when: before?.when,
      status: "Now: Fine",
      openAgents: false,
      action: null,
    });
    expect(after?.active).toBeUndefined();
    const restart = replace({ ...fine("last_restart"), state: "needs_attention", episode: "22" });
    const events = ["11", "22"].map((episode) => ({
      ...event,
      messageId: `${STORED_ID.offline}${episode}` as never,
    }));
    expect(
      avalonComputerNotices(events, restart, NOW, can).map((notice) => notice.active?.control),
    ).toEqual([undefined, "mark_handled"]);
  });
});

describe("avalonHostStatusFailure", () => {
  it("tells a refusal from a failure, which can be retried", () => {
    const refused = new AvalonChatError({ reason: "not_allowed", message: "Only the owner." });
    expect(avalonHostStatusFailure(refused)).toEqual({
      refused: true,
      retry: false,
      text: "Only an owner can see this status.",
    });
    expect(avalonHostStatusFailure(new Error("socket closed"))).toEqual({
      refused: false,
      retry: true,
      text: "Couldn't read the status of Avalon Flow's computer. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
    });
  });

  it("says whether Mark as handled cleared the restart", () => {
    expect(avalonRestartHandledLine({ cleared: true })).toBe("Marked as handled.");
    expect(avalonRestartHandledLine({ cleared: false })).toBe(
      "That restart was already handled or a newer one replaced it.",
    );
  });
});
