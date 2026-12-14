import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import {
  SpaceFocusContext,
  useKinSpaceFocus,
} from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import {
  KinSpaceRowsInput,
  type KinSpaceContainer,
  type KinSpaceField,
  type KinSpaceFigure,
  type KinSpaceListBlock,
  type KinSpaceRecordBlock,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { SpaceBlocks } from "./SpaceBlocks";

const TEST_TARGET = { environmentId: "env", orgId: "org" } as unknown as Kit["target"];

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
    target: TEST_TARGET,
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
    owner: null,
    narrowTo: () => undefined,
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
    target: TEST_TARGET,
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
    owner: null,
    narrowTo: () => undefined,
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
        target: TEST_TARGET,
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
        owner: null,
        narrowTo: () => undefined,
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
        target: TEST_TARGET,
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
        owner: null,
        narrowTo: () => undefined,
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
        target: TEST_TARGET,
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
        owner: null,
        narrowTo: () => undefined,
      };
      return <ListBlock block={BOARD_BLOCK} kit={kit} />;
    }
    await using screen = await render(<PagedBoard />);
    // Proposal lane loads its own 12 cards even though raw page 1 had 0 proposal rows!
    await expect.element(screen.getByText("Invented Proposal 1", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Invented Proposal 12", { exact: true })).toBeVisible();
  });

  it("a paged board narrowed from one person to another shows only the second's cards", async () => {
    const STAGE: KinSpaceField = {
      name: "stage",
      label: "Stage",
      kind: "choice",
      writes: true,
      options: [{ id: "new", name: "New" }],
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
    const cardsOf = (who: "A" | "B"): ReadonlyArray<KinSpaceRow> =>
      Array.from({ length: 55 }, (_, i) => ({
        key: `DL-${who}${i + 1}`,
        rev: 1,
        values: { title: `Invented ${who} deal ${i + 1}`, stage: "new" },
        can: { edit: true, remove: false },
      }));
    function Narrowed() {
      const m = useMessages();
      const [who, setWho] = useState<"A" | "B">("A");
      const rows = cardsOf(who);
      const owner = { _tag: "person" as const, personId: `person-${who}` as never };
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
            rows: rows.slice(0, 50),
            more: 5,
            total: 55,
            nextCursor: "o:50",
          },
        ],
        summaries: [{ id: "pipeline", count: 55, groups: [{ value: "new", count: 55 }] }],
        seq: 7,
        stamp: "st",
      };
      // An older host's answer: one stamp whoever the list is narrowed to, so a refresh at the
      // same seq is an empty delta. The board itself must not carry one person's cards over.
      const send = {
        rows: async (input: {
          readonly cursor?: string;
          readonly limit?: number;
          readonly window?: number;
          readonly sinceSeq?: number;
        }) => {
          const base = { total: 55, seq: 7, stamp: "st", asOf: "2026-12-09T00:00:00.000Z" };
          if (input.sinceSeq !== undefined)
            return {
              ok: true as const,
              value: { ...base, rows: [], delta: { updated: [], removed: [] }, nextCursor: "o:50" },
            };
          const offset = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
          const slice = rows.slice(offset, offset + (input.limit ?? 50));
          const next = offset + slice.length;
          return {
            ok: true as const,
            value: { ...base, rows: slice, nextCursor: next < rows.length ? `o:${next}` : null },
          };
        },
      } as unknown as Kit["send"];
      const kit: Kit = {
        target: TEST_TARGET,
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
        owner,
        narrowTo: () => undefined,
      };
      return (
        <>
          <button type="button" onClick={() => setWho("B")}>
            Narrow to B
          </button>
          <ListBlock block={BOARD_BLOCK} kit={kit} />
        </>
      );
    }
    await using screen = await render(<Narrowed />);
    await expect.element(screen.getByText("Invented A deal 1", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Narrow to B" }).click();
    await expect.element(screen.getByText("Invented B deal 1", { exact: true })).toBeVisible();
    const board = screen.container.querySelector('[data-kin-block="pipeline"]')!;
    expect(board.textContent).not.toMatch(/Invented A deal/);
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
        target: TEST_TARGET,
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
        owner: null,
        narrowTo: () => undefined,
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

  it("keeps a list scrolled past 100 rows current, even when a page lands after the change", async () => {
    // The host's side, decoded through the real request schema as the server would.
    const decodeInput = Schema.decodeUnknownExit(KinSpaceRowsInput);
    const base = allClients.slice(0, 200);
    let hostSeq = 1;
    const hostRows = () =>
      hostSeq === 1
        ? base
        : base.map((row, index) =>
            index === 4 || index === 120
              ? { ...row, rev: 2, values: { title: `${row.values.title} (live)` } }
              : row,
          );
    const calls: Array<KinSpaceRowsInput | "refused"> = [];
    const send = {
      rows: async (raw: unknown) => {
        const decoded = decodeInput({ orgId: "org", space: "prospects", ...(raw as object) });
        if (Exit.isFailure(decoded)) {
          calls.push("refused");
          return { ok: false as const, error: "invalid" };
        }
        const input = decoded.value;
        calls.push(input);
        const now = hostRows();
        const meta = {
          total: now.length,
          seq: hostSeq,
          stamp: "st",
          asOf: "2026-12-09T00:00:00.000Z",
        };
        const page = (from: number, size: number) => {
          const slice = now.slice(from, from + size);
          const next = from + slice.length;
          return { ...meta, rows: slice, nextCursor: next < now.length ? `o:${next}` : null };
        };
        if (input.sinceSeq === undefined || input.cursor !== undefined) {
          const from = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
          return { ok: true as const, value: page(from, Math.min(input.limit ?? 50, 100)) };
        }
        const size = input.window ?? input.limit ?? 50;
        if (input.sinceStamp !== "st") return { ok: true as const, value: page(0, size) };
        const updated =
          input.sinceSeq >= hostSeq
            ? []
            : [4, 120]
                .filter((index) => index < size)
                .map((index) => ({ index, row: now[index]! }));
        return {
          ok: true as const,
          value: {
            ...meta,
            rows: [],
            delta: { updated, removed: [] },
            nextCursor: size < now.length ? `o:${size}` : null,
          },
        };
      },
    } as unknown as Kit["send"];

    function LiveList() {
      const m = useMessages();
      const [seq, setSeq] = useState(1);
      const now = seq === 1 ? base : hostRows();
      const view: KinSpaceView = {
        space: "prospects",
        body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [LIST_BLOCK] }] },
        from: "starter",
        rev: 0,
        seq,
        stamp: "st",
        history: [],
        can: { add: [] },
        me: "me",
        people: [],
        lists: [
          {
            list: "clients",
            fields: [NAME],
            rows: now.slice(0, 50),
            more: now.length - 50,
            total: now.length,
            nextCursor: "o:50",
          },
        ],
        summaries: [{ id: "prospects", count: now.length }],
      };
      const kit: Kit = {
        target: TEST_TARGET,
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
        owner: null,
        narrowTo: () => undefined,
      };
      return (
        <div>
          <button type="button" onClick={() => setSeq(hostSeq)}>
            Hear the change
          </button>
          <ListBlock block={LIST_BLOCK} kit={kit} />
        </div>
      );
    }

    await using screen = await render(<LiveList />);
    await expect.element(screen.getByText("Invented Client 1", { exact: true })).toBeVisible();
    // Page 1 came with the view: nothing is fetched on mount.
    expect(calls).toHaveLength(0);
    const section = screen.container.querySelector('[data-kin-block="prospects"]')!;
    const rowCount = () => section.querySelectorAll("[data-kin-row]").length;
    const showMoreUntil = async (count: number) => {
      while (rowCount() < count) {
        const before = rowCount();
        const more = [...section.querySelectorAll("button")].find(
          (button) => button.textContent?.trim() === "Show more",
        );
        more?.click();
        await expect.poll(rowCount).toBeGreaterThan(before);
      }
    };
    await showMoreUntil(150);

    // The record changes on the host; the last page is read after it, before the view hears.
    hostSeq = 2;
    await showMoreUntil(200);
    await expect.element(screen.getByText("Invented Client 200", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Hear the change" }).click();

    await expect
      .element(screen.getByText("Invented Client 121 (live)", { exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByText("Invented Client 5 (live)", { exact: true }))
      .toBeVisible();
    expect(rowCount()).toBe(200);
    expect(calls).not.toContain("refused");
    const refreshes = calls.filter(
      (call): call is KinSpaceRowsInput => call !== "refused" && call.sinceSeq !== undefined,
    );
    expect(refreshes.at(-1)).toMatchObject({ sinceSeq: 1, sinceStamp: "st", window: 200 });
    // Every row is fetched at most once by paging; the refresh never re-reads them.
    expect(
      calls.filter(
        (call) => call !== "refused" && call.cursor === undefined && call.sinceSeq === undefined,
      ),
    ).toEqual([]);
  });

  /**
   * A host whose page answers can be held back: the next page read at `cursor` waits until
   * released, carrying the rows as they were when it was asked.
   */
  const heldHost = (rowsAt: (seq: number) => ReadonlyArray<KinSpaceRow>) => {
    const decodeInput = Schema.decodeUnknownExit(KinSpaceRowsInput);
    const host = {
      seq: 1,
      holdAt: null as string | null,
      release: null as (() => void) | null,
      holdRefresh: false,
      releaseRefresh: null as (() => void) | null,
      refreshes: 0,
      pages: [] as Array<string>,
      send: {
        rows: async (raw: unknown) => {
          const decoded = decodeInput({ orgId: "org", space: "prospects", ...(raw as object) });
          if (Exit.isFailure(decoded)) return { ok: false as const, error: "invalid" };
          const input = decoded.value;
          const group = input.groupValue;
          const now = rowsAt(host.seq).filter(
            (row) => group === undefined || row.values.stage === group,
          );
          const meta = {
            total: now.length,
            seq: host.seq,
            stamp: "st",
            asOf: "2026-12-09T00:00:00.000Z",
          };
          const page = (from: number, size: number) => {
            const slice = now.slice(from, from + size);
            const next = from + slice.length;
            return { ...meta, rows: slice, nextCursor: next < now.length ? `o:${next}` : null };
          };
          let value;
          if (input.sinceSeq === undefined || input.cursor !== undefined) {
            const from = input.cursor === undefined ? 0 : Number(input.cursor.slice(2));
            host.pages.push(input.cursor ?? "o:0");
            value = page(from, Math.min(input.limit ?? 50, 100));
          } else {
            host.refreshes += 1;
            const size = input.window ?? 50;
            const index = now.findIndex((row) => row.rev === 2);
            const updated =
              input.sinceSeq >= host.seq || index < 0 || index >= size
                ? []
                : [{ index, row: now[index]! }];
            value = {
              ...meta,
              rows: [],
              delta: { updated, removed: [] },
              nextCursor: size < now.length ? `o:${size}` : null,
            };
          }
          const answer = { ok: true as const, value };
          if (input.sinceSeq !== undefined && host.holdRefresh) {
            host.holdRefresh = false;
            return new Promise<typeof answer>((resolve) => {
              host.releaseRefresh = () => resolve(answer);
            });
          }
          if (input.cursor !== undefined && input.cursor === host.holdAt) {
            host.holdAt = null;
            return new Promise<typeof answer>((resolve) => {
              host.release = () => resolve(answer);
            });
          }
          return answer;
        },
      } as unknown as Kit["send"],
    };
    return host;
  };
  const liveKit = (
    m: Kit["m"],
    block: KinSpaceListBlock,
    fields: ReadonlyArray<KinSpaceField>,
    seq: number,
    now: ReadonlyArray<KinSpaceRow>,
    send: Kit["send"],
    summary: NonNullable<KinSpaceView["summaries"]>[number],
  ): Kit => {
    const view: KinSpaceView = {
      space: "prospects",
      body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [block] }] },
      from: "starter",
      rev: 0,
      seq,
      stamp: "st",
      history: [],
      can: { add: [] },
      me: "me",
      people: [],
      lists: [
        {
          list: block.source.list,
          fields,
          rows: now.slice(0, 50),
          more: now.length - 50,
          total: now.length,
          nextCursor: "o:50",
        },
      ],
      summaries: [summary],
    };
    return {
      target: TEST_TARGET,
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
      owner: null,
      narrowTo: () => undefined,
    };
  };

  it("never shows a page read before a change once a refresh has covered that change (list)", async () => {
    const base = allClients.slice(0, 150);
    const rowsAt = (seq: number) =>
      seq === 1
        ? base
        : base.map((row, index) =>
            index === 59 ? { ...row, rev: 2, values: { title: "Invented Client 60 (live)" } } : row,
          );
    const host = heldHost(rowsAt);
    function HeldList() {
      const m = useMessages();
      const [seq, setSeq] = useState(1);
      const now = rowsAt(seq);
      const kit = liveKit(m, LIST_BLOCK, [NAME], seq, now, host.send, {
        id: "prospects",
        count: now.length,
      });
      return (
        <div>
          <button type="button" onClick={() => setSeq(host.seq)}>
            Hear the change
          </button>
          <ListBlock block={LIST_BLOCK} kit={kit} />
        </div>
      );
    }
    // Page 2 is asked for at change 1 and held back; the change lands and the page hears it first.
    host.holdAt = "o:50";
    await using screen = await render(<HeldList />);
    await expect.element(screen.getByText("Invented Client 1", { exact: true })).toBeVisible();
    const section = screen.container.querySelector('[data-kin-block="prospects"]')!;
    [...section.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "Show more")
      ?.click();
    await expect.poll(() => host.release !== null).toBe(true);
    host.seq = 2;
    await screen.getByRole("button", { name: "Hear the change" }).click();
    await expect.poll(() => host.refreshes).toBe(1);
    host.release!();
    await expect
      .element(screen.getByText("Invented Client 60 (live)", { exact: true }))
      .toBeVisible();
    expect(section.textContent).not.toMatch(/Invented Client 60(?! \(live\))/);
    expect(section.querySelectorAll("[data-kin-row]").length).toBe(100);
  });

  it("a page asked for during a refresh waits for it, and the refresh is sent once", async () => {
    const base = allClients.slice(0, 150);
    const rowsAt = (seq: number) =>
      seq === 1
        ? base
        : base.map((row, index) =>
            index === 9 ? { ...row, rev: 2, values: { title: "Invented Client 10 (live)" } } : row,
          );
    const host = heldHost(rowsAt);
    function SlowRefresh() {
      const m = useMessages();
      const [seq, setSeq] = useState(1);
      const now = rowsAt(seq);
      const kit = liveKit(m, LIST_BLOCK, [NAME], seq, now, host.send, {
        id: "prospects",
        count: now.length,
      });
      return (
        <div>
          <button type="button" onClick={() => setSeq(host.seq)}>
            Hear the change
          </button>
          <ListBlock block={LIST_BLOCK} kit={kit} />
        </div>
      );
    }
    await using screen = await render(<SlowRefresh />);
    await expect.element(screen.getByText("Invented Client 1", { exact: true })).toBeVisible();
    host.seq = 2;
    host.holdRefresh = true;
    await screen.getByRole("button", { name: "Hear the change" }).click();
    await expect.poll(() => host.releaseRefresh !== null).toBe(true);
    const section = screen.container.querySelector('[data-kin-block="prospects"]')!;
    [...section.querySelectorAll("button")]
      .find((button) => button.textContent?.trim() === "Show more")
      ?.click();
    host.releaseRefresh!();
    await expect.element(screen.getByText("Invented Client 100", { exact: true })).toBeVisible();
    await expect
      .element(screen.getByText("Invented Client 10 (live)", { exact: true }))
      .toBeVisible();
    expect(host.refreshes).toBe(1);
    expect(host.pages).toEqual(["o:50"]);
  });

  it("never shows a lane's page read before a change once a refresh has covered that change (board)", async () => {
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
    const BOARD: KinSpaceListBlock = {
      type: "list",
      id: "pipeline",
      title: "Pipeline",
      layout: "board",
      groupBy: "stage",
      source: { list: "deals" },
      columns: ["title"],
    };
    const deals: ReadonlyArray<KinSpaceRow> = [
      ...Array.from({ length: 120 }, (_, i) => ({
        key: `DL-N${i + 1}`,
        rev: 1,
        values: { title: `Invented New Deal ${i + 1}`, stage: "new" },
        can: { edit: true, remove: false },
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        key: `DL-P${i + 1}`,
        rev: 1,
        values: { title: `Invented Proposal ${i + 1}`, stage: "proposal" },
        can: { edit: true, remove: false },
      })),
    ];
    const rowsAt = (seq: number) =>
      seq === 1
        ? deals
        : deals.map((row, index) =>
            index === 59
              ? { ...row, rev: 2, values: { title: "Invented New Deal 60 (live)", stage: "new" } }
              : row,
          );
    const host = heldHost(rowsAt);
    function HeldBoard() {
      const m = useMessages();
      const [seq, setSeq] = useState(1);
      const now = rowsAt(seq);
      const kit = liveKit(m, BOARD, [NAME, STAGE], seq, now, host.send, {
        id: "pipeline",
        count: now.length,
        groups: [
          { value: "new", count: 120 },
          { value: "proposal", count: 5 },
        ],
      });
      return (
        <div>
          <button type="button" onClick={() => setSeq(host.seq)}>
            Hear the change
          </button>
          <ListBlock block={BOARD} kit={kit} />
        </div>
      );
    }
    await using screen = await render(<HeldBoard />);
    await expect.element(screen.getByText("Invented Proposal 5", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Invented New Deal 50", { exact: true })).toBeVisible();
    host.holdAt = "o:50";
    await screen.getByRole("button", { name: "Show more" }).click();
    await expect.poll(() => host.release !== null).toBe(true);
    host.seq = 2;
    await screen.getByRole("button", { name: "Hear the change" }).click();
    await expect.poll(() => host.refreshes).toBe(2);
    host.release!();
    await expect
      .element(screen.getByText("Invented New Deal 60 (live)", { exact: true }))
      .toBeVisible();
    const board = screen.container.querySelector('[data-kin-block="pipeline"]')!;
    expect(board.textContent).not.toMatch(/Invented New Deal 60(?! \(live\))/);
    await expect.element(screen.getByText("Invented New Deal 100", { exact: true })).toBeVisible();
  });
});

