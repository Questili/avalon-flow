import type { AvalonRecordStream } from "@t3tools/client-runtime/avalon/engine/stream";
import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineHistoryEntry,
  AvalonEngineUndoOffer,
} from "@t3tools/contracts/avalonEngineHistory";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { StillListRead, type EngineHost } from "./engineHost";
import { EngineStream } from "./EngineStream";

const NOW = Date.parse("2026-12-22T10:05:00+05:30");
const { space } = AVALON_ENGINE_SAMPLES.emptySpace;
const record = {
  id: "projects:1",
  kind: "projects",
  rev: 1,
  title: "Booking app",
  cells: {},
  can: [],
};

const moved: AvalonEngineHistoryEntry = {
  seq: 5,
  at: NOW - 60_000,
  record: { id: "tasks:2", kind: "tasks", title: "Build the API", one: "Task", own: false },
  op: "move",
  who: { id: "dev", name: "Dev" },
  via: { kind: "coding_agent", id: "k1", name: "Work laptop" },
  summary: "Moved task “Build the API” from Open to Done",
  changes: [{ field: "stage", label: "Stage", from: "Open", to: "Done" }],
};

function Shown(props: {
  readonly offer: AvalonEngineUndoOffer | null;
  readonly onUndo?: (seq: number) => void;
  readonly onOpen?: EngineHost["open"];
}) {
  const stream = {
    // Closed to this reader, so there is no box to write in here.
    notes: { state: { _tag: "refused" }, removingId: null },
    items: [{ _tag: "change", id: "change:5", at: moved.at, entry: moved }],
    all: true,
    loading: false,
    failed: null,
    earlier: null,
    earlierProblem: null,
    undo: {
      offer: props.offer,
      may: true,
      busy: false,
      problem: null,
      run: async (_m: unknown, seq: number) => {
        props.onUndo?.(seq);
        return { outcome: { _tag: "refused", reason: "rule", say: "No" }, gone: false };
      },
    },
  } as unknown as AvalonRecordStream;
  const host: EngineHost = {
    target: { environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") },
    me: "rhea",
    people: [],
    zone: "Asia/Kolkata",
    now: NOW,
    currency: "INR",
    country: "IN",
    online: true,
    may: true,
    ListRead: StillListRead,
    act: async () => ({ _tag: "done", seq: 1, wrote: [] }),
    saves: 0,
    open: props.onOpen ?? (() => undefined),
  };
  return (
    <div className="bg-background p-4 text-foreground">
      <EngineStream host={host} record={record} space={space} stream={stream} />
    </div>
  );
}

describe("EngineStream", () => {
  it("says who changed what through whom, opens what it is about, and takes back the last change", async () => {
    const opened: unknown[] = [];
    const undone: number[] = [];
    await page.viewport(390, 844);
    await using screen = await render(
      <Shown
        offer={{ seq: 5, until: NOW + 30_000, allowed: true }}
        onUndo={(seq) => undone.push(seq)}
        onOpen={(row) => opened.push(row)}
      />,
    );
    await expect.element(screen.getByText(/through coding agent “Work laptop”/)).toBeVisible();
    await screen.getByRole("button", { name: "Open Build the API" }).click();
    expect(opened).toEqual([{ id: "tasks:2", kind: "tasks" }]);
    await screen.getByRole("button", { name: "Undo" }).click();
    expect(undone).toEqual([5]);
  });

  it("explains why undo is unavailable when the server refuses it", async () => {
    const why = "Once moved to Issued, this can't go back to Draft.";
    await using screen = await render(
      <Shown offer={{ seq: 5, until: NOW + 30_000, allowed: false, why }} />,
    );
    await expect.element(screen.getByText(why)).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo" }).elements()).toEqual([]);
  });
});
