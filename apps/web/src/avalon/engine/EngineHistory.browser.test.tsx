import type { AvalonEngineHistoryEntry } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { EngineHistoryView } from "./EngineHistory";

const NOW = Date.parse("2026-12-22T10:05:00+05:30");

const entry = (
  seq: number,
  over: Partial<AvalonEngineHistoryEntry> = {},
): AvalonEngineHistoryEntry => ({
  seq,
  at: NOW - (10 - seq) * 60_000,
  record: { id: "projects:1", kind: "projects", title: "Booking app", one: "Project", own: true },
  op: "edit",
  who: { id: "rhea", name: "Rhea" },
  summary: `Changed field ${seq}`,
  changes: [{ field: "name", label: "Name", from: `Old ${seq}`, to: `New ${seq}` }],
  ...over,
});

/** The Undo window closes by the clock, not by the minute the page was drawn in. */
const clockAtNow = () => {
  vi.setSystemTime(NOW);
  return { [Symbol.dispose]: () => void vi.useRealTimers() };
};

describe("EngineHistoryView", () => {
  it("shows newest three, unfolds earlier entries, loads older pages, and triggers undo", async () => {
    using _clock = clockAtNow();
    const opened: Array<{ readonly id: string; readonly kind: string }> = [];
    const undoneSeqs: number[] = [];
    let loadedMore = 0;

    const entries: ReadonlyArray<AvalonEngineHistoryEntry> = [
      entry(5, {
        record: { id: "tasks:2", kind: "tasks", title: "Build the API", one: "Task", own: false },
        op: "move",
        who: { id: "dev", name: "Dev" },
        via: { kind: "coding_agent", id: "k1", name: "Work laptop" },
        summary: "Moved task “Build the API” from Open to Done",
        changes: [{ field: "stage", label: "Stage", from: "Open", to: "Done" }],
      }),
      entry(4, {
        who: { id: "rhea", name: "Rhea" },
        via: { kind: "agent", id: "chief", name: "Chief of Staff" },
        summary: "Changed Brief",
        changes: [
          {
            field: "brief",
            label: "Brief",
            from: "First draft of the project brief.",
            to: "Updated project brief with milestones.",
            long: true,
          },
        ],
      }),
      entry(3),
      entry(2),
      entry(1),
    ];

    await page.viewport(390, 844);
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineHistoryView
          entries={entries}
          older={2}
          loading={false}
          failed={null}
          loadingMore={false}
          moreProblem={null}
          undoOffer={{ seq: 5, until: NOW + 30_000, allowed: true }}
          undoBusy={false}
          undoProblem={null}
          mayUndo
          online
          now={NOW}
          zone="Asia/Kolkata"
          onLoadEarlier={() => {
            loadedMore += 1;
          }}
          onRetry={() => undefined}
          onOpen={(row) => opened.push(row)}
          onUndo={async (seq) => {
            undoneSeqs.push(seq);
            return { _tag: "undone", seq: 6, wrote: [], say: "Undid last change." };
          }}
        />
      </div>,
    );

    // Only newest 3 entries shown initially.
    expect(screen.container.querySelectorAll("[data-engine-history-seq]").length).toBe(3);
    await expect.element(screen.getByText(/through coding agent “Work laptop”/)).toBeVisible();
    await expect.element(screen.getByText(/through Chief of Staff/)).toBeVisible();

    // Child record opens on click.
    await screen.getByRole("button", { name: "Open Build the API" }).click();
    expect(opened).toEqual([{ id: "tasks:2", kind: "tasks" }]);

    // Undo button calls onUndo with the active seq.
    await screen.getByRole("button", { name: "Undo" }).click();
    expect(undoneSeqs).toEqual([5]);

    // First click on "Earlier changes (4)" expands the 2 held entries without hitting the server.
    await screen.getByRole("button", { name: "Earlier changes (4)" }).click();
    expect(screen.container.querySelectorAll("[data-engine-history-seq]").length).toBe(5);
    expect(loadedMore).toBe(0);

    // Second click loads the remaining 2 from the server.
    await screen.getByRole("button", { name: "Earlier changes (2)" }).click();
    expect(loadedMore).toBe(1);

    // Hide earlier folds back to 3.
    await screen.getByRole("button", { name: "Hide earlier" }).click();
    expect(screen.container.querySelectorAll("[data-engine-history-seq]").length).toBe(3);
  });

  it("offers no Undo once the record can't be read any more", async () => {
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineHistoryView
          entries={[entry(1)]}
          older={0}
          loading={false}
          failed={{ problem: "You can't open this.", retry: false }}
          loadingMore={false}
          moreProblem={null}
          undoOffer={{ seq: 1, until: NOW + 30_000, allowed: true }}
          undoBusy={false}
          undoProblem={null}
          mayUndo
          online
          now={NOW}
          zone="Asia/Kolkata"
          onLoadEarlier={() => undefined}
          onRetry={() => undefined}
          onOpen={() => undefined}
          onUndo={async () => ({ _tag: "refused", reason: "rule", say: "No" })}
        />
      </div>,
    );

    await expect.element(screen.getByText("You can't open this.")).toBeVisible();
    expect(screen.container.querySelectorAll("button").length).toBe(0);
    expect(screen.container.querySelectorAll("[data-engine-history-seq]").length).toBe(0);
  });

  it("explains why undo is unavailable when the server refuses it", async () => {
    using _clock = clockAtNow();
    await using screen = await render(
      <div className="bg-background p-4 text-foreground">
        <EngineHistoryView
          entries={[entry(1)]}
          older={0}
          loading={false}
          failed={null}
          loadingMore={false}
          moreProblem={null}
          undoOffer={{
            seq: 1,
            until: NOW + 30_000,
            allowed: false,
            why: "Once moved to Issued, this can't go back to Draft.",
          }}
          undoBusy={false}
          undoProblem={null}
          mayUndo
          online
          now={NOW}
          zone="Asia/Kolkata"
          onLoadEarlier={() => undefined}
          onRetry={() => undefined}
          onOpen={() => undefined}
          onUndo={async () => ({ _tag: "refused", reason: "rule", say: "No" })}
        />
      </div>,
    );

    expect(screen.container.querySelectorAll("button").length).toBe(0);
    await expect
      .element(screen.getByText("Once moved to Issued, this can't go back to Draft."))
      .toBeVisible();
  });
});