const TASK_FIELDS: ReadonlyArray<KinSpaceField> = [
  { name: "title", label: "Task", kind: "text", writes: true },
  {
    name: "state",
    label: "Status",
    kind: "choice",
    writes: true,
    options: [
      { id: "open", name: "Not started" },
      { id: "doing", name: "In progress" },
      { id: "waiting", name: "Waiting" },
      { id: "done", name: "Done" },
    ],
  },
  { name: "owner", label: "Owner", kind: "person", writes: false },
  { name: "due", label: "Due", kind: "date", writes: false },
];
const task = (key: string, title: string, owner: string, rev = 1): KinSpaceRow => ({
  key,
  rev,
  values: { title, state: "open", owner, due: null },
  can: { edit: true, remove: false },
});
const TASKS: KinSpaceListBlock = {
  type: "list",
  id: "tasks",
  title: "Tasks",
  layout: "rows",
  source: { list: "work" },
  columns: ["title", "state", "owner"],
};

/** Tasks in a space, under the screen's focus, with every host call kept. */
function FocusedTasks(props: {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly more: number;
  readonly summaries?: KinSpaceView["summaries"];
  readonly host: {
    readonly rows: Array<KinSpaceRowsInput>;
    readonly changes: Array<unknown>;
    readonly answer: ReadonlyArray<KinSpaceRow>;
  };
}) {
  const m = useMessages();
  const focus = useKinSpaceFocus();
  const view: KinSpaceView = {
    space: "work",
    body: { name: "Work", version: 1, pages: [{ id: "home", blocks: [TASKS] }] },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "person:me",
    people: [
      { id: "person:me", name: "Rhea Kapoor" },
      { id: "person:zoya", name: "Zoya Sheikh" },
    ],
    seq: 1,
    ...(props.summaries === undefined ? {} : { summaries: props.summaries }),
    lists: [
      {
        list: "work",
        fields: TASK_FIELDS,
        rows: props.rows,
        more: props.more,
        total: props.rows.length + props.more,
        nextCursor: props.more > 0 ? `o:${props.rows.length}` : null,
      },
    ],
  };
  const send = {
    rows: async (input: KinSpaceRowsInput) => {
      props.host.rows.push(input);
      return {
        ok: true as const,
        value: {
          rows: props.host.answer,
          total: props.host.answer.length,
          nextCursor: null,
          seq: 1,
          asOf: "2026-12-14T00:00:00.000Z",
        },
      };
    },
    change: async (change: unknown) => {
      props.host.changes.push(change);
      return { ok: true as const, value: { key: "T-1", rev: 2 } };
    },
  } as unknown as Kit["send"];
  const kit: Kit = {
    target: TEST_TARGET,
    view,
    m,
    now: Date.parse("2026-12-14T09:00:00.000Z"),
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
    owner: null,
    narrowTo: () => undefined,
  };
  return (
    <SpaceFocusContext.Provider value={focus}>
      <ListBlock block={TASKS} kit={kit} />
    </SpaceFocusContext.Provider>
  );
}

