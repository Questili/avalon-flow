import { kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import { kinSpacePageControls } from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { kinSpaceRowOpen } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import {
  SpaceFocusContext,
  useKinSpacePageViews,
  type SpaceFocus,
} from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import {
  EnvironmentId,
  KinAgentId,
  KinOrgId,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { kinSpaceReaderMenu } from "./kinSpacePageMenu";
import { KinSpaceRows } from "./KinSpaceRows";
import type { KinSpaceRowLook } from "./kinSpaceRowLook";
import type { KinSpaceKit } from "./state/kinSpaceKit";

type Props = {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
};
type RowProps = {
  readonly look: KinSpaceRowLook;
  readonly onPress: (() => void) | undefined;
  readonly onAct: ((action: { type: "state"; state: "done" | "open" }) => void) | null;
};
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ fontScale: 1 }),
  ActivityIndicator: () => <span role="progressbar" />,
  ScrollView: ({ children }: Props) => <div>{children}</div>,
  View: ({ children, accessibilityLabel }: Props) => (
    <div aria-label={accessibilityLabel}>{children}</div>
  ),
  Pressable: ({ children, onPress, accessibilityLabel }: Props) => (
    <button type="button" onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./state/useKinShell", () => ({ useKinSectionOn: () => true }));
// The record screens a row opens, as the Space's stack would push them.
const pushed = vi.hoisted(() => vi.fn());
vi.mock("./KinSpaceListParts", () => ({
  // The real resolver, with the stack push in place of the navigator the test can't load.
  useKinSpaceRowOpener:
    (kit: KinSpaceKit, block: KinSpaceListBlock) => (key: KinSpaceRow["key"]) => {
      const to = kinSpaceRowOpen(block, key, { clients: false, money: false, deals: true });
      if (to === null) return undefined;
      return to._tag === "page" ? () => kit.open(to.page, to.key) : () => pushed(to.kind, to.key);
    },
  KinSpaceRowItem: ({ look, onPress, onAct }: RowProps) => (
    <div>
      {look.row.tick === null || onAct === null ? null : (
        <button
          type="button"
          aria-label={`${look.row.tick}: ${look.row.title}`}
          onClick={() =>
            onAct({ type: "state", state: look.row.tick === "done" ? "done" : "open" })
          }
        />
      )}
      <button type="button" aria-label={look.row.accessibilityLabel} onClick={onPress}>
        {look.row.title}
        {look.line.lead?.text}
        {look.aside.join("")}
        {look.amount}
      </button>
    </div>
  ),
}));

const block: KinSpaceListBlock = {
  id: "pipeline",
  type: "list",
  layout: "board",
  title: "Pipeline",
  groupBy: "stage",
  source: { list: "deals", sort: { field: "title" } },
  columns: ["title", "stage"],
  total: "value",
  opens: "deal",
};
const row = (title: string, value = 20): KinSpaceRow => ({
  key: title,
  rev: 1,
  can: { edit: false, remove: false },
  values: { title, stage: "new", value },
});
const view: KinSpaceView = {
  space: "prospects",
  me: "reader",
  rev: 0,
  from: "starter",
  body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [block] }] },
  history: [],
  can: { add: [] },
  people: [],
  seq: 3,
  stamp: "same",
  lists: [
    {
      list: "deals",
      fields: [
        {
          kind: "choice",
          name: "stage",
          label: "Stage",
          writes: false,
          options: [{ id: "new", name: "New" }],
        },
      ],
      rows: [row("Unsorted")],
      more: 1,
      nextCursor: "raw",
    },
  ],
  summaries: [
    {
      id: block.id,
      count: 2,
      sums: [{ amount: 67, currency: null }],
      groups: [{ value: "new", count: 2, sums: [{ amount: 67, currency: null }] }],
    },
  ],
};

type Read = KinSpaceKit["send"]["rows"];
const page = (title: string, nextCursor: string | null): Awaited<ReturnType<Read>> => ({
  ok: true,
  value: {
    rows: [row(title, nextCursor === null ? 20 : 47)],
    total: 2,
    seq: 3,
    stamp: "same",
    nextCursor,
    asOf: "2026-01-01T00:00:00.000Z",
  },
});

