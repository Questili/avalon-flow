import {
  EnvironmentId,
  KinOrgId,
  type KinDealsInput,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { KinSpaceSlot, useProspectSearch } from "./KinSpaceSlots";
import type { KinSpaceKit } from "./state/kinSpaceKit";

type Children = { readonly children?: ReactNode };
type Press = { readonly label: string; readonly onPress: () => void };
const host = vi.hoisted(() => ({
  read: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: host.navigate }) }));
vi.mock("react-native", () => ({ View: ({ children }: Children) => <div>{children}</div> }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: ({ label, onPress }: Press) => (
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
vi.mock("./components/KinLoadFailed", () => ({ KinLoadFailed: () => null }));
vi.mock("./components/KinScreenState", () => ({ KinLoading: () => null }));
vi.mock("./components/KinSkeletons", () => ({ KinSkeletonBlock: () => null }));
vi.mock("./components/KinWorkPieces", () => ({ KinWorkStaleNotice: () => null }));
vi.mock("./state/kinChatOnly", () => ({ useKinIsOwnerLevel: () => false }));
vi.mock("./state/useKinMoney", () => ({ useKinRates: () => null }));
vi.mock("./state/useKinWork", () => ({
  useKinWorkDirectory: () => ({ names: { people: new Map(), agents: new Map(), zone: null } }),
}));
vi.mock("./state/useKinDeals", () => ({
  useKinDeals: (target: unknown, input: KinDealsInput | null) =>
    input === null ? { waiting: false, refresh: () => {} } : host.read(target, input),
}));
vi.mock("./KinDealsList", () => ({
  DealNumbers: () => null,
  DealFigures: ({ numbers }: { numbers: { wonThisMonth: { count: number } } }) => (
    <span>{numbers.wonThisMonth.count} won this month</span>
  ),
  KinDealRowButton: ({ row, onPress }: { row: { title: string }; onPress: () => void }) => (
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

function Slots({ allowed, rows }: { allowed: boolean; rows?: KinSpaceKit["send"]["rows"] }) {
  const [owner, narrowTo] = useState<KinWorkPrincipal | null>(null);
  const kit: KinSpaceKit = {
    m: mFallback,
    target: { environmentId: EnvironmentId.make("host"), orgId: KinOrgId.make("company") },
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
      {results ?? slots.map((block) => <KinSpaceSlot key={block.id} kit={kit} block={block} />)}
    </>
  );
}

it("keeps filters, figures, concern drill-in and all closed pages scoped to the same agent, and stops reading when Deals is removed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.read.mockImplementation((_: unknown, input: KinDealsInput) => {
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
      "KinDealsConcern",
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
    .fn<KinSpaceKit["send"]["rows"]>()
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
