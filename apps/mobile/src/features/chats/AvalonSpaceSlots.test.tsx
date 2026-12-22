import { visibleParts } from "@t3tools/client-runtime/avalon/react/avalonProspectSearch";
import {
  SpaceFocusContext,
  useAvalonSpaceFocus,
  useAvalonSpacePageQuery,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonDealsInput,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import {
  AvalonSpaceSlot,
  avalonSpaceStandaloneDeal,
  useProspectSearch,
  useAvalonSpaceTabs,
} from "./AvalonSpaceSlots";

import { AvalonMoneyLedgerChips } from "./AvalonMoneyLedgers";
import { avalonSpaceCommandsOf } from "./state/avalonSpaceCommands";
import { avalonSpaceMoneyParts, type AvalonSpaceKit } from "./state/avalonSpaceKit";

type Children = { readonly children?: ReactNode };
type Press = { readonly label: string; readonly onPress: () => void };
const host = vi.hoisted(() => ({
  read: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: host.navigate }) }));
vi.mock("react-native", () => ({
  View: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children, horizontal }: Children & { horizontal?: boolean }) => (
    <div data-scroll={horizontal ? "sideways" : "down"}>{children}</div>
  ),
  Pressable: ({
    children,
    onPress,
    accessibilityRole,
  }: Children & { onPress: () => void; accessibilityRole: string }) => (
    <button type="button" role={accessibilityRole} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: ({ label, onPress }: Partial<Press>) =>
    !onPress ? (
      <span>{label}</span>
    ) : (
      <button type="button" onClick={onPress}>
        {label}
      </button>
    ),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
  }: {
    actions: { id: string; title: string }[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    actions.map(({ id, title }) => (
      <button key={id} type="button" onClick={() => onPressAction({ nativeEvent: { event: id } })}>
        {title}
      </button>
    )),
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: Children) => <section>{children}</section>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: Press) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({ ListRowLayout: () => null }));
vi.mock("./components/AvalonLoadFailed", () => ({ AvalonLoadFailed: () => null }));
vi.mock("./components/AvalonScreenState", () => ({ AvalonLoading: () => null }));
vi.mock("./components/AvalonSkeletons", () => ({ AvalonSkeletonBlock: () => null }));
vi.mock("./components/AvalonWorkPieces", () => ({ AvalonWorkStaleNotice: () => null }));
vi.mock("./state/avalonChatOnly", () => ({ useAvalonIsOwnerLevel: () => false }));
vi.mock("./state/useAvalonMoney", () => ({ useAvalonRates: () => null }));
vi.mock("./state/useAvalonWork", () => ({
  useAvalonWorkDirectory: () => ({ names: { people: new Map(), agents: new Map(), zone: null } }),
}));
vi.mock("./state/useAvalonDeals", () => ({
  useAvalonDeals: (target: unknown, input: AvalonDealsInput | null) =>
    input === null ? { waiting: false, refresh: () => {} } : host.read(target, input),
}));
vi.mock("./AvalonDealsList", () => ({
  DealNumbers: () => null,
  DealFigures: ({ numbers }: { numbers: { wonThisMonth: { count: number } } }) => (
    <span>{numbers.wonThisMonth.count} won this month</span>
  ),
  AvalonDealRowButton: ({ row, onPress }: { row: { title: string }; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {row.title}
    </button>
  ),
  WhatWeHear: ({
    concerns,
    onOpen,
  }: {
    concerns: { label: string }[];
    onOpen: (label: string) => void;
  }) =>
    concerns.map(({ label }) => (
      <button key={label} type="button" onClick={() => onOpen(label)}>
        {label}
      </button>
    )),
}));

function useKit(allowed: boolean, rows?: AvalonSpaceKit["send"]["rows"]) {
  const [owner, narrowTo] = useState<AvalonWorkPrincipal | null>(null);
  const kit: AvalonSpaceKit = {
    m: mSource,
    target: { environmentId: EnvironmentId.make("host"), orgId: AvalonOrgId.make("company") },
    now: 0,
    param: undefined,
    text: String,
    amount: String,
    settling: false,
    reshape: vi.fn(),
    send: { rows: rows ?? vi.fn(), change: vi.fn(), shape: vi.fn() },
    openKey: null,
    open: vi.fn(),
    owner,
    narrowTo,
    view: {
      space: "prospects",
      body: {
        name: "Prospects",
        version: 1,
        pages: [
          {
            id: "home",
            blocks: [
              {
                type: "list",
                id: "prospects",
                layout: "rows",
                columns: ["title"],
                source: { list: "clients" },
                opens: "prospect",
              },
            ],
          },
        ],
      },
      seq: 1,
      rev: 0,
      from: "starter",
      history: [],
      can: { add: [] },
      me: "person:me",
      people: [{ id: "agent:pat", name: "Pat" }],
      lists: allowed
        ? [
            {
              list: "clients",
              fields: [],
              more: rows ? 1 : 0,
              rows: [
                {
                  key: "CL-1",
                  rev: 1,
                  values: { title: "Standalone 51", kind: "prospect" },
                  can: { edit: false, remove: false },
                },
                {
                  key: "CL-2",
                  rev: 1,
                  values: { title: "Existing client 51", kind: "client" },
                  can: { edit: false, remove: false },
                },
              ],
            },
            { list: "deals", fields: [], rows: [], more: 0 },
          ]
        : [],
    },
  };
  return kit;
}

function Slots({ allowed, rows }: { allowed: boolean; rows?: AvalonSpaceKit["send"]["rows"] }) {
  const kit = useKit(allowed, rows);
  const slots = ["dealFilters", "dealFigures", "dealConcerns", "closedDeals"].map((slot) => ({
    type: "slot" as const,
    id: slot,
    slot,
  }));
  const { search, results } = useProspectSearch(
    kit,
    [
      ...slots,
      {
        type: "list",
        id: "pipeline",
        layout: "rows",
        source: { list: "deals" },
        columns: ["title"],
      },
    ],
    true,
  );
  return (
    <>
      {search && (
        <button type="button" onClick={() => search.onChangeText(search.value ? "" : "51")}>
          {search.value ? "Close search" : search.placeholder}
        </button>
      )}
      {results ??
        slots.map((block) => (
          <AvalonSpaceSlot key={block.id} kit={kit} block={block} renderNative={() => null} />
        ))}
    </>
  );
}

it("keeps filters, figures, concern drill-in and all closed pages scoped to the same agent, and stops reading when Deals is removed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.read.mockImplementation((_: unknown, input: AvalonDealsInput) => {
    const agent = input.owner?._tag === "agent" && input.owner.agentId === "pat";
    const count = agent ? 51 : 89;
    const from = input.offset ?? 0;
    const deals =
      input.state !== "won"
        ? [
            {
              title: `${agent ? "Pat" : "All"} ${input.state} 51`,
              key: input.state === "open" ? "DL-200" : "DL-201",
              owner: input.owner ?? { _tag: "person", personId: "me" },
              party: { title: "Customer", key: "C-1" },
              state: input.state,
              closedAt: null,
              expectedAt: null,
              next: null,
            },
          ]
        : Array.from({ length: Math.min(input.limit ?? count, count - from) }, (_, i) => ({
            title: `${agent ? "Pat" : "All"} deal ${from + i + 1}`,
            key: `D-${from + i + 1}`,
            owner: input.owner ?? { _tag: "person", personId: "me" },
            party: { title: "Customer", key: "C-1" },
            state: "won",
            closedAt: null,
          }));
    const value = input.figuresOnly
      ? {
          open: { count: 0, values: [] },
          numbers: { wonThisMonth: { count } },
          concerns: [{ label: agent ? "Size" : "Price" }],
        }
      : { deals, stages: [], more: input.state === "won" ? count - from - deals.length : 0 };
    return { state: { _tag: "ready", value, stale: false } };
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (one) => one.textContent === label,
    );
    if (!button) throw new Error(`No button: ${label}`);
    await act(async () => button.click());
  };
  try {
    await act(async () => root.render(<Slots allowed />));
    await click("Pat");
    expect(container.textContent).toContain("51 won this month");
    await click("Size");
    expect(host.navigate).toHaveBeenCalledWith(
      "AvalonDealsConcern",
      expect.objectContaining({
        concern: "Size",
        owner: { _tag: "agent", agentId: "pat" },
      }),
    );
    await click("Won · 51");
    expect(container.textContent).not.toContain("Pat deal 51");
    await click("Show more");
    expect(container.textContent).toContain("Pat deal 51");
    expect(container.textContent).not.toContain("Show more");
    await click("Search prospects and deals");
    expect(container.textContent).toContain("Deal · Pat open 51");
    expect(container.textContent).toContain("Prospect · Standalone 51");
    expect(container.textContent).not.toContain("Existing client 51");
    expect(container.textContent).toContain("Pat deal 51");
    expect(container.textContent).toContain("Pat lost 51");
    expect(container.textContent).not.toContain("Pat deal 50");
    expect(container.textContent).not.toContain("won this month");
    await click("Close search");
    expect(container.textContent).toContain("51 won this month");
    await click("Clear");
    expect(container.textContent).not.toContain("Pat deal");
    expect(container.textContent).toContain("89 won this month");
    expect(container.textContent).toContain("Price");
    await click("Search prospects and deals");
    expect(container.textContent).toContain("All deal 51");
    host.read.mockClear();
    await act(async () => root.render(<Slots allowed={false} />));
    expect(container.textContent).toBe("");
    expect(host.read).not.toHaveBeenCalled();
    await act(async () => root.render(<Slots allowed />));
    expect(container.textContent).toContain("Search prospects and deals");
    expect(container.textContent).not.toContain("Close search");
    expect(container.textContent).not.toContain("All deal 51");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

function TabbedSpace({ onNative }: { readonly onNative?: (slot: string) => void }) {
  const base = useKit(false);
  const kit: AvalonSpaceKit = {
    ...base,
    view: {
      ...base.view,
      can: { add: ["clients", "deals"] },
      body: {
        ...base.view.body,
        composed: true,
        pages: [
          {
            id: "home",
            title: "Delivery",
            blocks: [
              { type: "slot", id: "queue", slot: "taskQueue", title: "This week" },
              {
                type: "container",
                id: "crm",
                blocks: [
                  { type: "slot", id: "c-task", slot: "newTask", title: "Misleading task" },
                  { type: "slot", id: "c-prospect", slot: "newProspect", title: "Misleading lead" },
                  { type: "slot", id: "c-deal", slot: "newDeal", title: "Misleading deal" },
                  { type: "slot", id: "c-hidden", slot: "newExpense", hidden: true },
                  { type: "slot", id: "projects", slot: "projectList", title: "Active work" },
                  { type: "slot", id: "clients", slot: "clientDirectory", title: "Customers" },
                  {
                    type: "list",
                    id: "leads",
                    layout: "rows",
                    source: { list: "clients" },
                    columns: ["title"],
                  },
                  {
                    type: "list",
                    id: "hidden",
                    hidden: true,
                    layout: "rows",
                    source: { list: "deals" },
                    columns: ["title"],
                  },
                ],
              },
            ],
          },
          {
            id: "accounts",
            title: "Bank statements and reconciliation",
            blocks: [
              { type: "slot", id: "upload", slot: "bankStatement", title: "Send for review" },
              {
                type: "container",
                id: "money-cmds",
                blocks: [
                  { type: "slot", id: "c-invoice", slot: "newInvoice", title: "Misleading bill" },
                  { type: "slot", id: "c-expense", slot: "newExpense" },
                  { type: "slot", id: "c-bills", slot: "addBills" },
                  { type: "slot", id: "c-rates", slot: "exchangeRates" },
                ],
              },
            ],
          },
          { id: "record", param: "key", title: "Client record", blocks: [] },
        ],
      },
    },
  };
  const { layout, tabs, activeKit } = useAvalonSpaceTabs(kit);
  const parts = visibleParts(layout.page?.blocks ?? []);
  return (
    <>
      {tabs}
      <output>{activeKit.view.can.add.join(",")}</output>
      <data value={avalonSpaceCommandsOf(parts).join(",")} />
      {parts.map(
        (block) =>
          block.type === "slot" && (
            <AvalonSpaceSlot
              key={block.id}
              kit={kit}
              block={block}
              renderNative={(part) => {
                onNative?.(block.slot);
                return <span>{part ?? block.slot}</span>;
              }}
            />
          ),
      )}
    </>
  );
}

it("switches the native sections and the bar's commands in nested home layouts without offering record pages as tabs", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const renderedSlots = vi.fn<(slot: string) => void>();
  try {
    await act(async () => root.render(<TabbedSpace onNative={renderedSlots} />));
    expect(container.textContent).toContain("tasksprojectsclients");
    const commands = () => container.querySelector("data")?.getAttribute("value");
    expect(commands()).toBe("newTask,newProspect,newDeal");
    expect(container.textContent).not.toContain("Misleading");
    expect(container.querySelector("output")?.textContent).toBe("clients");
    const tabs = () => [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs().map((tab) => tab.textContent)).toEqual([
      "Delivery",
      "Bank statements and reconciliation",
    ]);
    await act(async () => tabs()[1]!.click());
    expect(container.textContent).toContain("bankStatement");
    expect(commands()).toBe("newInvoice,newExpense,addBills,exchangeRates");
    expect(container.textContent).not.toContain("Misleading");
    expect(container.querySelector("output")?.textContent).toBe("");
    expect(container.textContent).not.toContain("tasks");
    await act(async () => tabs()[0]!.click());
    expect(container.textContent).toContain("tasksprojectsclients");
    expect(container.textContent).not.toContain("bankStatement");
    expect(new Set(renderedSlots.mock.calls.flat())).toEqual(
      new Set(["taskQueue", "projectList", "clientDirectory", "bankStatement"]),
    );
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("does not subscribe to bank figures or setup for a member even alongside allowed money sections", () => {
  const slots = [
    "moneyOwed",
    "bankStatement",
    "moneyBank",
    "bankAlerts",
    "taskQueue",
    "moneyActions",
    "moneyRecent",
    "moneyPartners",
  ].map((slot) => ({ type: "slot" as const, id: slot, slot }));
  expect([...avalonSpaceMoneyParts(slots, false)]).toEqual([
    ["moneyOwed", "owed"],
    ["moneyActions", null],
  ]);
  expect([...avalonSpaceMoneyParts(slots, true).keys()]).toEqual([
    "moneyOwed",
    "bankStatement",
    "moneyBank",
    "bankAlerts",
    "moneyActions",
    "moneyRecent",
    "moneyPartners",
  ]);
});

it("retries only the missing prospect page, re-reads on cursor drift and clears refused rows", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host.read.mockReturnValue({
    state: {
      _tag: "ready",
      value: {
        deals: [],
        stages: [],
        more: 0,
        concerns: [],
        numbers: { wonThisMonth: { count: 0 } },
        open: { count: 0, values: [] },
      },
      stale: false,
    },
  });
  const page = (seq: number, title: string) => ({
    ok: true as const,
    value: {
      seq,
      stamp: "scope",
      total: 3,
      nextCursor: "o:1",
      asOf: "2026-12-09T00:00:00Z",
      rows: [
        {
          key: "CL-51",
          rev: seq,
          values: { title, kind: "prospect" },
          can: { edit: false, remove: false },
        },
      ],
    },
  });
  const rows = vi
    .fn<AvalonSpaceKit["send"]["rows"]>()
    .mockResolvedValueOnce(page(1, "First 51"))
    .mockResolvedValueOnce({ ok: false, changed: false, problem: "Busy", retry: true })
    .mockResolvedValueOnce(page(2, "Wrong offset 51"))
    .mockResolvedValueOnce(page(2, "Fresh 51"))
    .mockResolvedValueOnce({ ok: false, changed: false, problem: "Not allowed" });
  const container = document.createElement("div");
  const root = createRoot(container);
  const click = async (label: string) => {
    const button = [...container.querySelectorAll("button")].find(
      (one) => one.textContent === label,
    );
    if (!button) throw new Error("Missing " + label);
    await act(async () => button.click());
    await act(async () => vi.advanceTimersByTimeAsync(180));
  };
  try {
    await act(async () => root.render(<Slots allowed rows={rows} />));
    await click("Search prospects and deals");
    expect(container.textContent).toContain("First 51");
    await click("Show more");
    expect(container.textContent).toContain("First 51");
    await click("Try again");
    expect(container.textContent).toContain("Fresh 51");
    expect(container.textContent).not.toContain("Wrong offset");
    expect(rows.mock.calls.map(([request]) => request.cursor)).toEqual([
      undefined,
      "o:1",
      "o:1",
      undefined,
    ]);
    await click("Show more");
    expect(container.textContent).toContain("Not allowed");
    expect(container.textContent).not.toContain("Fresh 51");
    expect(container.textContent).not.toContain("Try again");
    expect([...container.querySelectorAll("button")].map((one) => one.textContent)).not.toContain(
      "Not allowed",
    );
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("narrows every native list in a Space by the page's one search and keeps their narrowing when it clears", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  function NativeList(props: {
    readonly name: string;
    readonly owner: string;
    readonly inline: boolean;
    readonly text?: string;
  }) {
    const [filter, setFilter] = useState({ owner: props.owner, text: props.text ?? "" });
    useAvalonSpacePageQuery(props.inline, filter.text, (text) =>
      setFilter((previous) => ({ ...previous, text })),
    );
    return <span>{`[${props.name}:${filter.owner}:${filter.text}]`}</span>;
  }
  function Page() {
    const focus = useAvalonSpaceFocus();
    return (
      <SpaceFocusContext.Provider value={focus}>
        <button type="button" onClick={() => focus.search("work", "acme")}>
          type
        </button>
        <button type="button" onClick={() => focus.search("work", "")}>
          clear
        </button>
        <NativeList name="tasks" owner="me" inline />
        <NativeList name="clients" owner="anyone" inline />
        <NativeList name="home" owner="me" inline={false} text="kept" />
      </SpaceFocusContext.Provider>
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const press = (label: string) =>
    act(() =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click(),
    );
  try {
    await act(async () => root.render(<Page />));
    await press("type");
    expect(container.textContent).toBe(
      "typeclear[tasks:me:acme][clients:anyone:acme][home:me:kept]",
    );
    await press("clear");
    expect(container.textContent).toBe("typeclear[tasks:me:][clients:anyone:][home:me:kept]");
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens the whole deal only for a bare deal slot or an older link", () => {
  const deal = { type: "slot", id: "current", slot: "deal" } as const;
  const extra = {
    type: "list",
    id: "next",
    source: { list: "work" },
    layout: "rows",
    columns: ["title"],
  } as const;
  const body = {
    version: 1,
    name: "Pipeline",
    pages: [
      { id: "deal", param: "key", blocks: [deal, { ...extra, hidden: true }] },
      { id: "details", param: "key", blocks: [deal, extra] },
      { id: "context", param: "key", blocks: [extra] },
    ],
  } as const;
  expect(avalonSpaceStandaloneDeal(body, "deal")).toBe(true);
  expect(avalonSpaceStandaloneDeal(body, "old")).toBe(true);
  expect(avalonSpaceStandaloneDeal(body, "details")).toBe(false);
  expect(avalonSpaceStandaloneDeal(body, "context")).toBe(false);
});

it("puts Quotes beside Invoices for whoever the host sends quotes, on one line that scrolls sideways", async () => {
  const list = (id: string) => ({ list: id, name: id, builtIn: true, states: [] }) as never;
  const onOpenList = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  const draw = (lists: ReadonlyArray<never>) =>
    act(async () =>
      root.render(
        <AvalonMoneyLedgerChips
          lists={lists}
          invoicesOn
          onOpenList={onOpenList}
          onReports={() => {}}
        />,
      ),
    );
  try {
    // The owner and a co-owner: the host sends them every Money list.
    await draw([list("invoices"), list("quotes"), list("expenses")]);
    const strip = container.querySelector('[data-scroll="sideways"]');
    expect(strip?.textContent).toBe("OverviewInvoicesQuotesExpensesBillsReports");
    const quotes = [...container.querySelectorAll("button")].find(
      (b) => b.textContent === "Quotes",
    );
    await act(async () => quotes?.click());
    expect(onOpenList).toHaveBeenCalledWith(expect.objectContaining({ list: "quotes" }));
    // A member without Money: the host sends no Money list, so no Quotes.
    await draw([]);
    expect(container.textContent).toBe("OverviewReports");
  } finally {
    await act(async () => root.unmount());
  }
});

it("says to update for a slot this phone doesn't draw, such as one a newer host retired", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  function Unknown() {
    const kit = useKit(true);
    const block = { type: "slot", id: "stages", slot: "dealStages" } as unknown as Parameters<
      typeof AvalonSpaceSlot
    >[0]["block"];
    return <AvalonSpaceSlot kit={kit} block={block} renderNative={() => null} />;
  }
  try {
    await act(async () => root.render(<Unknown />));
    expect(container.textContent).toBe("Update Avalon Flow to see this part.");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
