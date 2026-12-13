import { kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import {
  SpaceFocusContext,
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
  ActivityIndicator: () => null,
  View: ({ children }: Props) => <div>{children}</div>,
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
vi.mock("./KinSpaceListParts", () => ({
  KinSpaceFocusBar: () => null,
  KinSpaceListTrailing: () => null,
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
    await draw(shown, focus);
    const text = container.textContent ?? "";
    expect(text).not.toContain("Tasks (3)");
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
