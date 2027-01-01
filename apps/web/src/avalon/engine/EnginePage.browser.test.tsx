import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act as acting, render } from "../../../test/render";
import { runMainWindowCommand } from "../../shortcuts/dispatcher";
import { ToastProvider } from "../../components/ui/toast";
import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import { StillListRead, type EngineHost } from "./engineHost";
import { AvalonUndoCompany } from "../AvalonUndoCompany";
import { avalonUndoIn, toastAvalonUndo, useAvalonUndoSpace } from "../avalonUndoToast";
import { EnginePage, type EnginePageState } from "./EnginePage";
import { EngineQuickAddForm } from "./EngineQuickAddDialog";

const makeHost = (over: Partial<EngineHost> = {}): EngineHost => ({
  target: { environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") },
  me: "person_rhea",
  people: [
    { id: "person_rhea", name: "Rhea Kapoor" },
    { id: "person_zoya", name: "Zoya Khan" },
    { id: "person_arjun", name: "Arjun Patel" },
  ],
  zone: "Asia/Kolkata",
  now: Date.parse("2026-12-22T10:05:00+05:30"),
  currency: "INR",
  country: "IN",
  online: true,
  may: true,
  ListRead: StillListRead,
  act: async () => ({ _tag: "done", seq: 419, wrote: [] }),
  saves: 0,
  open: () => undefined,
  ...over,
});

const ready = (view: AvalonEnginePageView): EnginePageState => ({
  _tag: "ready",
  page: view,
  readAt: null,
});

function Screen(props: {
  readonly view: AvalonEnginePageView;
  readonly host?: Partial<EngineHost>;
  readonly loading?: boolean;
}) {
  useAvalonUndoSpace(props.view.space.space);
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <EnginePage
        key={props.view.screen.id}
        state={props.loading ? { _tag: "loading" } : ready(props.view)}
        record={null}
        host={makeHost(props.host)}
        main={false}
      />
    </div>
  );
}

