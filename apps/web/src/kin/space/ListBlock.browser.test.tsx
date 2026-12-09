import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import type {
  KinSpaceContainer,
  KinSpaceField,
  KinSpaceFigure,
  KinSpaceListBlock,
  KinSpaceRow,
  KinSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { FigureBlock } from "./FigureBlock";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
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
});
