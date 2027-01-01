import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../../state/atom-registry";
import { workspaceDockBottomClearance } from "../../layout/workspace/workspace-tabs-state";
import { avalonOverlayBottom } from "../components/AvalonTab";
import {
  avalonEngineDoneAtom,
  dismissAvalonEngineDone,
  engineDoneHere,
  engineNoticeSpace,
  sayAvalonEngineDone,
  startEngineHistoryUndo,
  watchAvalonEngineDone,
} from "./engineDone";
import { enginePageActions, engineOpenForm } from "./enginePageActions";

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
        enginePageActions({ ...input, done: { ...input.done, space: "tasks" } }).landed,
      ).toBeNull();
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
    const at = sayAvalonEngineDone(tasks, "Tasks updated", () => restore.promise);
    const first = read("tasks")!;
    expect(first.at).toBe(at);
    expect(read("projects")).toBeNull();
    expect(read()).toBeNull();
    const undo = first.back!();
    sayAvalonEngineDone({ ...target, space: "projects" }, "Projects updated", null);
    dismissAvalonEngineDone(at);
    restore.resolve("Tasks restored");
    await undo;
    expect(read("projects")?.text).toBe("Projects updated");

    vi.advanceTimersByTime(AVALON_UNDO_MS / 2);
    expect(read("tasks")).toBeNull();
    expect(read("projects")?.text).toBe("Projects updated");
    vi.advanceTimersByTime(AVALON_UNDO_MS / 2);
    expect(appAtomRegistry.get(avalonEngineDoneAtom)).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps an Undo nobody answered, past a later notice, until it goes through", async () => {
  vi.useFakeTimers();
  try {
    const read = () => appAtomRegistry.get(avalonEngineDoneAtom);
    const tasks = { ...target, space: "tasks" };
    const undo = vi
      .fn<Parameters<typeof sayAvalonEngineDone>[2] & {}>()
      .mockResolvedValueOnce({ again: "No connection" })
      .mockResolvedValueOnce({ again: "Still no connection" })
      .mockResolvedValueOnce("Put back");
    sayAvalonEngineDone(tasks, "Moved", undo);
    await read()!.back!();
    vi.advanceTimersByTime(10 * AVALON_UNDO_MS);
    expect(read()).toMatchObject({ text: "No connection", again: true });

    sayAvalonEngineDone(tasks, "Renamed", null);
    expect(read()).toMatchObject({ text: "Renamed", again: false });
    vi.advanceTimersByTime(AVALON_UNDO_MS);
    expect(read()).toMatchObject({ text: "No connection", again: true });

    const again = read()!.back!;
    await Promise.all([again(), again()]);
    expect(undo).toHaveBeenCalledTimes(2);
    expect(read()?.text).toBe("Still no connection");
    await read()!.back!();
    expect(read()).toMatchObject({ text: "Put back", back: null });
    dismissAvalonEngineDone(read()!.at);
    expect(read()).toBeNull();

    sayAvalonEngineDone(tasks, "Moved", async () => "It was changed since");
    await read()!.back!();
    expect(read()).toMatchObject({ text: "It was changed since", back: null });
    dismissAvalonEngineDone(read()!.at);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps Undo's time behind a sheet, and lets it run on once the tab is left", () => {
  vi.useFakeTimers();
  try {
    const read = () => appAtomRegistry.get(avalonEngineDoneAtom);
    sayAvalonEngineDone({ ...target, space: "tasks" }, "Moved", async () => null);
    let leave = watchAvalonEngineDone(true);
    vi.advanceTimersByTime(AVALON_UNDO_MS / 2);
    leave();
    leave = watchAvalonEngineDone(false);
    vi.advanceTimersByTime(10 * AVALON_UNDO_MS);
    expect(read()?.text).toBe("Moved");
    leave();
    vi.advanceTimersByTime(AVALON_UNDO_MS / 2 - 1);
    expect(read()?.text).toBe("Moved");
    vi.advanceTimersByTime(1);
    expect(read()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("returns form and record notices to their opening Space or Waiting", () => {
  const read = (space?: string) =>
    engineDoneHere(appAtomRegistry.get(avalonEngineDoneAtom), target, space);
  const tasks = engineNoticeSpace("tasks");
  sayAvalonEngineDone({ ...target, space: tasks }, "Added", async () => null, added);
  expect(read("tasks")?.added).toEqual(added);
  expect(read("projects")).toBeNull();
  expect(read()).toBeNull();
  sayAvalonEngineDone(target, "Added", async () => null, added);
  expect(read()?.added).toEqual(added);
  expect(read("tasks")?.added).toEqual(added);

  const waiting = engineNoticeSpace("bills", null);
  sayAvalonEngineDone({ ...target, space: waiting }, "Removed", null);
  expect(read()?.text).toBe("Removed");
  const money = { ...target, space: engineNoticeSpace("bills", "money") };
  const finish = startEngineHistoryUndo(money);
  dismissAvalonEngineDone(read()!.at);
  finish("Taken back");
  expect(read("money")?.text).toBe("Taken back");
  expect(read(engineNoticeSpace("bills"))).toBeNull();

  sayAvalonEngineDone({ ...target, space: "tasks" }, "Tasks updated", null);
  startEngineHistoryUndo(money)("Removed");
  expect(read("money")?.text).toBe("Removed");
  const late = startEngineHistoryUndo(money);
  sayAvalonEngineDone(money, "Saved", null);
  late("Taken back");
  expect(read("money")?.text).toBe("Saved");
  dismissAvalonEngineDone(read("money")!.at);
});

it("opens the whole record for list edits, then resolves a single field or a linked child with the record context", () => {
  const open = vi.fn();
  const show = vi.fn();
  const edit = { ...step, id: "edit" };
  engineOpenForm(sample, open, show)(edit, row);
  expect(open).toHaveBeenCalledWith(row);
  expect(show).not.toHaveBeenCalled();
  const page = AVALON_ENGINE_SAMPLES.invoiceRecord;
  const record = page.blocks.find((block) => block._tag === "record")!;
  const form = engineOpenForm(
    {
      ...page,
      blocks: [
        { ...record, columns: record.columns.map((column) => ({ ...column, editable: true })) },
      ],
    },
    open,
    show,
  );
  form(edit, record.row, "due");
  expect(show.mock.calls[0]![0]).toMatchObject({
    row: record.row,
    stage: "sent",
    currency: "INR",
    doable: { asks: [{ name: "due", start: "2026-12-15" }] },
  });
  const add = { ...step, id: "add", kind: "lines" };
  form(add, null);
  expect(show.mock.calls[1]![0]).toMatchObject({
    doable: add,
    about: record.row,
    row: null,
    currency: "INR",
  });
  form(
    page.about!.can.find((one) => one.id === "void")!,
    record.row,
  );
  expect(show.mock.calls[2]![0]).toMatchObject({ stage: "sent", became: "Void" });
});