/** The quick add of the empty Space's one kind, as the command palette opens it. */
function QuickAdd(props: { readonly host: Partial<EngineHost> }) {
  const [open, setOpen] = useState(true);
  const buttons = AVALON_ENGINE_SAMPLES.emptySpace.blocks.find((one) => one._tag === "buttons")!;
  return (
    <ToastProvider>
      {open ? (
        <EngineQuickAddForm
          option={{
            space: "stock",
            spaceName: "Stock",
            kind: "items",
            one: "Item",
            many: "Items",
            doable: buttons.can[0]!,
            prefilled: [],
            sameSpace: false,
          }}
          about={undefined}
          host={makeHost(props.host)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </ToastProvider>
  );
}

/** A record's own page with two fields typed in place, and an answer given when the test says so. */
function typedRecord() {
  const text = (name: string, label: string) => ({
    name,
    label,
    type: { _tag: "text" as const },
    worked: false,
    editable: true,
  });
  const row = {
    id: "items:1",
    kind: "items",
    rev: 1,
    title: "Blue thread",
    cells: { name: "Blue thread", shelf: "A1" },
    can: ["edit"],
  };
  const view: AvalonEnginePageView = {
    ...AVALON_ENGINE_SAMPLES.emptySpace,
    about: { row, can: [{ id: "edit", kind: "items", label: "Edit", asks: [], confirm: false }] },
    screen: { id: "item", title: "Blue thread" },
    blocks: [
      {
        _tag: "record",
        id: "item.record",
        row,
        columns: [text("name", "Name"), text("shelf", "Shelf")],
      },
    ],
  };
  const sent: AvalonEngineCommand[] = [];
  let answer: (said: AvalonEngineAnswer) => void = () => undefined;
  const act: EngineHost["act"] = (commands) => {
    sent.push(...commands);
    return new Promise((resolve) => (answer = resolve));
  };
  return { view, sent, act, answer: (said: AvalonEngineAnswer) => answer(said) };
}

const BACK: Readonly<Record<string, Pick<AvalonEngineDoable, "back">>> = {
  start: { back: { open: "reopen" } },
  reopen: { back: { doing: "start" } },
};

/** The task board, with saves answered and pages read again only when the test says so. */
function slowBoard() {
  const sample = AVALON_ENGINE_SAMPLES.taskBoard;
  const sent: Array<{
    readonly command: AvalonEngineCommand | undefined;
    readonly answer: (said: AvalonEngineAnswer) => void;
  }> = [];
  const act: EngineHost["act"] = ([command]) =>
    new Promise((answer) => void sent.push({ command, answer }));
  return {
    sent,
    act,
    saved: (id: string, rev: number): AvalonEngineAnswer => ({
      _tag: "done",
      seq: 418 + rev,
      wrote: [{ id, kind: "tasks", rev }],
    }),
    /** The page once it holds this record in this stage. */
    read: (id: string, stage: string, rev: number): AvalonEnginePageView => ({
      ...sample,
      seq: sample.seq + rev,
      blocks: sample.blocks.map((block) =>
        block._tag !== "list"
          ? block
          : {
              ...block,
              can: block.can.map((one) => ({ ...one, ...BACK[one.id] })),
              rows: block.rows.map((row) =>
                row.id === id
                  ? {
                      ...row,
                      rev,
                      cells: { ...row.cells, stage },
                      can: ["edit", "finish", stage === "open" ? "start" : "reopen"],
                    }
                  : row,
              ),
            },
      ),
    }),
  };
}

describe("EnginePage", () => {
  it("opens the clicked fields immediately, then replaces them and dates the offline record", async () => {
    await page.viewport(1440, 900);
    const readAt = Date.parse("2026-12-20T10:10:00Z");
    const warmed: string[] = [];
    let opened: string | null = null;
    const show = (record: EnginePageState | null, online = true) => (
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <EnginePage
          state={{ _tag: "ready", page: AVALON_ENGINE_SAMPLES.taskBoard, readAt }}
          record={record}
          prefetchRecord={(id) => warmed.push(id)}
          host={makeHost({ online, open: (row) => (opened = row?.id ?? null) })}
          main={false}
        />
      </div>
    );
    await using screen = await render(show(null));
    const card = screen.container.querySelector<HTMLElement>('[data-avalon-row="tasks:2"]')!;
    await userEvent.hover(card);
    await expect.poll(() => warmed).toContain("tasks:2");
    warmed.length = 0;
    screen.container.querySelector<HTMLElement>('[data-avalon-row="tasks:1"]')!.focus();
    card.focus();
    expect(warmed).toEqual([]);
    await expect.poll(() => warmed).toEqual(["tasks:2"]);
    await userEvent.keyboard("{Enter}");
    expect(opened).toBe("tasks:2");
    await screen.rerender(show({ _tag: "loading", id: opened }));
    const pane = screen.getByRole("complementary");
    await expect.element(pane.getByRole("heading", { name: "Book the van" })).toBeVisible();
    await expect.element(pane.getByText("Not started")).toBeVisible();
    await expect.element(pane.getByText("Diwali stall")).toBeVisible();
    expect(pane.getByRole("button", { name: /More for/ }).elements()).toHaveLength(0);
    await page.viewport(390, 844);
    await screen.rerender(show({ _tag: "loading", id: opened }, false));
    expect(pane.getByText(/This is how it was/).element().textContent).toContain(
      formatAvalonWhen(readAt, "dateTime"),
    );
    const later = makeHost().now;
    const board = AVALON_ENGINE_SAMPLES.taskBoard;
    const row = board.blocks.find((one) => one._tag === "list")!.rows[1]!;
    const full = {
      ...board,
      screen: { id: "task", title: "Book the blue van" },
      about: { row, can: [] },
      blocks: [],
    };
    await screen.rerender(show({ _tag: "ready", page: full, readAt: later }, false));
    await expect.element(pane.getByRole("heading", { name: "Book the blue van" })).toBeVisible();
    expect(pane.getByText("Diwali stall").elements()).toHaveLength(0);
    expect(pane.getByText(/This is how it was/).element().textContent).toContain(
      formatAvalonWhen(later, "time"),
    );
    await screen.rerender(show({ _tag: "gone" }));
    expect(pane.getByText("Book the van").elements()).toHaveLength(0);
  });

  it("has one row of tabs in a Space with parts: its lists start short and open whole", async () => {
    const sample = AVALON_ENGINE_SAMPLES.invoiceList;
    const [mine] = sample.blocks.filter((one) => one._tag === "list");
    const rows = Array.from({ length: 8 }, (_, at) => ({
      ...mine!.rows[0]!,
      id: `invoices:${at}`,
      title: `Invoice ${at}`,
    }));
    const list = { ...mine!, columns: [], label: "Owed to you", rows, count: 8 };
    const view: AvalonEnginePageView = {
      ...sample,
      blocks: [
        list,
        { ...list, id: "home.none", label: "Drafts", rows: [], count: 0 },
        { ...list, id: "home.paid", label: "Paid", rows: rows.slice(6), count: 2 },
      ],
    };
    await using _screen = await render(
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <EnginePage
          state={ready(view)}
          record={null}
          host={makeHost()}
          main={false}
          place={{
            name: "Money",
            tabs: [
              { id: "a", space: "money", label: null, current: true },
              { id: "b", space: "bank", label: "Bank", current: false },
            ],
            onTab: () => undefined,
          }}
        />
      </div>,
    );
    await expect.element(page.getByRole("button", { name: /^Owed to you/ })).toBeVisible();
    expect(page.getByRole("group", { name: "Lists" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /^Drafts/ }).elements()).toHaveLength(0);
    expect(page.getByText("Invoice 3").elements()).toHaveLength(0);
    await page.getByRole("button", { name: /^Owed to you/ }).click();
    await expect.element(page.getByText("Invoice 7")).toBeVisible();
    expect(page.getByRole("button", { name: /^Paid/ }).elements()).toHaveLength(0);
    await page.getByRole("button", { name: /^Back to/ }).click();
    await expect.element(page.getByRole("button", { name: /^Paid/ })).toBeVisible();
  });

  it("says which field is missing, keeps the keyboard there, and sends once it is filled", async () => {
    const sent: AvalonEngineCommand[] = [];
    await using screen = await render(
      <Screen
        view={AVALON_ENGINE_SAMPLES.emptySpace}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect.element(dialog.getByText("Fill this in.")).toBeVisible();
    const name = dialog.getByRole("textbox", { name: "Name" });
    await expect.element(name).toHaveFocus();
    expect(sent).toEqual([]);
    await userEvent.keyboard("Blue thread{Enter}");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual({ do: "add", kind: "items", with: { name: "Blue thread" } });
  });

  it("adds one after another from a Space's list, and takes back each of them", async () => {
    const sent: AvalonEngineCommand[] = [];
    const undoes: Array<number | undefined> = [];
    await using screen = await render(
      <Screen
        view={AVALON_ENGINE_SAMPLES.emptySpace}
        host={{
          act: async (commands, _uploads, undoing) => {
            sent.push(...commands);
            undoes.push(undoing);
            const at = sent.length;
            return {
              _tag: "done",
              seq: 400 + at,
              wrote:
                commands[0]?.do === "add" ? [{ id: `items:${at}`, kind: "items", rev: 1 }] : [],
            };
          },
        }}
      />,
    );
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    const name = dialog.getByRole("textbox", { name: "Name" });
    const another = dialog.getByRole("button", { name: "Save and add another" });
    await name.fill("Blue thread");
    await another.click();
    await expect.element(dialog.getByText("Added so far: 1")).toBeVisible();
    await expect.element(name).toHaveValue("");
    await expect.element(name).toHaveFocus();
    await name.fill("Red thread");
    await another.click();
    await expect.element(dialog.getByText("Added so far: 2")).toBeVisible();
    const undo = dialog.getByRole("button", { name: "Undo" });
    await undo.click();
    await expect.element(dialog.getByText("Added so far: 1")).toBeVisible();
    await undo.click();
    await expect.element(dialog.getByText(/Added so far/)).not.toBeInTheDocument();
    expect(sent).toEqual([
      { do: "add", kind: "items", with: { name: "Blue thread" } },
      { do: "add", kind: "items", with: { name: "Red thread" } },
      { do: "reverse", id: "items:2" },
      { do: "reverse", id: "items:1" },
    ]);
    expect(undoes).toEqual([undefined, undefined, 402, 401]);
  });

  it("says what was quick-added with an Undo that removes it", async () => {
    const sent: Array<readonly [AvalonEngineCommand | undefined, number | undefined]> = [];
    const act: EngineHost["act"] = async ([command], _uploads, undoing) => {
      sent.push([command, undoing]);
      const wrote = command?.do === "add" ? [{ id: "items:7", kind: "items", rev: 1 }] : [];
      return { _tag: "done", seq: 420, wrote };
    };
    await using _screen = await render(<QuickAdd host={{ act }} />);
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Blue thread");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.element(page.getByText("Removed", { exact: true })).toBeVisible();
    expect(sent).toEqual([
      [{ do: "add", kind: "items", with: { name: "Blue thread" } }, undefined],
      [{ do: "reverse", id: "items:7" }, 420],
    ]);
  });

  it("offers no Undo for a save that lands once another company or person is on screen", async () => {
    const place = { environmentId: "env", orgId: "org", personId: "person_rhea" };
    onTestFinished(() => avalonUndoIn(place));
    avalonUndoIn(place);
    const answers: Array<() => void> = [];
    const act: EngineHost["act"] = () =>
      new Promise((resolve) =>
        answers.push(() =>
          resolve({
            _tag: "done",
            seq: 420,
            wrote: [{ id: "items:7", kind: "items", rev: 1 }],
          }),
        ),
      );
    const undo = page.getByRole("button", { name: "Undo" });
    const save = async () => {
      const dialog = page.getByRole("dialog", { name: "Add item" });
      await dialog.getByRole("textbox", { name: "Name" }).fill("Blue thread");
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await expect.poll(() => answers.length).toBe(1);
    };
    const list = (host: Partial<EngineHost>) => (
      <ToastProvider>
        <Screen view={AVALON_ENGINE_SAMPLES.emptySpace} host={{ act, ...host }} />
      </ToastProvider>
    );
    {
      await using screen = await render(list({}));
      await screen.getByRole("button", { name: "Add item" }).first().click();
      await save();
      avalonUndoIn({ ...place, orgId: "other" });
      answers.pop()!();
      await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
      expect(undo.elements()).toEqual([]);
    }
    avalonUndoIn(place);
    await using screen = await render(<QuickAdd host={{ act }} />);
    await save();
    // The form is drawn again as whoever is there now, and the save is still the first person's.
    avalonUndoIn({ ...place, personId: "person_zoya" });
    await screen.rerender(<QuickAdd host={{ act, me: "person_zoya" }} />);
    answers.pop()!();
    await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
    expect(undo.elements()).toEqual([]);
  });

  it("offers a quick add's Undo only while its own company and person are on screen", async () => {
    const place = { environmentId: "env", orgId: "org", personId: "person_rhea" };
    onTestFinished(() => avalonUndoIn(place));
    const sent: Array<string | undefined> = [];
    const act: EngineHost["act"] = async ([command]) => {
      sent.push(command?.do);
      return { _tag: "done", seq: 420, wrote: [{ id: "items:7", kind: "items", rev: 1 }] };
    };
    const quickAdd = (key: string) => (
      <>
        <AvalonUndoCompany />
        <QuickAdd key={key} host={{ act }} />
      </>
    );
    await using screen = await render(quickAdd("1"), { router: "/avalon/env/org/files" });
    const undo = page.getByRole("button", { name: "Undo" });
    const add = async () => {
      const dialog = page.getByRole("dialog", { name: "Add item" });
      await dialog.getByRole("textbox", { name: "Name" }).fill("Blue thread");
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
    };
    const go = (path: string) => acting(() => screen.router!.navigate({ to: path }));
    await add();
    await go("/avalon/env/org/engine/stock");
    await expect.element(undo).toBeVisible();
    await go("/avalon/env/other/engine/stock");
    await expect.element(undo).not.toBeInTheDocument();
    // Saved for the first company once the other one is on screen: said, with nothing to press.
    await screen.rerender(quickAdd("2"));
    await add();
    expect(undo.elements()).toEqual([]);
    await go("/avalon/env/org/files");
    await screen.rerender(quickAdd("3"));
    await add();
    await expect.element(undo).toBeVisible();
    // The host answers who this is, and then it is somebody else.
    avalonUndoIn(place);
    await expect.element(undo).toBeVisible();
    avalonUndoIn({ ...place, personId: "person_zoya" });
    await expect.element(undo).not.toBeInTheDocument();
    expect(sent).toEqual(["add", "add", "add"]);
  });

  it("picks a state by its code, and takes plain words where no states are known", async () => {
    const sent: AvalonEngineCommand[] = [];
    const add = {
      id: "add",
      kind: "items",
      label: "Add item",
      confirm: false,
      asks: [
        { name: "where", label: "Where from", type: { _tag: "text", as: "place" }, need: true },
      ],
    } as const;
    const view: AvalonEnginePageView = {
      ...AVALON_ENGINE_SAMPLES.emptySpace,
      blocks: [{ _tag: "buttons", id: "home.do", can: [add] }],
    };
    const act: EngineHost["act"] = async (commands) => {
      sent.push(...commands);
      return { _tag: "done", seq: 419, wrote: [] };
    };
    await using screen = await render(<Screen view={view} host={{ act }} />);
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("combobox", { name: "Where from" }).fill("29");
    await page.getByRole("option", { name: /Karnataka/ }).click();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect
      .poll(() => sent)
      .toEqual([{ do: "add", kind: "items", with: { where: "Karnataka" } }]);
    await expect.element(dialog).not.toBeInTheDocument();
    await screen.rerender(<Screen view={view} host={{ act, country: "GB" }} />);
    await screen.getByRole("button", { name: "Add item" }).first().click();
    await expect
      .element(page.getByRole("dialog").getByRole("textbox", { name: "Where from" }))
      .toBeVisible();
  });

  it("shows why a move is refused, and opens the record that would let it through", async () => {
    const opened: string[] = [];
    const refused: AvalonEngineAnswer = {
      _tag: "refused",
      say: "Finish every step before this task is done.",
      step: 0,
      fix: [{ id: "steps:4", kind: "steps", rev: 1, title: "Check the size", cells: {}, can: [] }],
    };
    await using screen = await render(
      <Screen
        view={AVALON_ENGINE_SAMPLES.projectPage}
        host={{ act: async () => refused, open: (row) => opened.push(row?.id ?? "") }}
      />,
    );
    await screen.getByRole("button", { name: /Mark done: Photograph the new menu/ }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("Finish every step before this task is done.");
    await dialog.getByRole("button", { name: "Check the size" }).click();
    expect(opened).toEqual(["steps:4"]);
  });

  it("opens the whole form when one detail can't be saved without another", async () => {
    const { view, sent, act, answer } = typedRecord();
    const asks = (["name", "shelf"] as const).map((name) => ({
      name,
      label: name === "name" ? "Name" : "Shelf",
      type: { _tag: "text" as const },
      need: false,
    }));
    const about = { ...view.about!, can: [{ ...view.about!.can[0]!, asks }] };
    await using screen = await render(<Screen view={{ ...view, about }} host={{ act }} />);
    await screen.getByRole("textbox", { name: "Shelf" }).fill("B2");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(1);
    answer({ _tag: "refused", say: "Shelf B is for ribbon.", step: 0, field: "shelf", fix: [] });
    const dialog = page.getByRole("dialog", { name: "Edit" });
    const shelf = dialog.getByRole("textbox", { name: "Shelf" });
    await expect.element(shelf).toHaveValue("B2");
    await expect.element(dialog.getByText("Shelf B is for ribbon.")).toBeVisible();
    await expect.element(shelf).toHaveFocus();
    await dialog.getByRole("textbox", { name: "Name" }).fill("Blue ribbon");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect
      .poll(() => sent[1])
      .toEqual({ do: "edit", id: "items:1", rev: 1, with: { name: "Blue ribbon", shelf: "B2" } });
  });

  it("moves a board's card with the keyboard, by the move that ends in that lane", async () => {
    const sent: AvalonEngineCommand[] = [];
    await page.viewport(1440, 900);
    await using screen = await render(
      <Screen
        view={AVALON_ENGINE_SAMPLES.taskBoard}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    const card = () =>
      screen.container.querySelector<HTMLElement>('[data-avalon-row="tasks:2"]:not([inert] *)');
    card()!.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent).toEqual([{ do: "move", id: "tasks:2", rev: 1, by: "start" }]);
    await expect.poll(() => document.activeElement === card()).toBe(true);
  });

  it("holds a card where it was put, and where Undo put it, until the page says so", async () => {
    const { sent, act, saved, read } = slowBoard();
    await page.viewport(1440, 900);
    const shown = (view: AvalonEnginePageView) => (
      <ToastProvider>
        <Screen view={view} host={{ act, scope: "slow" }} />
      </ToastProvider>
    );
    await using screen = await render(shown(read("tasks:2", "open", 1)));
    const cardOf = (id: string) =>
      screen.container.querySelector<HTMLElement>(`[data-avalon-row="${id}"]:not([inert] *)`);
    const laneOf = (id: string) =>
      cardOf(id)?.closest("section[aria-label]")?.getAttribute("aria-label");
    const move = async (id: string, way: "Left" | "Right" = "Right") => {
      cardOf(id)!.focus();
      await userEvent.keyboard(`{Shift>}{Arrow${way}}{/Shift}`);
    };
    const van = "tasks:2";
    const tick = screen.getByRole("button", { name: /: Book the van$/ });
    const menu = screen.getByRole("button", { name: "More for Book the van" });

    await move(van);
    await expect.poll(() => laneOf(van)).toBe("In progress, 3");
    // Nothing else is done to it meanwhile, though the move doesn't finish it.
    await expect.element(tick).toHaveAttribute("aria-disabled", "true");
    await expect.element(menu).toBeDisabled();
    // Another card doesn't wait for it.
    await move("tasks:4");
    await expect.poll(() => laneOf("tasks:4")).toBe("In progress, 4");
    expect(sent.map((one) => one.command?.do === "move" && one.command.id)).toEqual([
      van,
      "tasks:4",
    ]);
    sent[1]!.answer({ _tag: "refused", say: "Not yet.", step: 0, fix: [] });
    await expect.poll(() => laneOf("tasks:4")).toBe("Not started, 1");
    await userEvent.keyboard("{Escape}");

    // Saved, and the page is still the one from before it.
    sent[0]!.answer(saved(van, 2));
    const undo = page.getByRole("button", { name: "Undo" });
    await undo.click();
    await expect.poll(() => laneOf(van)).toBe("Not started, 2");
    await expect.poll(() => sent.length).toBe(3);
    sent[2]!.answer({ _tag: "refused", say: "This changed.", step: 0, fix: [] });
    await expect.poll(() => laneOf(van)).toBe("In progress, 3");

    // The page has it, and is then slow to show what Undo did.
    await screen.rerender(shown(read(van, "doing", 2)));
    await expect.element(menu).toBeEnabled();
    await move(van, "Left");
    await expect.poll(() => sent.length).toBe(4);
    sent[3]!.answer(saved(van, 3));
    await screen.rerender(shown(read(van, "open", 3)));
    await undo.click();
    await expect.poll(() => laneOf(van)).toMatch(/^In progress/);
    await expect.poll(() => sent.length).toBe(5);
    sent[4]!.answer(saved(van, 4));
    await expect.element(page.getByText("Put back")).toBeVisible();
    expect(laneOf(van)).toMatch(/^In progress/);
    await expect.element(menu).toBeDisabled();
    await screen.rerender(shown(read(van, "doing", 4)));
    await expect.element(menu).toBeEnabled();
  });

  it("retires a Tasks change and its keyboard Undo on Projects but keeps global Undo", async () => {
    const { sent, act, saved, read } = slowBoard();
    const tasks = read("tasks:2", "open", 1);
    const projects = { ...tasks, space: { ...tasks.space, space: "projects", name: "Projects" } };
    const show = (view: AvalonEnginePageView) => (
      <ToastProvider>
        <Screen view={view} host={{ act }} />
      </ToastProvider>
    );
    await page.viewport(1440, 900);
    await using screen = await render(show(tasks));
    const undo = page.getByRole("button", { name: "Undo" });
    const key = () =>
      runMainWindowCommand(
        "thread.undo",
        new KeyboardEvent("keydown", { key: "z", ctrlKey: true }),
      );
    screen.container
      .querySelector<HTMLElement>('[data-avalon-row="tasks:2"]:not([inert] *)')!
      .focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent.length).toBe(1);
    sent[0]!.answer(saved("tasks:2", 2));
    await expect.element(undo).toBeVisible();

    await screen.rerender(show(projects));
    expect(key()).toBe(false);
    expect(sent).toHaveLength(1);
    await expect.element(undo).not.toBeInTheDocument();

    toastAvalonUndo({ title: "Added", timeout: 8000, undone: "Removed", undo: async () => null });
    await expect.element(undo).toBeVisible();
    await screen.rerender(show(tasks));
    expect(key()).toBe(true);
    await expect.element(page.getByText("Removed", { exact: true })).toBeVisible();
  });

  it("keeps Undo across screens in one Space and reports a refusal after leaving it", async () => {
    const tasks = AVALON_ENGINE_SAMPLES.taskBoard;
    const show = (view: AvalonEnginePageView) => (
      <ToastProvider>
        <Screen view={view} />
      </ToastProvider>
    );
    await using screen = await render(show(tasks));
    const restore = Promise.withResolvers<string>();
    toastAvalonUndo({
      space: tasks.space.space,
      title: "Tasks updated",
      timeout: 8000,
      undone: "Tasks restored",
      undo: () => restore.promise,
    });
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    await screen.rerender(show({ ...tasks, screen: { ...tasks.screen, id: "other" } }));
    expect(
      runMainWindowCommand(
        "thread.undo",
        new KeyboardEvent("keydown", { key: "z", metaKey: true }),
      ),
    ).toBe(true);
    await screen.rerender(show(AVALON_ENGINE_SAMPLES.emptySpace));
    await expect.element(undo).not.toBeInTheDocument();
    restore.resolve("Someone else changed this task.");
    await expect.element(page.getByText("Someone else changed this task.")).toBeVisible();
  });

  it("keeps an Undo nobody answered with Try again until it goes through or its Space is left", async () => {
    const tasks = AVALON_ENGINE_SAMPLES.taskBoard;
    const show = (view: AvalonEnginePageView) => (
      <ToastProvider>
        <Screen view={view} />
      </ToastProvider>
    );
    await using screen = await render(show(tasks));
    const undo = vi
      .fn<() => Promise<string | null | { readonly again: string }>>()
      .mockResolvedValue({ again: "No connection." });
    const moved = {
      space: tasks.space.space,
      title: "Tasks updated",
      timeout: 8000,
      undone: "Tasks restored",
      undo,
    };
    const press = () => page.getByRole("button", { name: "Undo", exact: true }).click();
    const again = page.getByRole("button", { name: "Try again" });
    toastAvalonUndo(moved);
    await press();
    await expect.element(page.getByText("No connection.")).toBeVisible();
    await again.click();
    await expect.poll(() => undo.mock.calls.length).toBe(2);
    undo.mockResolvedValue(null);
    await expect.element(again).toBeEnabled();
    await again.click();
    await expect.element(page.getByText("Tasks restored")).toBeVisible();
    await expect.element(again).not.toBeInTheDocument();

    undo.mockResolvedValue({ again: "No connection." });
    toastAvalonUndo(moved);
    await press();
    await expect.element(again).toBeVisible();
    await screen.rerender(show(AVALON_ENGINE_SAMPLES.emptySpace));
    await expect.element(again).not.toBeInTheDocument();
  });

  it("keeps a draft's Undo through the sandbox reload after an act", async () => {
    const view = AVALON_ENGINE_SAMPLES.emptySpace;
    const sent: AvalonEngineCommand[] = [];
    const { target, me } = makeHost();
    avalonUndoIn({ ...target, personId: me });
    const host = {
      scope: JSON.stringify([view.space.space, 1, 0]),
      me: "sample",
      undoPersonId: me,
      act: async (commands) => {
        sent.push(...commands);
        const also = commands[0]?.do === "reverse" ? "Also removed the bank match." : undefined;
        return { _tag: "done", seq: 420, wrote: [{ id: "items:7", kind: "items", rev: 1 }], also };
      },
    } satisfies Partial<EngineHost>;
    const show = (loading: boolean, saves: number) => (
      <ToastProvider>
        <Screen view={view} loading={loading} host={{ ...host, saves }} />
      </ToastProvider>
    );
    await using screen = await render(show(false, 0));
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Blue thread");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    const undo = page.getByRole("button", { name: "Undo" });
    await expect.element(undo).toBeVisible();
    await screen.rerender(show(true, 1));
    await screen.rerender(show(false, 1));
    await undo.click();
    await expect.element(page.getByText("Removed", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Also removed the bank match.")).toBeVisible();
    expect(sent.at(-1)).toEqual({ do: "reverse", id: "items:7" });
  });

  it("shows what was just done only among the records it was done to, and to who may do it", async () => {
    const { sent, act } = slowBoard();
    const view = AVALON_ENGINE_SAMPLES.taskBoard;
    await page.viewport(1440, 900);
    await using screen = await render(<Screen view={view} host={{ act, scope: "draft" }} />);
    const card = () =>
      screen.container.querySelector<HTMLElement>('[data-avalon-row="tasks:2"]:not([inert] *)')!;
    const lane = () => card().closest("section[aria-label]")?.getAttribute("aria-label");
    const move = async () => {
      card().focus();
      await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    };
    await move();
    await expect.poll(lane).toBe("In progress, 3");
    await screen.rerender(<Screen view={view} host={{ act, scope: "live" }} />);
    await expect.poll(lane).toBe("Not started, 2");

    await screen.rerender(<Screen view={view} host={{ act, scope: "live", may: false }} />);
    await move();
    expect(lane()).toBe("Not started, 2");
    expect(sent).toHaveLength(1);
  });

  it.each(["rows", "board"] as const)(
    "near the end of its %s asks for more only where they'd show",
    async (view) => {
      const onMore = vi.fn();
      const sample = AVALON_ENGINE_SAMPLES.taskBoard;
      const blocks = sample.blocks.map((one) =>
        one._tag === "list" ? { ...one, count: 300, views: [view], by: "stage" } : one,
      );
      const ListRead: EngineHost["ListRead"] = (props) => (
        <StillListRead {...props}>
          {(read) => props.children({ ...read, more: onMore })}
        </StillListRead>
      );
      await using screen = await render(
        <Screen view={{ ...sample, blocks }} host={{ ListRead }} />,
      );
      // What a page brings to a lane out of sight leaves the end where it was, and would ask again.
      const more = screen.getByRole("button", { name: "Show more" });
      await expect.element(more).toBeInTheDocument();
      more.element().scrollIntoView();
      if (view === "board") await more.click();
      await expect.poll(() => onMore.mock.calls.length).toBe(1);
    },
  );

  it("ticks a checklist step in place and closes an open record pane on Escape", async () => {
    const sent: AvalonEngineCommand[] = [];
    const opened: Array<string | null> = [];
    const stepsRecord: AvalonEnginePageView = {
      ...AVALON_ENGINE_SAMPLES.emptySpace,
      about: {
        row: { id: "tasks:4", kind: "tasks", rev: 1, title: "Name a contact", cells: {}, can: [] },
        can: [],
      },
      screen: { id: "task", title: "Name a contact" },
      blocks: [
        {
          _tag: "list",
          id: "task.steps",
          label: "Steps",
          kind: "steps",
          views: ["rows"],
          facts: { check: "ticked" },
          columns: [
            {
              name: "what",
              label: "Step",
              type: { _tag: "text" },
              worked: false,
              editable: true,
            },
            {
              name: "ticked",
              label: "Done",
              type: {
                _tag: "choice",
                of: [
                  { id: "yes", label: "Yes" },
                  { id: "no", label: "No" },
                ],
              },
              worked: false,
              editable: true,
            },
          ],
          can: [{ id: "edit", kind: "steps", label: "Edit step", asks: [], confirm: false }],
          rows: [
            {
              id: "steps:1",
              kind: "steps",
              rev: 2,
              title: "Check the old email",
              cells: { what: "Check the old email", ticked: "no" },
              can: ["edit"],
            },
          ],
          count: 1,
          empty: "No steps yet.",
        },
      ],
    };
    await using screen = await render(
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <EnginePage
          state={ready(AVALON_ENGINE_SAMPLES.emptySpace)}
          record={ready(stepsRecord)}
          host={makeHost({
            act: async (commands) => {
              sent.push(...commands);
              return { _tag: "done", seq: 420, wrote: [{ id: "steps:1", kind: "steps", rev: 3 }] };
            },
            open: (row) => opened.push(row?.id ?? null),
          })}
          main={false}
        />
      </div>,
    );
    await screen.getByRole("button", { name: "Mark done: Check the old email" }).click();
    await expect
      .poll(() => sent)
      .toEqual([{ do: "edit", id: "steps:1", rev: 2, with: { ticked: "yes" } }]);
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => opened).toEqual([null]);
  });

  it.each([
    ["en", "KWD", "13.250", 13250, "1.5", 1.5],
    ["en", "BHD", "250.000", 250000, "1.5", 1.5],
    ["de", "KWD", "13,250", 13250, "1,200", 1.2],
    ["de", "KWD", "13,250", 13250, "1,234", 1.234],
  ] as const)(
    "saves money and fractional quantities typed inline in %s (%s) -> %s",
    async (locale, currency, price, minor, quantity, expectedQuantity) => {
      const { view, sent, act, answer } = typedRecord();
      const row = {
        ...view.about!.row,
        cells: {
          price: { _tag: "money" as const, amounts: [{ minor: 12500, currency }] },
          quantity: 1.25,
        },
      };
      const item: AvalonEnginePageView = {
        ...view,
        about: { ...view.about!, row },
        blocks: [
          {
            _tag: "record",
            id: "item.record",
            row,
            columns: [
              {
                name: "price",
                label: "Price",
                type: { _tag: "money" },
                editable: true,
                worked: false,
              },
              {
                name: "quantity",
                label: "Quantity",
                type: { _tag: "number", places: 3 },
                editable: true,
                worked: false,
              },
            ],
          },
        ],
      };
      await using screen = await render(<Screen view={item} host={{ act, currency }} />, {
        locale,
      });
      const amount = screen.getByRole("textbox", { name: "Price" });
      const qty = screen.getByRole("textbox", { name: "Quantity" });
      await expect
        .element(amount)
        .toHaveValue(`${currency}\u00a0${locale === "de" ? "12,500" : "12.500"}`);
      await expect.element(qty).toHaveValue(locale === "de" ? "1,25" : "1.25");
      await amount.fill(price);
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => sent[0]).toMatchObject({ with: { price: { minor, currency } } });
      answer({ _tag: "done", seq: 420, wrote: [{ id: row.id, kind: row.kind, rev: 2 }] });
      await qty.fill(quantity);
      await userEvent.keyboard("{Enter}");
      await expect.poll(() => sent[1]).toMatchObject({ with: { quantity: expectedQuantity } });
      answer({ _tag: "done", seq: 421, wrote: [{ id: row.id, kind: row.kind, rev: 3 }] });
    },
  );

  it("keeps what is typed in a record's field until it is saved", async () => {
    const { view, sent, act, answer } = typedRecord();
    await using screen = await render(<Screen view={view} host={{ act }} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    const shelf = screen.getByRole("textbox", { name: "Shelf" });
    await name.fill("Red thread");
    // Going to the next field saves the first; what is typed there meanwhile stays.
    await shelf.fill("B2");
    await expect.poll(() => sent.length).toBe(1);
    await expect.element(shelf).toHaveValue("B2");
    answer({ _tag: "refused", say: "Someone changed this.", step: 0, fix: [] });
    await expect
      .element(page.getByRole("dialog").getByRole("alert"))
      .toHaveTextContent("Someone changed this.");
    await userEvent.keyboard("{Escape}");
    await expect.element(name).toHaveValue("Red thread");

    await name.fill("Green thread");
    await screen.rerender(<Screen view={view} host={{ act, online: false }} />);
    await expect.element(name).toHaveValue("Green thread");
    await screen.rerender(<Screen view={view} host={{ act }} />);
    await expect.element(name).toHaveValue("Green thread");
  });

  it("saves a second field typed while the first was still saving", async () => {
    const { view, sent, act, answer } = typedRecord();
    await using screen = await render(<Screen view={view} host={{ act }} />);
    await screen.getByRole("textbox", { name: "Name" }).fill("White thread");
    await screen.getByRole("textbox", { name: "Shelf" }).fill("C3");
    await expect.poll(() => sent.length).toBe(1);
    await userEvent.keyboard("{Enter}");
    answer({ _tag: "done", seq: 420, wrote: [{ id: "items:1", kind: "items", rev: 2 }] });
    // The page still shows the record from before the first save.
    await expect.poll(() => sent.length).toBe(2);
    expect(sent).toEqual([
      { do: "edit", id: "items:1", rev: 1, with: { name: "White thread" } },
      { do: "edit", id: "items:1", rev: 2, with: { shelf: "C3" } },
    ]);
  });

  it("asks per field on concurrent edits, keeps both drafts, and handles offline and disjoint saves", async () => {
    const { view, sent, act, answer } = typedRecord();
    const withRev = (rev: number, cells: Record<string, string>) => {
      const row = { ...view.about!.row, rev, cells };
      return {
        ...view,
        about: { ...view.about!, row },
        blocks: [{ ...view.blocks[0]!, row } as (typeof view.blocks)[number]],
      };
    };
    await using screen = await render(<Screen view={view} host={{ act }} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    const shelf = screen.getByRole("textbox", { name: "Shelf" });

    // Two fields conflict at once: both keep their typed drafts and each asks in turn.
    await name.fill("Red thread");
    await shelf.fill("C3");
    await expect.poll(() => sent.length).toBe(1);
    await screen.rerender(
      <Screen view={withRev(2, { name: "Green thread", shelf: "Z9" })} host={{ act }} />,
    );
    await userEvent.keyboard("{Enter}");
    expect(sent[0]).toEqual({ do: "edit", id: "items:1", rev: 1, with: { name: "Red thread" } });
    answer({
      _tag: "refused",
      say: "This changed since you opened it.",
      step: 0,
      fix: [],
      over: { rev: 2, by: "Zoya Khan", cells: { name: "Green thread" } },
    });
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual({ do: "edit", id: "items:1", rev: 1, with: { shelf: "C3" } });
    answer({
      _tag: "refused",
      say: "This changed since you opened it.",
      step: 0,
      fix: [],
      over: { rev: 2, by: "Zoya Khan", cells: { shelf: "Z9" } },
    });
    const alert = () => page.getByRole("dialog").getByRole("alert");
    await expect
      .element(alert())
      .toHaveTextContent(
        "Zoya Khan changed this to “Green thread” since you opened it. Save again to keep yours.",
      );
    await userEvent.keyboard("{Escape}");
    await expect
      .element(alert())
      .toHaveTextContent(
        "Zoya Khan changed this to “Z9” since you opened it. Save again to keep yours.",
      );
    await userEvent.keyboard("{Escape}");
    await expect.element(name).toHaveValue("Red thread");
    await expect.element(shelf).toHaveValue("C3");

    // Re-saving Name sends rev 2; a third change (rev 3) asks again before rev 3 saves.
    await name.click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(3);
    expect(sent[2]).toEqual({ do: "edit", id: "items:1", rev: 2, with: { name: "Red thread" } });
    answer({
      _tag: "refused",
      say: "This changed since you opened it.",
      step: 0,
      fix: [],
      over: { rev: 3, by: "Arjun Patel", cells: { name: "Gold thread" } },
    });
    await expect
      .element(alert())
      .toHaveTextContent(
        "Arjun Patel changed this to “Gold thread” since you opened it. Save again to keep yours.",
      );
    await userEvent.keyboard("{Escape}");
    await name.click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(4);
    expect(sent[3]).toEqual({ do: "edit", id: "items:1", rev: 3, with: { name: "Red thread" } });
    answer({ _tag: "done", seq: 421, wrote: [{ id: "items:1", kind: "items", rev: 4 }] });

    // Escape in Shelf puts the saved value back without saving.
    await shelf.click();
    await userEvent.keyboard("{Escape}");
    await expect.element(shelf).toHaveValue("Z9");

    // Offline failure keeps the draft and does not move rev, so a later conflict still asks.
    await screen.rerender(
      <Screen view={withRev(4, { name: "Red thread", shelf: "Z9" })} host={{ act }} />,
    );
    await shelf.fill("D4");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(5);
    expect(sent[4]).toEqual({ do: "edit", id: "items:1", rev: 4, with: { shelf: "D4" } });
    answer({ _tag: "unsent", say: "Offline.", retry: true });
    await expect.element(shelf).toHaveValue("D4");
    await screen.rerender(
      <Screen view={withRev(5, { name: "Red thread", shelf: "E5" })} host={{ act }} />,
    );
    await shelf.click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(6);
    expect(sent[5]).toEqual({ do: "edit", id: "items:1", rev: 4, with: { shelf: "D4" } });
    answer({
      _tag: "refused",
      say: "This changed since you opened it.",
      step: 0,
      fix: [],
      over: { rev: 5, by: "Zoya Khan", cells: { shelf: "E5" } },
    });
    await expect
      .element(alert())
      .toHaveTextContent(
        "Zoya Khan changed this to “E5” since you opened it. Save again to keep yours.",
      );
    await userEvent.keyboard("{Escape}");

    // Disjoint-field save merges quietly; a server-merged jump (rev 5 -> 7) does not advance queued edits.
    await screen.rerender(
      <Screen view={withRev(5, { name: "Red thread", shelf: "E5" })} host={{ act }} />,
    );
    await name.fill("Blue thread");
    await shelf.fill("F6");
    await expect.poll(() => sent.length).toBe(7);
    await userEvent.keyboard("{Enter}");
    answer({ _tag: "done", seq: 422, wrote: [{ id: "items:1", kind: "items", rev: 7 }] });
    await expect.poll(() => sent.length).toBe(8);
    expect(sent[7]).toEqual({ do: "edit", id: "items:1", rev: 5, with: { shelf: "F6" } });
  });

  it("keeps a German quantity 1,234 as 1.234 across a conflict retry", async () => {
    const { view, sent, act, answer } = typedRecord();
    const row = { ...view.about!.row, cells: { quantity: 1.25 } };
    const item: AvalonEnginePageView = {
      ...view,
      about: { ...view.about!, row },
      blocks: [
        {
          _tag: "record",
          id: "item.record",
          row,
          columns: [
            {
              name: "quantity",
              label: "Quantity",
              type: { _tag: "number", places: 3 },
              editable: true,
              worked: false,
            },
          ],
        },
      ],
    };
    await using screen = await render(<Screen view={item} host={{ act }} />, { locale: "de" });
    const qty = screen.getByRole("textbox", { name: "Quantity" });
    await qty.fill("1,234");
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual({ do: "edit", id: "items:1", rev: 1, with: { quantity: 1.234 } });
    answer({
      _tag: "refused",
      say: "This changed since you opened it.",
      step: 0,
      fix: [],
      over: { rev: 2, by: "Zoya Khan", cells: { quantity: 1.45 } },
    });
    await expect
      .element(page.getByRole("dialog").getByRole("alert"))
      .toHaveTextContent(
        "Zoya Khan hat das nach dem Öffnen auf “1,45” geändert. Speichere noch einmal, um deine Fassung zu behalten.",
      );
    await userEvent.keyboard("{Escape}");
    await expect.element(qty).toHaveValue("1,234");
    await qty.click();
    await userEvent.keyboard("{Enter}");
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]).toEqual({ do: "edit", id: "items:1", rev: 2, with: { quantity: 1.234 } });
  });

  it("folds a record's blank fields, keeps one button beside its menu, and leads back on a phone", async () => {
    const opened: Array<string | null> = [];
    const text = (name: string, label: string) => ({
      name,
      label,
      type: { _tag: "text" as const },
      worked: false,
      editable: true,
    });
    const row = {
      id: "items:1",
      kind: "items",
      rev: 1,
      title: "Blue thread",
      cells: {
        name: "Blue thread",
        helpers: { _tag: "people" as const, who: [{ id: "person_zoya", name: "Zoya Khan" }] },
      },
      can: ["edit", "sell", "scrap"],
    };
    const { space } = AVALON_ENGINE_SAMPLES.emptySpace;
    const record: AvalonEnginePageView = {
      ...AVALON_ENGINE_SAMPLES.emptySpace,
      space: {
        ...space,
        kinds: [
          {
            kind: "items",
            one: "Item",
            many: "Items",
            stages: [
              { id: "held", label: "Held" },
              { id: "scrapped", label: "Scrapped" },
            ],
          },
        ],
      },
      about: {
        row,
        stage: "held",
        can: [
          { id: "count", kind: "items", label: "Count it", asks: [], confirm: false },
          { id: "rename", kind: "items", label: "Rename", asks: [], confirm: true, to: "held" },
          { id: "scrap", kind: "items", label: "Scrap", asks: [], confirm: true, to: "scrapped" },
          { id: "edit", kind: "items", label: "Edit item", asks: [], confirm: false },
        ],
      },
      screen: { id: "item", title: "Blue thread" },
      blocks: [
        {
          _tag: "record",
          id: "item.record",
          row,
          columns: [
            text("name", "Name"),
            text("shelf", "Shelf"),
            text("maker", "Maker"),
            text("notes", "Notes"),
            {
              ...text("helpers", "Helpers"),
              type: { _tag: "person" as const, many: true },
            },
          ],
        },
      ],
    };
    await page.viewport(390, 844);
    await using screen = await render(
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <EnginePage
          state={ready(AVALON_ENGINE_SAMPLES.emptySpace)}
          record={ready(record)}
          host={makeHost({ open: (one) => opened.push(one?.id ?? null) })}
          main={false}
        />
      </div>,
    );
    await expect.element(screen.getByText("Name", { exact: true })).toBeVisible();
    // A field for several people that holds one still reads as a name.
    await expect.element(screen.getByText("Zoya Khan", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Shelf", { exact: true })).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Add details" }).click();
    await expect.element(screen.getByText("Shelf", { exact: true })).toBeVisible();

    // The next step is the one button; the way out waits in the menu.
    await expect
      .element(screen.getByRole("button", { name: "Count it", exact: true }))
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Scrap", exact: true }).elements()).toEqual([]);
    await screen.getByRole("button", { name: "More for Blue thread" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Scrap", exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    await screen.getByRole("button", { name: /^Back to / }).click();
    expect(opened).toEqual([null]);
  });

  it("shows Saved with Undo when editing a record opened from another Space at wide and narrow widths", async () => {
    const { view } = typedRecord();
    const row = view.about!.row;
    const hostSpace = "invoices";
    const linkedRecord: AvalonEnginePageView = {
      ...view,
      space: { ...view.space, space: "clients", name: "Clients" },
      about: {
        row,
        can: [
          {
            id: "edit",
            kind: "items",
            label: "Edit",
            asks: [
              {
                name: "name",
                label: "Name",
                type: { _tag: "text" },
                need: true,
                start: "Blue thread",
              },
              { name: "shelf", label: "Shelf", type: { _tag: "text" }, need: false, start: "A1" },
            ],
            confirm: false,
          },
        ],
      },
    };
    const homeView: AvalonEnginePageView = {
      ...AVALON_ENGINE_SAMPLES.emptySpace,
      space: { ...AVALON_ENGINE_SAMPLES.emptySpace.space, space: hostSpace, name: "Invoices" },
    };
    const sent: Array<AvalonEngineCommand> = [];
    avalonUndoIn({
      environmentId: "env" as EnvironmentId,
      orgId: AvalonOrgId.make("org"),
      personId: "person_rhea",
    });
    function LinkedScreen() {
      useAvalonUndoSpace(hostSpace);
      return (
        <ToastProvider>
          <div className="flex h-dvh flex-col bg-background text-foreground">
            <EnginePage
              state={ready(homeView)}
              record={ready(linkedRecord)}
              host={makeHost({
                visit: hostSpace,
                saved: () => undefined,
                act: async (commands) => {
                  sent.push(...commands);
                  return {
                    _tag: "done",
                    seq: 500 + sent.length,
                    wrote: [{ id: row.id, kind: row.kind, rev: 1 + sent.length }],
                  };
                },
              })}
              main={false}
            />
          </div>
        </ToastProvider>
      );
    }
    for (const [width, height] of [
      [1280, 800],
      [390, 844],
    ] as const) {
      await page.viewport(width, height);
      await using screen = await render(<LinkedScreen />);
      const input = screen.getByRole("textbox", { name: "Name" });
      await input.fill(`Acme ${width}`);
      await screen.getByRole("textbox", { name: "Shelf" }).click();
      await expect.element(page.getByText("Saved", { exact: true })).toBeVisible();
      const undo = page.getByRole("button", { name: "Undo", exact: true });
      await expect.element(undo).toBeVisible();
      await undo.click();
      await expect.element(page.getByText("Put back", { exact: true })).toBeVisible();
    }
    expect(sent.filter((c) => c.do === "edit")).toHaveLength(4);
  });

  it("keeps practice steps with adds or look-up inside the draft sandbox without calling live RPCs", async () => {
    const sent: Array<AvalonEngineCommand> = [];
    const row = {
      id: "items:1",
      kind: "items",
      rev: 1,
      title: "Blue thread",
      cells: { name: "Blue thread" },
      can: ["fan_out", "finish_look"],
    };
    const addsStep: AvalonEngineDoable = {
      id: "fan_out",
      kind: "items",
      label: "Fan out",
      asks: [],
      confirm: false,
      to: "done",
      adds: { what: "2 items", count: 2 },
    };
    const lookStep: AvalonEngineDoable = {
      id: "finish_look",
      kind: "items",
      label: "Finish now",
      asks: [],
      confirm: true,
      to: "done",
      blanks: {},
    };
    const draftView: AvalonEnginePageView = {
      ...AVALON_ENGINE_SAMPLES.emptySpace,
      space: {
        ...AVALON_ENGINE_SAMPLES.emptySpace.space,
        space: "stock",
        name: "Stock",
        kinds: [
          {
            kind: "items",
            one: "Item",
            many: "Items",
            stages: [
              { id: "open", label: "Open" },
              { id: "done", label: "Done", done: true },
            ],
          },
        ],
      },
      about: { row, stage: "open", can: [addsStep, lookStep] },
      screen: { id: "item", title: "Blue thread" },
      blocks: [
        {
          _tag: "record",
          id: "item.record",
          row,
          columns: [
            {
              name: "name",
              label: "Name",
              type: { _tag: "text" as const },
              worked: false,
              editable: true,
            },
          ],
        },
      ],
    };
    function PracticeScreen() {
      useAvalonUndoSpace("draft-stock");
      return (
        <ToastProvider>
          <div className="flex h-dvh flex-col bg-background text-foreground">
            <EnginePage
              state={ready(AVALON_ENGINE_SAMPLES.emptySpace)}
              record={ready(draftView)}
              host={makeHost({
                // Practice host: no `saved` callback, visit is the draftId.
                visit: "draft-stock",
                scope: "practice-draft",
                act: async (commands) => {
                  sent.push(...commands);
                  return {
                    _tag: "done",
                    seq: 600 + sent.length,
                    wrote: [{ id: row.id, kind: row.kind, rev: 2 }],
                  };
                },
              })}
              main={false}
            />
          </div>
        </ToastProvider>
      );
    }
    await page.viewport(1280, 800);
    await using screen = await render(<PracticeScreen />);
    // Clicking an `adds` step in practice goes directly through host.act, not live manyCalls.
    await screen.getByRole("button", { name: "Fan out · 2 items", exact: true }).click();
    await expect.element(page.getByText("Done: Blue thread", { exact: true })).toBeVisible();
    expect(sent).toEqual([{ do: "move", id: "items:1", by: "fan_out", rev: 1 }]);

    // Clicking a `looks: true` step in practice does not hit live stepNow; it opens the form directly.
    await screen.getByRole("button", { name: "More for Blue thread" }).click();
    await page.getByRole("menuitem", { name: "Finish now", exact: true }).click();
    await expect.element(page.getByRole("dialog")).toBeVisible();
  });
});