it("pages the sorted block, preserves whole-group totals and drops in-flight rows on an owner switch", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const late = Promise.withResolvers<Awaited<ReturnType<Read>>>();
  const rows = vi
    .fn<Read>()
    .mockResolvedValueOnce(page("Everyone", "cursor"))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(page("Narrowed", "cursor"))
    .mockResolvedValueOnce({ ok: false, changed: false, problem: "Disconnected" })
    .mockResolvedValueOnce(page("Next", null));
  const kit: KinSpaceKit = {
    view,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(view, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: 0,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows, change: vi.fn(), shape: vi.fn() },
  };
  const press = (label: string) =>
    act(async () => {
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    });
  try {
    await act(async () => root.render(<KinSpaceRows block={block} kit={kit} />));
    expect(container.textContent).toContain("Everyone");
    expect(container.textContent).not.toContain("Unsorted");
    // One stage is one group: the title keeps the count and no band repeats it.
    expect(container.textContent).toContain("Pipeline (2)67");
    expect(container.textContent).not.toContain("New (2)");
    await press("Show more");
    const owner = { _tag: "agent" as const, agentId: KinAgentId.make("agent-1") };
    await act(async () => root.render(<KinSpaceRows block={block} kit={{ ...kit, owner }} />));
    await act(async () => late.resolve(page("Old owner", null)));
    expect(container.textContent).not.toMatch(/Everyone|Old owner/);
    expect(container.textContent).toContain("Narrowed");
    await press("Show more");
    expect(container.textContent).toContain("Disconnected");
    expect(rows.mock.calls.at(-1)?.[0]).toEqual({ part: "pipeline", cursor: "cursor" });
    await press("Try again");
    expect(container.textContent).toContain("Next");
    expect(container.textContent).not.toMatch(/Disconnected|Show more/);
    await press("Next. 20");
    expect(kit.open).toHaveBeenCalledWith("deal", "Next");
    await act(async () =>
      root.render(
        <KinSpaceRows block={block} kit={{ ...kit, owner, view: { ...view, lists: [] } }} />,
      ),
    );
    expect(container.textContent).not.toMatch(/Narrowed|Next|67/);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const tasks: KinSpaceListBlock = {
  id: "tasks",
  type: "list",
  layout: "rows",
  title: "Tasks",
  source: { list: "work" },
  columns: ["title", "owner", "due"],
};
const task = (
  key: string,
  owner: string,
  state: string,
  due: string | null,
  proof?: string,
): KinSpaceRow => ({
  key,
  rev: 1,
  can: { edit: true, remove: false },
  values: { title: key, owner, state, due, ...(proof ? { xSpaceProof: proof } : {}) },
});
const work = (rows: ReadonlyArray<KinSpaceRow>, nextCursor?: string): KinSpaceView => ({
  ...view,
  space: "studio",
  me: "person:me",
  people: [
    { id: "person:me", name: "Rhea" },
    { id: "person:zoya", name: "Zoya" },
  ],
  body: { name: "Studio", version: 1, pages: [{ id: "home", blocks: [tasks] }] },
  summaries: [],
  lists: [
    {
      list: "work",
      fields: [
        { name: "title", label: "Task", kind: "text", writes: true },
        {
          name: "state",
          label: "Status",
          kind: "choice",
          writes: true,
          options: ["open", "doing", "waiting", "done"].map((id) => ({ id, name: id })),
        },
        { name: "owner", label: "Owner", kind: "person", writes: false },
        { name: "due", label: "Due", kind: "date", writes: false },
        {
          name: "xSpaceProof",
          label: "Proof",
          kind: "choice",
          writes: false,
          options: [{ id: "asked", name: "Changes asked" }],
        },
      ],
      rows,
      more: nextCursor === undefined ? 0 : 1,
      ...(nextCursor === undefined ? {} : { nextCursor, total: rows.length + 1 }),
    },
  ],
});

it("groups tasks by whose move, ticks one through the space and starts its pages again when the focus changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const yesterday = new Date(NOW - DAY).toISOString();
  const shown = work([
    task("Review proof", "person:me", "open", yesterday, "asked"),
    task("Training deck", "person:zoya", "waiting", null),
    task("Booking screens", "person:zoya", "open", null),
  ]);
  const change = vi.fn<KinSpaceKit["send"]["change"]>().mockResolvedValue({
    ok: true,
    value: { key: "Review proof", rev: 2 } as never,
  });
  const rows = vi.fn<Read>().mockResolvedValue({
    ok: true,
    value: {
      rows: [task("Page two", "person:zoya", "doing", null)],
      total: 2,
      seq: 3,
      stamp: "same",
      nextCursor: null,
      asOf: "2026-01-01T00:00:00.000Z",
    },
  });
  const focus: SpaceFocus = {
    focus: undefined,
    searchOpen: false,
    toggleSearch: vi.fn(),
    search: vi.fn(),
    mine: vi.fn(),
    filter: vi.fn(),
    clear: vi.fn(),
    active: () => false,
    select: vi.fn(),
  };
  const kit = (space: KinSpaceView): KinSpaceKit => ({
    view: space,
    pageControls: kinSpacePageControls(space.body.pages[0]?.blocks ?? [], space.lists),
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(space, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: NOW,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    mayChange: true,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows, change, shape: vi.fn() },
  });
  const draw = (space: KinSpaceView, held: SpaceFocus) =>
    act(async () =>
      root.render(
        <SpaceFocusContext.Provider value={held}>
          <KinSpaceRows block={tasks} kit={kit(space)} />
        </SpaceFocusContext.Provider>,
      ),
    );
  const press = (label: string) =>
    act(async () => {
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    });
  try {
    await draw(
      {
        ...shown,
        body: {
          ...shown.body,
          pages: [
            {
              id: "home",
              blocks: [
                {
                  id: "priority",
                  type: "figure",
                  title: "Waiting on you",
                  agg: { op: "count" },
                  source: { list: "work", where: [{ field: "owner", op: "is", value: "me" }] },
                },
                tasks,
              ],
            },
          ],
        },
      },
      focus,
    );
    expect(container.textContent).toContain("Review proof");
    expect(container.textContent).not.toContain("Waiting on you");
    await draw(shown, focus);
    const text = container.textContent ?? "";
    expect(text).not.toContain("Tasks (3)");
    expect(text).toContain("Waiting on you (1)");
    expect(text.indexOf("Waiting on you (1)")).toBeLessThan(text.indexOf("Waiting on others (1)"));
    expect(text.indexOf("Waiting on others (1)")).toBeLessThan(text.indexOf("Coming up (1)"));
    expect(text).toContain("Review proofLateChanges asked");
    await press("done: Review proof");
    expect(change).toHaveBeenCalledWith({
      _tag: "edit",
      list: "work",
      key: "Review proof",
      rev: 1,
      values: { state: "done" },
    });
    await press("Undo: Review proof");
    expect(change).toHaveBeenLastCalledWith({
      _tag: "edit",
      list: "work",
      key: "Review proof",
      rev: 2,
      values: { state: "open" },
    });

    await draw(work([task("Mine first", "person:me", "doing", null)], "c1"), focus);
    // Only one group: no band, and the title says how many.
    expect(container.textContent).not.toContain("Waiting on you");
    await press("Show more");
    expect(rows).toHaveBeenLastCalledWith({ part: "tasks", cursor: "c1" });
    expect(container.textContent).toContain("Page two");
    await draw(work([task("Mine first", "person:me", "doing", null)], "c1"), {
      ...focus,
      focus: { list: "work", mine: true },
    });
    expect(container.textContent).not.toContain("Page two");
    expect(container.textContent).toContain("Mine first");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("opens a task from a list that names no record page on its own screen, over the Space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const shown = work([task("W-7", "person:me", "open", null)]);
  const kit: KinSpaceKit = {
    view: shown,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(shown, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: NOW,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows: vi.fn(), change: vi.fn(), shape: vi.fn() },
  };
  try {
    await act(async () => root.render(<KinSpaceRows block={tasks} kit={kit} />));
    const row = [...container.querySelectorAll("button")].find((one) =>
      one.textContent?.startsWith("W-7"),
    );
    await act(async () => row!.click());
    expect(pushed).toHaveBeenCalledWith("task", "W-7");
    expect(kit.open).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("handles pending search stamp mismatch without transient error or mixing prior rows into an empty result", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const rows = vi
    .fn<Read>()
    .mockResolvedValueOnce({
      ok: true,
      value: {
        rows: [row("Matched deal", 40)],
        total: 1,
        seq: 4,
        stamp: "new-search-stamp",
        nextCursor: null,
        asOf: "2026-12-14T00:00:00.000Z",
      },
    })
    .mockResolvedValueOnce({
      ok: true,
      value: {
        rows: [],
        total: 0,
        seq: 4,
        stamp: "empty-search-stamp",
        nextCursor: null,
        asOf: "2026-12-14T00:00:00.000Z",
      },
    })
    .mockResolvedValueOnce({
      ok: true,
      value: {
        rows: [],
        total: 0,
        seq: 4,
        stamp: "empty-search-stamp",
        nextCursor: null,
        asOf: "2026-12-14T00:00:00.000Z",
      },
    });
  const baseFocus: SpaceFocus = {
    focus: { list: "deals", query: "match" },
    searchOpen: true,
    toggleSearch: vi.fn(),
    search: vi.fn(),
    mine: vi.fn(),
    filter: vi.fn(),
    clear: vi.fn(),
    active: () => false,
    select: vi.fn(),
  };
  const makeKit = (space: KinSpaceView): KinSpaceKit => ({
    view: space,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(space, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: NOW,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows, change: vi.fn(), shape: vi.fn() },
  });
  const draw = (targetBlock: KinSpaceListBlock, space: KinSpaceView, held: SpaceFocus) =>
    act(async () =>
      root.render(
        <SpaceFocusContext.Provider value={held}>
          <KinSpaceRows block={targetBlock} kit={makeKit(space)} />
        </SpaceFocusContext.Provider>,
      ),
    );
  const press = (label: string) =>
    act(async () => {
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    });
  try {
    // 1. Parent reports pending: hold off firing send.rows against old view.stamp and show loading.
    await draw(block, view, { ...baseFocus, pending: true } as SpaceFocus);
    expect(rows).not.toHaveBeenCalled();
    expect(container.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(container.textContent).not.toContain("Couldn't load");

    // 2. Without pending, page 1 returning a newer stamp than old view.stamp succeeds cleanly
    // and drops the stale view summary (count 2, sum 67) in favor of the fetched page (1, 40).
    await draw(block, view, baseFocus);
    expect(rows).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Matched deal");
    expect(container.textContent).toContain("Pipeline (1)40");
    expect(container.textContent).not.toMatch(/Couldn't load|Unsorted|67/);

    // 3. Unsorted paged list whose page 2 returns a new stamp restarts cleanly from page 1;
    // an empty result renders Nothing here with zero prior view rows mixed in.
    const unsortedWork = work([task("Stale task", "person:me", "doing", null)], "c1");
    await draw(tasks, unsortedWork, { ...baseFocus, focus: { list: "work", query: "zzz" } });
    expect(container.textContent).toContain("Stale task");
    await press("Show more");
    expect(rows).toHaveBeenLastCalledWith({ part: "tasks" });
    expect(container.textContent).toContain("Nothing here");
    expect(container.textContent).not.toContain("Stale task");
    expect(container.textContent).not.toContain("Couldn't load");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

function MenuItems({ items }: { readonly items: ReadonlyArray<AppBarMenuItem> }) {
  return items.map((item) =>
    "items" in item ? (
      <div key={item.id} role="group" aria-label={item.title}>
        <MenuItems items={item.items} />
      </div>
    ) : (
      <button
        key={item.id}
        type="button"
        aria-label={item.title}
        aria-pressed={item.selected === true}
        onClick={item.onPress}
      />
    ),
  );
}

it("puts a lone list's tools in the bar's one menu, with no heading, and a live saved layout still wins", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const shown = work([task("Write notes", "person:me", "open", null)]);
  const focus: SpaceFocus = {
    focus: undefined,
    searchOpen: false,
    toggleSearch: vi.fn(),
    search: vi.fn(),
    mine: vi.fn(),
    filter: vi.fn(),
    clear: vi.fn(),
    active: () => false,
    select: vi.fn(),
  };
  const base: KinSpaceKit = {
    view: shown,
    target: { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") },
    text: (field, value) => kinSpaceValueText(shown, field, value, { day: String, locale: "en" }),
    amount: String,
    m: mFallback,
    now: NOW,
    param: undefined,
    openKey: null,
    owner: null,
    settling: false,
    narrowTo: vi.fn(),
    reshape: vi.fn(),
    open: vi.fn(),
    send: { rows: vi.fn(), change: vi.fn(), shape: vi.fn() },
  };
  // The screen keys picks by the layout revision, which a saved change moves.
  function Page({ block, rev }: { readonly block: KinSpaceListBlock; readonly rev: number }) {
    const views = useKinSpacePageViews(rev);
    const plan = kinSpacePageControls([block], shown.lists);
    const kit = { ...base, views, pageControls: plan };
    return (
      <SpaceFocusContext.Provider value={focus}>
        <MenuItems items={kinSpaceReaderMenu({ kit, plan, focus, views })} />
        <KinSpaceRows block={block} kit={kit} />
      </SpaceFocusContext.Provider>
    );
  }
  const renderBlock = (current: KinSpaceListBlock, rev = 0) =>
    act(async () => root.render(<Page block={current} rev={rev} />));
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const pressed = () =>
    [...container.querySelectorAll('[aria-label="Show as"] button[aria-pressed="true"]')].map(
      (one) => one.getAttribute("aria-label"),
    );
  try {
    await renderBlock(tasks);
    // The bar names a lone list; no heading or toolbar repeats it.
    expect(container.textContent).not.toContain("Tasks");
    expect(
      [...container.querySelectorAll("button, [role=group]")]
        .slice(0, 3)
        .map((one) => one.getAttribute("aria-label")),
    ).toEqual(["Only mine", "Filter", "Status"]);
    // Omitted block.views defaults to every valid layout for these fields & 3 columns (no table).
    expect(
      [...container.querySelectorAll('[aria-label="Show as"] button')].map((one) =>
        one.getAttribute("aria-label"),
      ),
    ).toEqual(["List", "Board", "Calendar"]);
    expect(pressed()).toEqual(["List"]);

    await act(async () => button("Only mine").click());
    expect(focus.mine).toHaveBeenCalledWith("work", true);
    await act(async () => button("Late").click());
    expect(focus.filter).toHaveBeenCalledWith("work", [expect.objectContaining({ field: "due" })]);

    // Reader picks board locally.
    await act(async () => button("Board").click());
    expect(pressed()).toEqual(["Board"]);

    // Live saved layout change to calendar wins over the reader's local pick.
    await renderBlock({ ...tasks, layout: "calendar", dateField: "due" }, 1);
    expect(pressed()).toEqual(["Calendar"]);

    // Reverting saved layout back to rows keeps rows and does not resurrect stale board pick.
    await renderBlock(tasks, 2);
    expect(pressed()).toEqual(["List"]);

    // Several sections of the same list share Only mine and Filter.
    const notes = { ...tasks, id: "notes", title: "Notes" };
    const plan = kinSpacePageControls([tasks, notes], shown.lists);
    const views = { shown: () => "rows" as const, pick: vi.fn() };
    const items = kinSpaceReaderMenu({ kit: base, plan, focus, views });
    expect(items.map((one) => one.title)).toEqual(["Tasks", "Notes"]);
    // One filter per list: the second block of the same list keeps only its own Show as.
    expect(items.map((one) => ("items" in one ? one.items.map((i) => i.title) : []))).toEqual([
      ["Only mine", "Filter", "Show as"],
      ["Show as"],
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
