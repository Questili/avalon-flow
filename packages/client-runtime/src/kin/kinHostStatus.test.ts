import { KinChatError, type KinHostStatusRow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinComputerNeedsAttention,
  kinComputerNotices,
  kinHostStatusFailure,
  kinHostStatusView,
  kinRestartHandledLine,
} from "./kinHostStatus.ts";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const fine = (area: KinHostStatusRow["area"], sentence = "Fine here."): KinHostStatusRow => ({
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
const replace = (row: KinHostStatusRow) =>
  allFine.map((one) => (one.area === row.area ? row : one));

describe("kinHostStatusView", () => {
  it("says one quiet line when every area is fine, keeping the last restart's sentence", () => {
    expect(kinComputerNeedsAttention(allFine)).toBe(false);
    const view = kinHostStatusView(allFine, NOW, can);
    expect(view.rows).toEqual([]);
    expect(view.allFine).toMatch(/^Everything is working\. Checked .+\.$/);
    expect(view.lastRestart).toMatch(
      /^Last restart at .+: Avalon Flow restarted after being offline\.$/,
    );
  });

  it("puts failing first, then needs attention, then the fine areas in the server's order", () => {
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
    expect(kinComputerNeedsAttention(rows.filter((row) => row.state !== "failing"))).toBe(true);
    expect(kinComputerNeedsAttention(rows.filter((row) => row.state !== "needs_attention"))).toBe(
      true,
    );
    const view = kinHostStatusView(rows, NOW, can);
    expect(view.allFine).toBeNull();
    expect(view.rows.map((row) => [row.area, row.stateLabel, row.control])).toEqual([
      ["memory_writes", "Failing", null],
      ["last_restart", "Needs attention", "mark_handled"],
      ["memory_online", "Fine", null],
      ["memory_nightly", "Fine", null],
      ["backup", "Fine", null],
      ["disk_space", "Fine", null],
      ["provider_plan", "Fine", null],
      ["agents", "Fine", null],
      ["connections", "Fine", null],
    ]);
    const restart = view.rows[1]!;
    expect(restart.episode).toBe("1796000000000");
    expect(restart.action).toBe("Open the affected chat or scheduled task to try the work again.");
    expect(restart.when).toMatch(/^Since .+, checked .+$/);
    expect(view.rows[2]!.when).toMatch(/^Checked /);
    expect(restart.accessibilityLabel).toBe(
      "Last restart. Needs attention. Avalon Flow restarted and skipped some work that arrived while it was offline. Open the affected chat or scheduled task to try the work again.",
    );
  });

  it("reuses the page's own control only where the page can run it", () => {
    const failing = (area: KinHostStatusRow["area"]): KinHostStatusRow => ({
      ...fine(area),
      state: "failing",
      action: "Something to do.",
    });
    const rows = ["disk_space", "backup", "agents", "connections", "provider_plan"].map((area) =>
      failing(area as KinHostStatusRow["area"]),
    );
    const controls = (abilities: typeof can | null) =>
      kinHostStatusView(rows, NOW, abilities).rows.map((row) => row.control);
    expect(controls(can)).toEqual(["free_space", "back_up", "retry", "open_connections", null]);
    expect(controls(null)).toEqual([null, null, null, "open_connections", null]);
    expect(
      controls({ canFreeSpace: false, canBackUp: false, canRetry: false }).filter(Boolean),
    ).toEqual(["open_connections"]);
  });

  it("offers Mark as handled only on a restart that names its episode", () => {
    const row: KinHostStatusRow = { ...fine("last_restart"), state: "needs_attention" };
    expect(kinHostStatusView([row], NOW, can).rows[0]!.control).toBeNull();
  });

  it("is not all-fine when the server sent nothing", () => {
    expect(kinHostStatusView([], NOW, can)).toEqual({ rows: [], allFine: null, lastRestart: null });
  });
});

describe("computer notices", () => {
  it("keeps the original time and words but drops a stale action on recovery", () => {
    const event = {
      messageId: "kin-no-lead:org:since:1" as never,
      createdAt: "2026-12-06T07:15:00.000Z",
      body: "No agent is running",
      waiting: true,
    };
    const down = replace({ ...fine("agents"), state: "failing", action: "Resume an agent." });
    const [before] = kinComputerNotices([event], down, NOW, can);
    const [after] = kinComputerNotices([{ ...event, waiting: false }], allFine, NOW, can);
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
      messageId: `kin-offline:${episode}` as never,
    }));
    expect(
      kinComputerNotices(events, restart, NOW, can).map((notice) => notice.active?.control),
    ).toEqual([undefined, "mark_handled"]);
  });
});

describe("kinHostStatusFailure", () => {
  it("tells a refusal from a failure, which can be retried", () => {
    const refused = new KinChatError({ reason: "not_allowed", message: "Only the owner." });
    expect(kinHostStatusFailure(refused)).toEqual({
      refused: true,
      retry: false,
      text: "Only the owner or a co-owner can see this status.",
    });
    expect(kinHostStatusFailure(new Error("socket closed"))).toEqual({
      refused: false,
      retry: true,
      text: "Couldn't read the status of Avalon Flow's computer. Check your connection to the server and try again.",
    });
  });

  it("says whether Mark as handled cleared the restart", () => {
    expect(kinRestartHandledLine({ cleared: true })).toBe("Marked as handled.");
    expect(kinRestartHandledLine({ cleared: false })).toBe(
      "That restart was already handled or a newer one replaced it.",
    );
  });
});