describe("ListBlock tasks", () => {
  it("ticks a task done through the host's edit, at the row's rev, under whose move it is", async () => {
    const host = { rows: [], changes: [] as Array<unknown>, answer: [] };
    await using screen = await render(
      <FocusedTasks
        rows={[
          task("T-1", "Write the brief", "person:me", 4),
          task("T-2", "Book the venue", "person:zoya"),
        ]}
        more={0}
        host={host}
      />,
    );
    await expect.element(screen.getByText("Waiting on you")).toBeVisible();
    await expect.element(screen.getByText("Rest of the team")).toBeVisible();
    await screen.getByRole("button", { name: "Mark done: Write the brief" }).click();
    await expect
      .poll(() => host.changes)
      .toEqual([{ _tag: "edit", list: "work", key: "T-1", rev: 4, values: { state: "done" } }]);
  });

  it("opens a task from a list that names no record page on the task's own page, over the Space", async () => {
    const host = { rows: [], changes: [] as Array<unknown>, answer: [] };
    await using screen = await render(
      <FocusedTasks rows={[task("W-7", "Pilot launch", "person:me")]} more={0} host={host} />,
    );
    await screen.getByRole("button", { name: /^Pilot launch/ }).click();
    await expect
      .poll(() => {
        const at = screen.router!.state.location;
        return { path: at.pathname, search: at.search, pushed: at.state.kinRecordPushed };
      })
      .toEqual({ path: "/kin/env/org/tasks", search: { task: "W-7" }, pushed: true });
  });

  it("reads a list narrowed to Mine again from the host, never filtering the rows it holds", async () => {
    const page = Array.from({ length: 50 }, (_, i) =>
      task(`T-${i + 1}`, `Invented task ${i + 1}`, i % 2 === 0 ? "person:me" : "person:zoya"),
    );
    const mine = task("T-99", "Only mine, from the host", "person:me");
    const host = { rows: [] as Array<KinSpaceRowsInput>, changes: [], answer: [mine] };
    await using screen = await render(<FocusedTasks rows={page} more={60} host={host} />);
    await expect.element(screen.getByText("Invented task 2", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Mine", exact: true }).click();
    // Read from the top under the new focus, not a next page of the rows held before it.
    await expect.poll(() => host.rows.some((one) => one.cursor === undefined)).toBe(true);
    await expect.element(screen.getByText("Only mine, from the host")).toBeVisible();
    await expect
      .element(screen.getByText("Invented task 1", { exact: true }))
      .not.toBeInTheDocument();
  });

  it("shows Nothing here with zero prior view rows when a narrowed paged list returns zero rows", async () => {
    const page = Array.from({ length: 50 }, (_, i) =>
      task(`T-${i + 1}`, `Invented task ${i + 1}`, "person:zoya"),
    );
    const host = { rows: [] as Array<KinSpaceRowsInput>, changes: [], answer: [] };
    await using screen = await render(
      <FocusedTasks rows={page} more={60} summaries={[{ id: "tasks", count: 110 }]} host={host} />,
    );
    await expect.element(screen.getByText("Invented task 1", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "Mine", exact: true }).click();
    await expect.poll(() => host.rows.some((one) => one.cursor === undefined)).toBe(true);
    await expect.element(screen.getByText("Nothing here")).toBeVisible();
    await expect
      .element(screen.getByText("Invented task 1", { exact: true }))
      .not.toBeInTheDocument();
    expect(screen.container.querySelector('[data-kin-block="tasks"] h2 + span')?.textContent).toBe(
      "0",
    );
  });
});

const RELEASE_FIELDS: ReadonlyArray<KinSpaceField> = [
  { name: "title", label: "Release", kind: "text", writes: true },
  {
    name: "state",
    label: "Stage",
    kind: "choice",
    writes: true,
    options: [
      { id: "open", name: "Planned" },
      { id: "doing", name: "Building" },
      { id: "waiting", name: "Sign-off" },
      { id: "done", name: "Shipped" },
      { id: "dropped", name: "Pulled" },
    ],
  },
  { name: "owner", label: "Owner", kind: "person", writes: false },
  { name: "due", label: "Ship date", kind: "date", writes: false },
  { name: "bugs", label: "Open bugs", kind: "number", writes: true },
];
const release = (key: string, title: string, state: string, due: string | null): KinSpaceRow => ({
  key,
  rev: 1,
  values: { title, state, owner: "person:dev", due, bugs: 1 },
  can: { edit: true, remove: false },
});
const RELEASES: KinSpaceListBlock = {
  type: "list",
  id: "releases",
  title: "Releases",
  layout: "rows",
  groupBy: "state",
  views: ["rows", "board", "calendar"],
  source: { list: "list:releases", sort: { field: "due", dir: "asc" } },
  columns: ["title", "state", "owner", "due", "bugs"],
};

/** A team's Releases list, its company in Kolkata, with every write to the host or layout kept. */
function ReleasesSpace(props: {
  readonly writes: Array<unknown>;
  readonly block?: KinSpaceListBlock;
}) {
  const m = useMessages();
  const focus = useKinSpaceFocus();
  const block = props.block ?? RELEASES;
  const rows = [
    release("R-6", "Booking app 0.9 internal build", "done", "2026-12-05"),
    release("R-3", "Recall dashboard v2", "doing", "2026-12-12"),
    release("R-9", "Hotfix for the morning", "open", "2026-12-14"),
    // 20:00 UTC is already the 15th in Kolkata.
    release("R-8", "Late-night patch", "open", "2026-12-14T20:00:00.000Z"),
    release("R-1", "Booking app 1.0 beta", "waiting", "2026-12-15"),
    release("R-2", "SMS appointment reminders", "doing", "2026-12-18"),
    release("R-7", "Front-desk appointment export", "open", null),
  ];
  const view: KinSpaceView = {
    space: "releases",
    body: { name: "Releases", version: 1, pages: [{ id: "home", blocks: [block] }] },
    from: "starter",
    rev: 3,
    history: [],
    can: { add: [] },
    me: "rhea",
    zone: "Asia/Kolkata",
    people: [{ id: "person:dev", name: "Dev Mehta" }],
    seq: 1,
    lists: [{ list: "list:releases", fields: RELEASE_FIELDS, rows, more: 0, total: rows.length }],
  };
  const write =
    (what: string) =>
    async (...args: Array<unknown>) => {
      props.writes.push([what, ...args]);
      return { ok: false as const, problem: "not in this test" };
    };
  const send = {
    rows: write("rows"),
    change: write("change"),
    shape: write("shape"),
  } as unknown as Kit["send"];
  const kit: Kit = {
    target: TEST_TARGET,
    view,
    m,
    now: Date.parse("2026-12-14T09:00:00.000Z"),
    param: undefined,
    settling: false,
    text: (field, value) =>
      kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
    reshape: (op) => props.writes.push(["reshape", op]),
    edit: async (...args) => {
      props.writes.push(["edit", ...args]);
      return true;
    },
    send,
    openKey: null,
    open: () => undefined,
    owner: null,
    narrowTo: () => undefined,
  };
  return (
    <SpaceFocusContext.Provider value={focus}>
      <ListBlock block={block} kit={kit} />
    </SpaceFocusContext.Provider>
  );
}

const bands = (section: Element) =>
  [...section.querySelectorAll("h3")].map((band) => band.textContent ?? "");
const bandHolding = (section: Element, title: string) =>
  [...section.querySelectorAll("h3")].find((band) =>
    band.parentElement?.textContent?.includes(title),
  )?.textContent;

describe("ListBlock views", () => {
  it("lets a reader look at a team list as rows, a calendar and a board, writing nothing", async () => {
    const writes: Array<unknown> = [];
    await using screen = await render(<ReleasesSpace writes={writes} />);
    const section = screen.container.querySelector('[data-kin-block="releases"]')!;
    await expect.element(screen.getByText("Recall dashboard v2")).toBeVisible();
    expect(section.getAttribute("data-kin-layout")).toBe("rows");

    await screen.getByRole("button", { name: "View: Releases, List", exact: true }).click();
    await screen.getByRole("menuitemradio", { name: "Calendar", exact: true }).click();
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("calendar");
    // Late first (the open one whose day has passed), then days in order, then no date.
    const agenda = bands(section);
    expect(agenda[0]).toMatch(/^Late/);
    expect(agenda.at(-1)).toMatch(/^No date/);
    expect(agenda.findIndex((one) => one.startsWith("Today"))).toBeLessThan(
      agenda.findIndex((one) => one.startsWith("Tomorrow")),
    );
    expect(bandHolding(section, "Recall dashboard v2")).toMatch(/^Late/);
    // Shipped in the past stays on its day, between Late and Today.
    const shipped = agenda.indexOf(bandHolding(section, "Booking app 0.9 internal build")!);
    expect(shipped).toBeGreaterThan(0);
    expect(shipped).toBeLessThan(agenda.findIndex((one) => one.startsWith("Today")));
    expect(bandHolding(section, "Hotfix for the morning")).toMatch(/^Today/);
    // Days are the company's: 20:00 UTC on the 14th is the 15th in Kolkata.
    expect(bandHolding(section, "Late-night patch")).toMatch(/^Tomorrow/);
    expect(bandHolding(section, "Booking app 1.0 beta")).toMatch(/^Tomorrow/);
    expect(bandHolding(section, "Front-desk appointment export")).toMatch(/^No date/);

    await screen.getByRole("button", { name: "View: Releases, Calendar", exact: true }).click();
    await screen.getByRole("menuitemradio", { name: "Board", exact: true }).click();
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("board");
    for (const lane of ["Planned", "Building", "Sign-off", "Shipped"])
      await expect.element(screen.getByText(lane, { exact: true }).first()).toBeVisible();

    await screen.getByRole("button", { name: "View: Releases, Board", exact: true }).click();
    await screen.getByRole("menuitemradio", { name: "List", exact: true }).click();
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("rows");
    expect(writes).toEqual([]);
  });

  it("still saves a layout through Show as, and the view follows it", async () => {
    const writes: Array<unknown> = [];
    await using screen = await render(<ReleasesSpace writes={writes} />);
    await screen.getByRole("button", { name: "Show as: Releases, List" }).click();
    await screen.getByRole("menuitemradio", { name: "Calendar" }).click();
    await expect
      .poll(() => writes)
      .toEqual([
        [
          "reshape",
          {
            op: "set",
            part: "releases",
            props: { type: "list", layout: "calendar", dateField: "due", groupBy: "state" },
          },
        ],
      ]);
  });

  it("resyncs to a live saved layout change and does not resurrect an older pick on revert", async () => {
    const writes: Array<unknown> = [];
    const calendarSaved: KinSpaceListBlock = {
      ...RELEASES,
      layout: "calendar",
      dateField: "due",
    };
    await using screen = await render(<ReleasesSpace writes={writes} block={RELEASES} />);
    const section = screen.container.querySelector('[data-kin-block="releases"]')!;
    await screen.getByRole("button", { name: "View: Releases, List", exact: true }).click();
    await screen.getByRole("menuitemradio", { name: "Board", exact: true }).click();
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("board");

    await screen.rerender(<ReleasesSpace writes={writes} block={calendarSaved} />);
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("calendar");

    await screen.rerender(<ReleasesSpace writes={writes} block={RELEASES} />);
    await expect.poll(() => section.getAttribute("data-kin-layout")).toBe("rows");
  });
});

const WORK_SUMMARY_FIGURE: KinSpaceFigure = {
  type: "figure",
  id: "priority",
  title: "Waiting on you",
  agg: { op: "count" },
  source: { list: "work", where: [{ field: "owner", op: "is", value: "me" }] },
};

const datedTask = (
  key: string,
  title: string,
  owner: string,
  state: "open" | "doing" | "waiting" | "done",
  due: string | null,
): KinSpaceRow => ({
  key,
  rev: 1,
  values: { title, state, owner, due },
  can: { edit: true, remove: false },
});

function CompactWorkSpace(props: {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly block?: KinSpaceListBlock;
  readonly fields?: ReadonlyArray<KinSpaceField>;
  readonly figures?: ReadonlyArray<KinSpaceFigure>;
  readonly compact?: boolean;
  readonly more?: number;
  readonly nextPage?: ReadonlyArray<KinSpaceRow>;
}) {
  const m = useMessages();
  const focus = useKinSpaceFocus();
  const block = props.block ?? { ...TASKS, columns: ["title", "state", "owner", "due"] };
  const fields = props.fields ?? TASK_FIELDS;
  const figures = props.figures ?? [];
  const more = props.more ?? 0;
  const total = props.rows.length + more;
  const view: KinSpaceView = {
    space: "work",
    body: {
      name: "Work",
      version: 1,
      pages: [{ id: "home", blocks: [...figures, block] }],
    },
    from: "starter",
    rev: 0,
    seq: 1,
    history: [],
    can: { add: [] },
    me: "person:me",
    people: [
      { id: "person:me", name: "Rhea Kapoor" },
      { id: "person:zoya", name: "Zoya Sheikh" },
    ],
    lists: [
      {
        list: block.source.list,
        fields,
        rows: props.rows,
        more,
        total,
        nextCursor: more > 0 ? `o:${props.rows.length}` : null,
      },
    ],
    summaries: [{ id: block.id, count: total }],
  };
  const send = {
    rows: async (input: KinSpaceRowsInput) => ({
      ok: true as const,
      value: {
        rows: input.cursor === undefined ? props.rows : (props.nextPage ?? []),
        total,
        nextCursor: null,
        seq: 1,
        asOf: "2026-12-14T00:00:00.000Z",
      },
    }),
    change: async () => ({ ok: true as const, value: { key: "T-1", rev: 2 } }),
  } as unknown as Kit["send"];
  const kit: Kit = {
    target: TEST_TARGET,
    view,
    m,
    now: Date.parse("2026-12-14T09:00:00.000Z"),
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
    owner: null,
    narrowTo: () => undefined,
    ...(props.compact === false
      ? {}
      : {
          listTools: {
            host: null,
            searchHost: null,
            query: "",
            single: true,
            work: undefined,
            native: () => undefined,
          },
        }),
  };
  return (
    <SpaceFocusContext.Provider value={focus}>
      <ListBlock block={block} kit={kit} />
    </SpaceFocusContext.Provider>
  );
}

const rowKeys = (section: Element) =>
  [...section.querySelectorAll("[data-kin-row]")].map((row) => row.getAttribute("data-kin-row"));

describe("ListBlock compact summary-led parity", () => {
  it("drops competing count bands and puts overdue ahead of undated on summary-led compact web", async () => {
    const rows = [
      datedTask("T-undated", "Undated backlog", "person:me", "open", null),
      datedTask("T-later", "Far future task", "person:me", "open", "2027-01-10"),
      datedTask("T-zoya-open", "Zoya backlog", "person:zoya", "open", null),
      datedTask("T-zoya-late", "Zoya overdue", "person:zoya", "open", "2026-12-13"),
      datedTask("T-soon", "Due soon", "person:me", "open", "2026-12-16"),
      datedTask("T-late", "Overdue brief", "person:me", "open", "2026-12-12"),
    ];
    await using screen = await render(
      <CompactWorkSpace rows={rows} figures={[WORK_SUMMARY_FIGURE]} />,
    );
    const section = screen.container.querySelector('[data-kin-block="tasks"]')!;
    await expect.element(screen.getByText("Overdue brief")).toBeVisible();
    expect(bands(section)).toEqual([]);
    expect(section.querySelectorAll("ul").length).toBe(1);
    expect(rowKeys(section)).toEqual([
      "T-late",
      "T-soon",
      "T-zoya-late",
      "T-later",
      "T-undated",
      "T-zoya-open",
    ]);
    await expect.element(screen.getByText("2 days late")).toBeVisible();
  });

  it("keeps compact move bands when no summary figure leads and preserves desktop-wide bands when wide", async () => {
    const rows = [
      datedTask("T-undated", "Undated backlog", "person:me", "open", null),
      datedTask("T-zoya-doing", "Zoya active", "person:zoya", "doing", null),
      datedTask("T-late", "Overdue brief", "person:me", "open", "2026-12-12"),
    ];
    await using compact = await render(<CompactWorkSpace rows={rows} figures={[]} />);
    const compactSection = compact.container.querySelector('[data-kin-block="tasks"]')!;
    await expect.element(compact.getByText("Overdue brief")).toBeVisible();
    expect(bands(compactSection)).toEqual(["Waiting on you1", "Waiting on others1", "Coming up1"]);
    expect(rowKeys(compactSection)).toEqual(["T-late", "T-zoya-doing", "T-undated"]);

    await using wide = await render(
      <CompactWorkSpace rows={rows} figures={[WORK_SUMMARY_FIGURE]} compact={false} />,
    );
    const wideSection = wide.container.querySelector('[data-kin-block="tasks"]')!;
    await expect.element(wide.getByText("Overdue brief")).toBeVisible();
    expect(bands(wideSection)).toEqual(["Waiting on you2", "Rest of the team1"]);
    expect(rowKeys(wideSection)).toEqual(["T-late", "T-undated", "T-zoya-doing"]);
  });

  it("preserves explicit sort, explicit grouping with custom state labels, and paging on compact web", async () => {
    const sortedBlock: KinSpaceListBlock = {
      ...TASKS,
      columns: ["title", "state", "owner", "due"],
      source: { list: "work", sort: { field: "title", dir: "asc" } },
    };
    await using sorted = await render(
      <CompactWorkSpace
        block={sortedBlock}
        figures={[WORK_SUMMARY_FIGURE]}
        rows={[
          datedTask("T-z", "Zebra overdue", "person:me", "open", "2026-12-11"),
          datedTask("T-a", "Alpha due soon", "person:me", "open", "2026-12-16"),
        ]}
      />,
    );
    const sortedSection = sorted.container.querySelector('[data-kin-block="tasks"]')!;
    await expect.element(sorted.getByText("Alpha due soon")).toBeVisible();
    expect(bands(sortedSection)).toEqual([]);
    expect(rowKeys(sortedSection)).toEqual(["T-a", "T-z"]);

    const groupedBlock: KinSpaceListBlock = {
      ...RELEASES,
      source: { list: "list:releases" },
    };
    const releaseFigure: KinSpaceFigure = {
      type: "figure",
      id: "release-count",
      title: "Releases",
      agg: { op: "count" },
      source: { list: "list:releases" },
    };
    await using grouped = await render(
      <CompactWorkSpace
        block={groupedBlock}
        fields={RELEASE_FIELDS}
        figures={[releaseFigure]}
        rows={[
          release("R-1", "Beta build", "doing", "2026-12-12"),
          release("R-2", "Alpha plan", "open", null),
        ]}
      />,
    );
    const groupedSection = grouped.container.querySelector('[data-kin-block="releases"]')!;
    await expect.element(grouped.getByText("Beta build")).toBeVisible();
    expect(bands(groupedSection)).toEqual(["Planned1", "Building1"]);

    const page1 = [
      ...Array.from({ length: 49 }, (_, i) =>
        datedTask(`T-p1-${i + 1}`, `Page 1 undated ${i + 1}`, "person:me", "open", null),
      ),
      datedTask("T-p1-late", "Page 1 overdue", "person:me", "open", "2026-12-12"),
    ];
    await using paged = await render(
      <CompactWorkSpace
        figures={[WORK_SUMMARY_FIGURE]}
        rows={page1}
        more={1}
        nextPage={[datedTask("T-p2-late", "Page 2 overdue", "person:me", "open", "2026-12-11")]}
      />,
    );
    const pagedSection = paged.container.querySelector('[data-kin-block="tasks"]')!;
    await expect.element(paged.getByText("Page 1 overdue")).toBeVisible();
    expect(bands(pagedSection)).toEqual([]);
    expect(rowKeys(pagedSection).slice(0, 2)).toEqual(["T-p1-late", "T-p1-1"]);
    const more = [...pagedSection.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Show more",
    )!;
    more.click();
    await expect.element(paged.getByText("Page 2 overdue")).toBeVisible();
    expect(bands(pagedSection)).toEqual([]);
    expect(rowKeys(pagedSection).slice(0, 3)).toEqual(["T-p2-late", "T-p1-late", "T-p1-1"]);
  });
});
