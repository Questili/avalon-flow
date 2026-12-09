import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import type {
  KinSpaceContainer,
  KinSpaceField,
  KinSpaceFigure,
  KinSpaceListBlock,
  KinSpaceRecordBlock,
  KinSpaceRow,
  KinSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { SpaceBlocks } from "./SpaceBlocks";

const NAME: KinSpaceField = { name: "title", label: "Name", kind: "text", writes: true };

const allClients: ReadonlyArray<KinSpaceRow> = Array.from({ length: 620 }, (_, i) => ({
  key: `CL-${i + 1}`,
  rev: 1,
  values: { title: `Invented Client ${i + 1}` },
  can: { edit: true, remove: true },
}));

const LIST_BLOCK: KinSpaceListBlock = {
  type: "list",
  id: "prospects",
  title: "Prospects",
  layout: "rows",
  source: { list: "clients" },
  columns: ["title"],
  opens: "prospect",
};

const FIGURE_BLOCK: KinSpaceFigure = {
  type: "figure",
  id: "prospect-count",
  title: "Total prospects",
  source: { list: "clients" },
  agg: { op: "count" },
};

function PagedSpace() {
  const m = useMessages();
  const view: KinSpaceView = {
    space: "prospects",
    body: {
      name: "Prospects",
      version: 1,
      pages: [{ id: "home", blocks: [FIGURE_BLOCK, LIST_BLOCK] }],
    },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "me",
    people: [],
    lists: [
      {
        list: "clients",
        fields: [NAME],
        rows: allClients.slice(0, 50),
        more: allClients.length - 50,
        total: allClients.length,
        nextCursor: "o:50",
      },
    ],
    summaries: [
      { id: "prospects", count: allClients.length },
      {
        id: "prospect-count",
        count: allClients.length,
        sums: [{ amount: allClients.length, currency: null }],
      },
    ],
  };
  const send = {
    rows: async (input: { readonly cursor?: string; readonly limit?: number }) => {
      const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
      const limit = input.limit ?? 50;
      const slice = allClients.slice(offset, offset + limit);
      const next = offset + slice.length;
      return {
        ok: true as const,
        value: {
          rows: slice,
          total: allClients.length,
          nextCursor: next < allClients.length ? `o:${next}` : null,
          seq: 1,
          asOf: "2026-12-09T00:00:00.000Z",
        },
      };
    },
  } as unknown as Kit["send"];
  const kit: Kit = {
    view,
    m,
    now: 0,
    param: undefined,
    settling: false,
    text: (field, value) =>
      kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
    reshape: () => undefined,
    edit: async () => true,
    send,
    openKey: null,
    open: () => undefined,
  };
  return (
    <div>
      <FigureBlock block={FIGURE_BLOCK} kit={kit} />
      <ListBlock block={LIST_BLOCK} kit={kit} />
    </div>
  );
}

function DeepSpace() {
  const m = useMessages();
  let node: KinSpaceContainer = {
    id: "leaf",
    type: "container",
    title: "Deepest Leaf",
    blocks: [],
  };
  for (let depth = 1; depth <= 60; depth += 1) {
    node = { id: `level-${depth}`, type: "container", blocks: [node] };
  }
  const page = { id: "home", blocks: [node] };
  const view: KinSpaceView = {
    space: "prospects",
    body: { name: "Deep", version: 1, pages: [page] },
    from: "mine",
    rev: 1,
    history: [],
    can: { add: [] },
    me: "me",
    people: [],
    lists: [],
  };
  const kit: Kit = {
    view,
    m,
    now: 0,
    param: undefined,
    settling: false,
    text: () => null,
    amount: (amount) => String(amount),
    reshape: () => undefined,
    edit: async () => true,
    send: {} as Kit["send"],
    openKey: null,
    open: () => undefined,
  };
  return <SpaceBlocks page={page} kit={kit} />;
}

describe("ListBlock paging over 600+ clients", () => {
  it("loads pages on demand without rendering all 620 rows at once, while header count and figure show 620", async () => {
    await using screen = await render(<PagedSpace />);
    // Figure shows full server-computed count 620.
    const figure = screen.container.querySelector('[data-kin-block="prospect-count"]');
    expect(figure?.textContent).toContain("620");

    // List header shows full count 620, and initially renders only page 1 (50 rows, not 620).
    await expect.element(screen.getByText("Invented Client 1", { exact: true })).toBeVisible();
    const listSection = screen.container.querySelector('[data-kin-block="prospects"]')!;
    expect(listSection.textContent).toContain("620");
    expect(listSection.querySelectorAll("[data-kin-row]").length).toBe(50);

    // Load remaining pages until Show more disappears and the last client is visible.
    for (let step = 0; step < 15; step += 1) {
      const more = [...listSection.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Show more",
      );
      if (more === undefined) break;
      const before = listSection.querySelectorAll("[data-kin-row]").length;
      more.click();
      await expect
        .poll(() => listSection.querySelectorAll("[data-kin-row]").length)
        .toBeGreaterThan(before);
    }
    await expect.element(screen.getByText("Invented Client 620", { exact: true })).toBeVisible();
    expect(listSection.querySelectorAll("[data-kin-row]").length).toBe(620);
  });

  it("renders a deeply nested container page without crashing", async () => {
    await using screen = await render(<DeepSpace />);
    await expect.element(screen.getByText("Deepest Leaf")).toBeVisible();
  });

  it("H3: opens record 51+ directly from view.opened and shows full server figure total on a record page", async () => {
    const RECORD_BLOCK: KinSpaceRecordBlock = {
      type: "record",
      id: "prospect-record",
      list: "clients",
      fields: ["title"],
    };
    const RECORD_FIGURE: KinSpaceFigure = {
      type: "figure",
      id: "record-deals-count",
      title: "Linked deals",
      source: { list: "clients", where: [{ field: "title", op: "is", value: "$param.key" }] },
      agg: { op: "count" },
    };
    function DirectLinkedRecord() {
      const m = useMessages();
      const view: KinSpaceView = {
        space: "prospects",
        body: {
          name: "Prospects",
          version: 1,
          pages: [
            { id: "home", blocks: [LIST_BLOCK] },
            { id: "prospect", param: "key", blocks: [RECORD_BLOCK, RECORD_FIGURE] },
          ],
        },
        from: "starter",
        rev: 0,
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [{ list: "clients", fields: [NAME], rows: allClients.slice(0, 50), more: 570 }],
        summaries: [
          { id: "record-deals-count", count: 85, sums: [{ amount: 85, currency: null }] },
        ],
        opened: [{ list: "clients", row: allClients[599]! }],
      };
      const kit: Kit = {
        view,
        m,
        now: 0,
        param: "CL-600",
        settling: false,
        text: (field, value) =>
          kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
        amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
        reshape: () => undefined,
        edit: async () => true,
        send: {} as Kit["send"],
        openKey: "CL-600",
        open: () => undefined,
      };
      return (
        <div>
          <RecordBlock block={RECORD_BLOCK} kit={kit} />
          <FigureBlock block={RECORD_FIGURE} kit={kit} />
        </div>
      );
    }
    await using screen = await render(<DirectLinkedRecord />);
    await expect.element(screen.getByRole("textbox")).toHaveValue("Invented Client 600");
    const fig = screen.container.querySelector('[data-kin-block="record-deals-count"]');
    expect(fig?.textContent).toContain("85");
  });

  it("S2: keeps loaded pages in place when an unrelated edit refreshes the list", async () => {
    function LivePagedSpace() {
      const m = useMessages();
      const [row1Rev, setRow1Rev] = useState(1);
      const liveClients = allClients.map((row, idx) =>
        idx === 0
          ? { ...row, rev: row1Rev, values: { title: `Invented Client 1 (rev ${row1Rev})` } }
          : row,
      );
      const view: KinSpaceView = {
        space: "prospects",
        body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [LIST_BLOCK] }] },
        from: "starter",
        rev: 0,
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [
          {
            list: "clients",
            fields: [NAME],
            rows: liveClients.slice(0, 50),
            more: liveClients.length - 50,
            total: liveClients.length,
            nextCursor: "o:50",
          },
        ],
        summaries: [{ id: "prospects", count: liveClients.length }],
      };
      const send = {
        rows: async (input: { readonly cursor?: string; readonly limit?: number }) => {
          const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
          const limit = input.limit ?? 50;
          const slice = liveClients.slice(offset, offset + limit);
          const next = offset + slice.length;
          return {
            ok: true as const,
            value: {
              rows: slice,
              total: liveClients.length,
              nextCursor: next < liveClients.length ? `o:${next}` : null,
              seq: row1Rev,
              asOf: "2026-12-09T00:00:00.000Z",
            },
          };
        },
      } as unknown as Kit["send"];
      const kit: Kit = {
        view,
        m,
        now: 0,
        param: undefined,
        settling: false,
        text: (field, value) =>
          kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
        amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
        reshape: () => undefined,
        edit: async () => true,
        send,
        openKey: null,
        open: () => undefined,
      };
      return (
        <div>
          <button type="button" onClick={() => setRow1Rev((r) => r + 1)}>
            Bump row 1
          </button>
          <ListBlock block={LIST_BLOCK} kit={kit} />
        </div>
      );
    }
    await using screen = await render(<LivePagedSpace />);
    const listSection = screen.container.querySelector('[data-kin-block="prospects"]')!;
    await expect.poll(() => listSection.querySelectorAll("[data-kin-row]").length).toBe(50);

    // Load page 2 -> 100 rows rendered.
    const more = [...listSection.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Show more",
    )!;
    more.click();
    await expect.poll(() => listSection.querySelectorAll("[data-kin-row]").length).toBe(100);

    // Trigger an unrelated edit to row 1: row 1 updates in place AND 100 rows stay loaded!
    await screen.getByRole("button", { name: "Bump row 1" }).click();
    await expect.element(screen.getByText("Invented Client 1 (rev 2)")).toBeVisible();
    expect(listSection.querySelectorAll("[data-kin-row]").length).toBe(100);
  });

  it("S3: board columns load their own pages and never show an empty lane under a non-zero header", async () => {
    const STAGE: KinSpaceField = {
      name: "stage",
      label: "Stage",
      kind: "choice",
      writes: true,
      options: [
        { id: "new", name: "New" },
        { id: "proposal", name: "Proposal" },
      ],
    };
    const BOARD_BLOCK: KinSpaceListBlock = {
      type: "list",
      id: "pipeline",
      title: "Pipeline",
      layout: "board",
      groupBy: "stage",
      source: { list: "deals" },
      columns: ["title"],
    };
    const newRows: ReadonlyArray<KinSpaceRow> = Array.from({ length: 55 }, (_, i) => ({
      key: `DL-N${i + 1}`,
      rev: 1,
      values: { title: `Invented New Deal ${i + 1}`, stage: "new" },
      can: { edit: true, remove: false },
    }));
    const proposalRows: ReadonlyArray<KinSpaceRow> = Array.from({ length: 12 }, (_, i) => ({
      key: `DL-P${i + 1}`,
      rev: 1,
      values: { title: `Invented Proposal ${i + 1}`, stage: "proposal" },
      can: { edit: true, remove: false },
    }));
    function PagedBoard() {
      const m = useMessages();
      const view: KinSpaceView = {
        space: "prospects",
        body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [BOARD_BLOCK] }] },
        from: "starter",
        rev: 0,
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [
          {
            list: "deals",
            fields: [NAME, STAGE],
            // First 50 raw rows are all in "new", so "proposal" has 0 rows in raw page 1!
            rows: newRows.slice(0, 50),
            more: 17,
            total: 67,
            nextCursor: "o:50",
          },
        ],
        summaries: [
          {
            id: "pipeline",
            count: 67,
            groups: [
              { value: "new", count: 55 },
              { value: "proposal", count: 12 },
            ],
          },
        ],
      };
      const send = {
        rows: async (input: {
          readonly groupValue?: string | null;
          readonly cursor?: string;
          readonly limit?: number;
        }) => {
          const source = input.groupValue === "proposal" ? proposalRows : newRows;
          const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
          const limit = input.limit ?? 50;
          const slice = source.slice(offset, offset + limit);
          const next = offset + slice.length;
          return {
            ok: true as const,
            value: {
              rows: slice,
              total: source.length,
              nextCursor: next < source.length ? `o:${next}` : null,
              seq: 1,
              asOf: "2026-12-09T00:00:00.000Z",
            },
          };
        },
      } as unknown as Kit["send"];
      const kit: Kit = {
        view,
        m,
        now: 0,
        param: undefined,
        settling: false,
        text: (field, value) =>
          kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
        amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
        reshape: () => undefined,
        edit: async () => true,
        send,
        openKey: null,
        open: () => undefined,
      };
      return <ListBlock block={BOARD_BLOCK} kit={kit} />;
    }
    await using screen = await render(<PagedBoard />);
    // Proposal lane loads its own 12 cards even though raw page 1 had 0 proposal rows!
    await expect.element(screen.getByText("Invented Proposal 1", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Invented Proposal 12", { exact: true })).toBeVisible();
  });

  it("Round 3 (Item 2): moves deal 30 from New to Proposal on a 60-deal board with a stable send", async () => {
    const STAGE: KinSpaceField = {
      name: "stage",
      label: "Stage",
      kind: "choice",
      writes: true,
      options: [
        { id: "new", name: "New" },
        { id: "proposal", name: "Proposal" },
      ],
    };
    const BOARD_BLOCK: KinSpaceListBlock = {
      id: "deals-board",
      type: "list",
      title: "Deals",
      source: { list: "deals" },
      layout: "board",
      groupBy: "stage",
      columns: ["title", "stage"],
    };
    const baseDeals: Array<KinSpaceRow> = Array.from({ length: 60 }, (_, i) => ({
      key: `DL-${i + 1}`,
      rev: 1,
      values: {
        title: `Invented Deal ${i + 1}`,
        stage: i < 48 ? "new" : "proposal",
      },
      can: { edit: true, remove: false },
    }));

    let isMoved = false;
    // Stable send reference across renders (just like React Compiler produces in the real app).
    const stableSend = {
      rows: async (input: {
        readonly groupValue?: string | null;
        readonly cursor?: string;
        readonly limit?: number;
        readonly sinceSeq?: number;
      }) => {
        const current = isMoved
          ? baseDeals.map((d) =>
              d.key === "DL-30" ? { ...d, rev: 2, values: { ...d.values, stage: "proposal" } } : d,
            )
          : baseDeals;
        const lane = current.filter((d) => d.values.stage === input.groupValue);
        const curSeq = isMoved ? 2 : 1;
        if (input.sinceSeq !== undefined && input.sinceSeq < curSeq) {
          const deal30 = lane.findIndex((d) => d.key === "DL-30");
          return {
            ok: true as const,
            value: {
              rows: [],
              delta:
                deal30 >= 0
                  ? { updated: [{ index: deal30, row: lane[deal30]! }], removed: [] }
                  : { updated: [], removed: ["DL-30"] },
              total: lane.length,
              nextCursor: null,
              seq: curSeq,
              asOf: "2026-12-09T00:00:00.000Z",
            },
          };
        }
        const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
        const limit = input.limit ?? 50;
        const slice = lane.slice(offset, offset + limit);
        return {
          ok: true as const,
          value: {
            rows: slice,
            total: lane.length,
            nextCursor: offset + slice.length < lane.length ? `o:${offset + slice.length}` : null,
            seq: curSeq,
            asOf: "2026-12-09T00:00:00.000Z",
          },
        };
      },
    } as unknown as Kit["send"];

    function StableSendBoard() {
      const m = useMessages();
      const [moved, setMoved] = useState(false);
      const deals = moved
        ? baseDeals.map((d) =>
            d.key === "DL-30" ? { ...d, rev: 2, values: { ...d.values, stage: "proposal" } } : d,
          )
        : baseDeals;
      const newDeals = deals.filter((d) => d.values.stage === "new");
      const propDeals = deals.filter((d) => d.values.stage === "proposal");
      const seq = moved ? 2 : 1;
      const view: KinSpaceView = {
        space: "prospects",
        body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [BOARD_BLOCK] }] },
        from: "starter",
        rev: 0,
        seq,
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [
          {
            list: "deals",
            fields: [NAME, STAGE],
            // Notice: deal 30 is NOT row 0; row 0 is DL-1 and never changes!
            rows: deals.slice(0, 50),
            more: 10,
            total: 60,
            nextCursor: "o:50",
          },
        ],
        summaries: [
          {
            id: "deals-board",
            count: 60,
            groups: [
              { value: "new", count: newDeals.length },
              { value: "proposal", count: propDeals.length },
            ],
          },
        ],
      };
      const kit: Kit = {
        view,
        m,
        now: 0,
        param: undefined,
        settling: false,
        text: (field, value) =>
          kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
        amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
        reshape: () => undefined,
        edit: async () => true,
        send: stableSend,
        openKey: null,
        open: () => undefined,
      };
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              isMoved = true;
              setMoved(true);
            }}
          >
            Move deal 30
          </button>
          <ListBlock block={BOARD_BLOCK} kit={kit} />
        </div>
      );
    }

    await using screen = await render(<StableSendBoard />);
    await expect.element(screen.getByText("Invented Deal 30", { exact: true })).toBeVisible();
    // Before move, DL-30 is in the first lane (New) and not in the second lane (Proposal).
    const lanesBefore = screen.container.querySelectorAll('[role="listitem"]');
    expect(lanesBefore[0]?.textContent).toContain("Invented Deal 30");
    expect(lanesBefore[1]?.textContent).not.toContain("Invented Deal 30");

    await screen.getByRole("button", { name: "Move deal 30" }).click();

    // After move, DL-30 leaves New and appears in Proposal even with a stable send!
    await expect
      .poll(() => {
        const lanesAfter = screen.container.querySelectorAll('[role="listitem"]');
        return (
          !(lanesAfter[0]?.textContent ?? "").includes("Invented Deal 30") &&
          (lanesAfter[1]?.textContent ?? "").includes("Invented Deal 30")
        );
      })
      .toBe(true);
  });

  it("Round 3 (Item 6): does not double-fetch page 1 on mount and refreshes scrolled rows via sinceSeq delta", async () => {
    const rpcCalls: Array<{ cursor?: string; sinceSeq?: number; limit?: number }> = [];
    let isEdited = false;
    const stableSend = {
      rows: async (input: {
        readonly cursor?: string;
        readonly limit?: number;
        readonly sinceSeq?: number;
      }) => {
        rpcCalls.push({
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
          ...(input.sinceSeq === undefined ? {} : { sinceSeq: input.sinceSeq }),
          ...(input.limit === undefined ? {} : { limit: input.limit }),
        });
        const current = isEdited
          ? allClients.map((r, i) =>
              i === 0 ? { ...r, rev: 2, values: { title: "Invented Client 1 (delta)" } } : r,
            )
          : allClients;
        if (input.sinceSeq !== undefined) {
          return {
            ok: true as const,
            value: {
              rows: [],
              delta: { updated: [{ index: 0, row: current[0]! }], removed: [] },
              total: current.length,
              nextCursor: "o:100",
              seq: 2,
              asOf: "2026-12-09T00:00:00.000Z",
            },
          };
        }
        const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
        const limit = input.limit ?? 50;
        const slice = current.slice(offset, offset + limit);
        return {
          ok: true as const,
          value: {
            rows: slice,
            total: current.length,
            nextCursor:
              offset + slice.length < current.length ? `o:${offset + slice.length}` : null,
            seq: isEdited ? 2 : 1,
            asOf: "2026-12-09T00:00:00.000Z",
          },
        };
      },
    } as unknown as Kit["send"];

    function DeltaList() {
      const m = useMessages();
      const [edited, setEdited] = useState(false);
      const rowsNow = edited
        ? allClients.map((r, i) =>
            i === 0 ? { ...r, rev: 2, values: { title: "Invented Client 1 (delta)" } } : r,
          )
        : allClients;
      const view: KinSpaceView = {
        space: "prospects",
        body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [LIST_BLOCK] }] },
        from: "starter",
        rev: 0,
        seq: edited ? 2 : 1,
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [
          {
            list: "clients",
            fields: [NAME],
            rows: rowsNow.slice(0, 50),
            more: rowsNow.length - 50,
            total: rowsNow.length,
            nextCursor: "o:50",
          },
        ],
        summaries: [{ id: "prospects", count: rowsNow.length }],
      };
      const kit: Kit = {
        view,
        m,
        now: 0,
        param: undefined,
        settling: false,
        text: (field, value) =>
          kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
        amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
        reshape: () => undefined,
        edit: async () => true,
        send: stableSend,
        openKey: null,
        open: () => undefined,
      };
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              isEdited = true;
              setEdited(true);
            }}
          >
            Edit row 1
          </button>
          <ListBlock block={LIST_BLOCK} kit={kit} />
        </div>
      );
    }

    await using screen = await render(<DeltaList />);
    await expect.element(screen.getByText("Invented Client 1", { exact: true })).toBeVisible();
    // 0 RPC calls on mount (page 1 came from kit.view.lists).
    expect(rpcCalls).toHaveLength(0);

    // Load page 2+ (scrolling to "Show more" also exercises IntersectionObserver prefetch).
    await screen.getByRole("button", { name: "Show more" }).click();
    await expect.element(screen.getByText("Invented Client 100", { exact: true })).toBeVisible();
    expect(rpcCalls[0]).toEqual({ cursor: "o:50", limit: 50 });
    const callsBeforeEdit = rpcCalls.length;

    // Live refresh sends ONE sinceSeq delta RPC (never re-downloading every scrolled page) and keeps loaded rows mounted.
    await screen.getByRole("button", { name: "Edit row 1" }).click();
    await expect
      .element(screen.getByText("Invented Client 1 (delta)", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("Invented Client 100", { exact: true })).toBeVisible();
    expect(rpcCalls).toHaveLength(callsBeforeEdit + 1);
    expect(rpcCalls.at(-1)?.sinceSeq).toBe(1);
  });
});
