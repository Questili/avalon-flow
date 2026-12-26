import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId, EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../../state/atom-registry";
import { workspaceDockBottomClearance } from "../../layout/workspace/workspace-tabs-state";
import { avalonOverlayBottom } from "../components/AvalonTab";
import {
  avalonEngineDoneAtom,
  dismissAvalonEngineDone,
  engineDoneHere,
  sayAvalonEngineDone,
} from "./engineDone";
import { enginePageActions } from "./enginePageActions";

const target = { environmentId: EnvironmentId.make("phone"), orgId: AvalonOrgId.make("team") };
const sample = AVALON_ENGINE_SAMPLES.invoiceList;
const list = sample.blocks.find((block) => block._tag === "list")!;
const row = list.rows[0]!;
const added = { id: row.id, kind: row.kind, seq: sample.seq };
const step = { id: "generate", kind: row.kind, label: "Receipt", asks: [], confirm: false };

it.each([true, false])(
  "keeps Space actions, column scope and new rows across dock and stack (import: %s)",
  async (mayImport) => {
    for (const onBack of [undefined, () => {}]) {
      const opened: unknown[] = [];
      const input = {
        target,
        onBack,
        page: {
          ...sample,
          blocks: [
            {
              ...list,
              can: [
                { ...step, makes: "receipts" },
                { ...step, id: "many", adds: { what: "lines" } },
              ],
            },
          ],
        },
        done: { ...target, added, at: 23 },
        mayImport,
        mayExport: !mayImport,
        onImport: () => opened.push("import"),
        onExport: () => opened.push("export"),
        onColumn: (column) => opened.push(column),
        open: (record) => opened.push(record.id),
        send: async () => ({
          _tag: "done",
          seq: 1,
          wrote: [{ kind: "receipts", id: "receipt:1", rev: 1 }],
        }),
        sendStep: async () => ({ _tag: "done", seq: 2, wrote: [] }),
      } satisfies Parameters<typeof enginePageActions>[0];
      const actions = enginePageActions(input);
      actions.onImport?.(row.kind);
      actions.onExport?.(null);
      const column = { block: list.id, query: { search: "Nila" } };
      actions.onFill(column, "total");
      expect(opened).toEqual([
        mayImport ? "import" : "export",
        {
          ...target,
          ...column,
          field: "total",
          space: sample.space.space,
          screen: sample.screen.id,
        },
      ]);
      expect(actions.landed).toEqual({ ...added, at: 23 });
      expect(
        enginePageActions({ ...input, target: { ...target, orgId: AvalonOrgId.make("other") } })
          .landed,
      ).toBeNull();
      const move = (by: string) =>
        actions.send([{ do: "move", by, id: row.id, rev: row.rev }], {
          row,
          title: row.title,
          label: by,
          stage: undefined,
          can: [],
          typeOf: () => undefined,
        });
      expect(await move("many")).toMatchObject({ seq: 2 });
      await move("generate");
      expect(opened.slice(2)).toEqual(["receipt:1"]);
    }
  },
);

it("clears the floating iOS dock once and leaves a gap on Android and standalone pages", () => {
  const bottomClearance = workspaceDockBottomClearance({ bottomInset: 34, keyboardHeight: 0 });
  expect(avalonOverlayBottom({ bottomClearance }, 34)).toBe(bottomClearance);
  expect(avalonOverlayBottom({ bottomClearance: 0 }, 0)).toBe(12);
  expect(avalonOverlayBottom(null, 34)).toBe(46);
});

it("keeps Tasks Undo off Projects and protects the next notice from a late swipe or Undo", async () => {
  vi.useFakeTimers();
  try {
    const read = (space?: string) =>
      engineDoneHere(appAtomRegistry.get(avalonEngineDoneAtom), target, space);
    const tasks = { ...target, space: "tasks" };
    const restore = Promise.withResolvers<string | null>();
    sayAvalonEngineDone(tasks, "Tasks updated", () => restore.promise);
    const first = read("tasks")!;
    expect(read("projects")).toBeNull();
    expect(read()).toBeNull();
    const undo = first.back!();
    sayAvalonEngineDone({ ...target, space: "projects" }, "Projects updated", null);
    dismissAvalonEngineDone(first.at);
    restore.resolve("Tasks restored");
    await undo;
    expect(read("projects")?.text).toBe("Projects updated");

    vi.advanceTimersByTime(AVALON_UNDO_MS / 2);
    expect(read("tasks")).toBeNull();
    expect(read("projects")?.text).toBe("Projects updated");
    vi.advanceTimersByTime(AVALON_UNDO_MS / 2);
    expect(read("projects")).toBeNull();

    sayAvalonEngineDone(target, "Added", null, added);
    expect(read()?.added).toEqual(added);
    expect(read("tasks")?.added).toEqual(added);
    dismissAvalonEngineDone(read()!.at);
  } finally {
    vi.useRealTimers();
  }
});
