import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AuthSessionState,
  type AvalonDealPage as AvalonDealPageValue,
  type AvalonDealRow,
  type AvalonShell,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceRow,
  type AvalonSpaceView,
  STORED_ID,
} from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// Invented company, people, prospects and deals only.
const held = vi.hoisted(() => ({
  view: null as unknown,
  deal: null as unknown,
  move: null as unknown as (...args: Array<unknown>) => unknown,
  create: null as unknown as (...args: Array<unknown>) => unknown,
  closed: { won: [] as Array<unknown>, lost: [] as Array<unknown> },
  asked: [] as Array<unknown>,
}));

vi.mock(import("../useAvalonSpace"), () => ({
  useAvalonSpaces: (() => []) as never,
  useAvalonProspectsShown: () => true,
  useAvalonSpace: (() => ({ _tag: "ready", value: held.view, stale: false })) as never,
  useAvalonSpaceSend: (() => ({
    change: async () => ({ ok: true, value: { key: "CL-1", rev: 2 } }),
    shape: async () => ({ ok: true, value: { ok: true, rev: 1, receipt: "" } }),
    rows: async (input: { readonly part: string; readonly groupValue?: string | null }) => {
      const view = held.view as AvalonSpaceView;
      const list = view.lists.find((one) =>
        input.part === "prospects" ? one.list === "clients" : one.list === "deals",
      )!;
      const rows =
        input.groupValue === undefined
          ? list.rows
          : list.rows.filter((row) => row.values.stage === input.groupValue);
      return {
        ok: true,
        value: { rows, total: rows.length, nextCursor: null, seq: 1, asOf: "2026-12-09" },
      };
    },
  })) as never,
}));

vi.mock(import("../useAvalonDeals"), () => {
  const ready = (value: unknown) => ({
    state: { _tag: "ready", value, stale: false },
    refresh: () => {},
  });
  return {
    // Deals' own list, a page of the won or the lost at a time, as the closed part reads it.
    useAvalonDeals: ((
      _: unknown,
      input: { state: "won" | "lost"; offset?: number; limit: number },
    ) => {
      held.asked.push(input);
      const all = held.closed[input.state];
      const from = input.offset ?? 0;
      const deals = all.slice(from, from + input.limit);
      return ready({ stages: STAGES, deals, more: all.length - from - deals.length });
    }) as never,
    useAvalonDealPage: (() => ready(held.deal)) as never,
    useAvalonDealStages: (() => ready({ stages: STAGES, quietDays: 14, canSet: true })) as never,
    useAvalonDealSend: (() => ({
      move: async (deal: unknown, to: unknown) => {
        held.move(deal, to);
        return { ok: true, value: { deal } };
      },
      update: async () => ({ ok: true, value: { deal: null } }),
      create: async (input: unknown) => {
        held.create(input);
        return { ok: true, value: { deal: { key: "DL-9" } } };
      },
      step: async () => ({ ok: true, value: { deal: null } }),
    })) as never,
  };
});

vi.mock(import("../useAvalonMoney"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonRates: () => null,
  useAvalonHomeCurrency: () => "EUR",
  useAvalonAskAgent: () => null,
  useAvalonLists: (() => ({ state: { _tag: "loading" } })) as never,
}));

vi.mock(import("../useAvalonShell"), async () => {
  const { avalonSectionNamed, avalonSectionNamedWords, avalonSectionOn } =
    await import("@t3tools/client-runtime/avalon/avalonShell");
  const shell: AvalonShell = {
    rev: 0,
    sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
  };
  return {
    useAvalonShell: (() => shell) as never,
    useAvalonSectionOn: ((_: unknown, id: "deals") => avalonSectionOn(shell, id)) as never,
    useAvalonSectionNamed: (() => (text: string) => avalonSectionNamed(shell, text)) as never,
    useAvalonSectionWords: ((_: unknown, words: object) =>
      avalonSectionNamedWords(shell, words)) as never,
  };
});

vi.mock(import("../useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWork: (() => ({
    _tag: "ready",
    live: { seq: 1, summary: { parties: {} } },
    stale: false,
  })) as never,
  useAvalonWorkDirectory: (() => DIRECTORY) as never,
  useAvalonWorkChoices: (() => ({
    clients: [{ key: "CL-1", title: "Invented Fernhill Bakery" }],
    projects: [],
    doneProjects: [],
    projectClients: new Map(),
  })) as never,
}));

vi.mock(import("../useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
  useAvalonSeesClients: () => true,
}));

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { RegistryContext } from "@effect/atom-react";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { environmentSession } from "../../state/session";
import { AvalonSpacePage } from "../AvalonSpacePage";
// The header's commands are a lazy part. Loaded here, its first fetch from the dev server never
// lands inside a one-second wait.
import "./SpaceCommand";

const zoya = AvalonPersonId.make("person-zoya");
const DIRECTORY = {
  names: { people: new Map([[zoya, "Zoya"]]), agents: new Map(), me: zoya, zone: null },
} as never;
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const STAGES = [
  { id: "new", name: "New" },
  { id: "talking", name: "In talks" },
  { id: "proposal", name: "Proposal" },
];

/** The starter Prospects, as the host sends it. */
const STARTER: AvalonSpaceBody = {
  name: "Prospects",
  version: 1,
  pages: [
    {
      id: "home",
      blocks: [
        {
          type: "actions",
          id: "add",
          items: [
            {
              id: "new-prospect",
              label: "New prospect",
              op: "record.add",
              list: "clients",
              ask: ["title", "source"],
              set: { kind: "prospect" },
            },
            { id: "new-deal", label: "New deal", op: "record.add", list: "deals", ask: ["title"] },
          ],
        },
        {
          type: "container",
          id: "figures",
          direction: "row",
          blocks: [
            {
              type: "figure",
              id: "open-value",
              title: "Open pipeline",
              source: { list: "deals" },
              agg: { op: "sum", field: "value" },
              groupBy: "stage",
            },
            {
              type: "figure",
              id: "prospect-count",
              title: "Prospects",
              source: { list: "clients", where: [{ field: "kind", op: "is", value: "prospect" }] },
              agg: { op: "count" },
            },
          ],
        },
        {
          type: "list",
          id: "pipeline",
          title: "Pipeline",
          source: { list: "deals", sort: { field: "expected" } },
          layout: "board",
          views: ["board", "rows", "table"],
          groupBy: "stage",
          columns: ["title", "party", "owner"],
          total: "value",
          opens: "deal",
        },
        { type: "slot", id: "closed-deals", title: "Won and lost", slot: "closedDeals" },
        {
          type: "list",
          id: "prospects",
          title: "Prospects",
          source: {
            list: "clients",
            where: [{ field: "kind", op: "is", value: "prospect" }],
            sort: { field: "updated", dir: "desc" },
          },
          layout: "rows",
          views: ["rows", "table"],
          columns: ["title", "source", "owner"],
          opens: "prospect",
        },
      ],
    },
    { id: "deal", param: "key", blocks: [{ type: "slot", id: "deal-record", slot: "deal" }] },
  ],
};

const CLIENT_FIELDS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Name", kind: "text", writes: true },
  {
    name: "kind",
    label: "Kind",
    kind: "choice",
    writes: false,
    options: [{ id: "prospect", name: "Prospect" }],
  },
  { name: "source", label: "Came from", kind: "text", writes: true },
  { name: "owner", label: "Looks after", kind: "person", writes: true },
  { name: "updated", label: "Last changed", kind: "date", writes: false },
];
const DEAL_FIELDS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "party", label: "With", kind: "link", to: "clients", writes: false },
  { name: "stage", label: "Stage", kind: "choice", options: STAGES, writes: true },
  { name: "value", label: "Value", kind: "money", writes: false },
  { name: "owner", label: "Looks after", kind: "person", writes: false },
  { name: "expected", label: "Expected", kind: "date", writes: false },
];
const PROSPECTS = [
  ["Invented Fernhill Bakery", "Harbour trade fair"],
  ["Invented Kestrel Yoga", "Website"],
  ["Invented Tidewater Clinic", "Referral"],
  ["Invented Larchmont Florist", "Harbour trade fair"],
] as const;
const prospectRows: ReadonlyArray<AvalonSpaceRow> = PROSPECTS.map(([title, source], index) => ({
  key: AvalonRecordKey.make(`CL-${index + 1}`),
  rev: 1,
  values: {
    title,
    kind: "prospect",
    source,
    owner: `person:${zoya}`,
    updated: `2026-12-0${9 - index}T09:00:00.000Z`,
  },
  can: { edit: true, remove: true },
}));
const DEALS = [
  ["Invented bakery ordering app", 0, "new", 420_000],
  ["Invented studio booking site", 1, "talking", 180_000],
  ["Invented clinic scheduling pilot", 2, "proposal", 650_000],
  ["Invented florist loyalty cards", 3, "new", 90_000],
] as const;
const dealRows: ReadonlyArray<AvalonSpaceRow> = DEALS.map(
  ([title, party, stage, minor], index) => ({
    key: AvalonRecordKey.make(`DL-${index + 1}`),
    rev: 3,
    values: {
      title,
      party: { key: AvalonRecordKey.make(`CL-${party + 1}`), title: PROSPECTS[party][0] },
      stage,
      value: { minor, currency: "EUR" },
      owner: `person:${zoya}`,
      expected: `2027-01-${10 + index}T00:00:00.000Z`,
    },
    can: { edit: true, remove: false },
  }),
);
const sumOf = (stage?: string) => [
  {
    amount: DEALS.filter((one) => stage === undefined || one[2] === stage).reduce(
      (total, one) => total + one[3],
      0,
    ),
    currency: "EUR",
  },
];
const groups = STAGES.map((stage) => ({
  value: stage.id,
  count: DEALS.filter((one) => one[2] === stage.id).length,
  sums: sumOf(stage.id),
}));

const VIEW = {
  space: "prospects",
  body: STARTER,
  from: "starter",
  rev: 0,
  history: [],
  can: { add: ["clients", "deals"] },
  me: `person:${zoya}`,
  people: [{ id: `person:${zoya}`, name: "Zoya" }],
  lists: [
    {
      list: "clients",
      fields: CLIENT_FIELDS,
      rows: prospectRows,
      more: 0,
      total: 4,
      nextCursor: null,
    },
    { list: "deals", fields: DEAL_FIELDS, rows: dealRows, more: 0, total: 4, nextCursor: null },
  ],
  summaries: [
    { id: "open-value", count: 4, sums: sumOf(), currency: "EUR", groups },
    { id: "prospect-count", count: 4, sums: [{ amount: 4, currency: null }], currency: null },
    { id: "pipeline", count: 4, sums: sumOf(), currency: "EUR", groups },
    { id: "prospects", count: 4 },
  ],
} as unknown as AvalonSpaceView;

const dealOf = (n: number): AvalonDealRow => {
  const [title, party, stage, minor] = DEALS[n - 1]!;
  return {
    recordId: AvalonRecordId.make(`rec-d${n}`),
    key: AvalonRecordKey.make(`DL-${n}`),
    title,
    state: "open",
    stage,
    value: { minor, currency: "EUR" },
    expectedAt: `2027-01-${10 + n - 1}T00:00:00.000Z`,
    expectedAllDay: true,
    party: {
      recordId: AvalonRecordId.make(`rec-c${party + 1}`),
      key: AvalonRecordKey.make(`CL-${party + 1}`),
      title: PROSPECTS[party][0],
    },
    owner: { _tag: "person", personId: zoya },
    sensitive: false,
    next: null,
    can: { edit: true, move: true, give: true, mark: false },
    rev: 3,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    closedAt: null,
  } as AvalonDealRow;
};
const pageOf = (row: AvalonDealRow): AvalonDealPageValue => ({
  deal: row,
  stages: STAGES,
  notes: "Invented: wants a pilot in two shops before the spring menu.",
  changes: [],
  steps: [],
  seq: 1,
});

function Space(props: { readonly openKey?: string; readonly opensIn?: "main" | "side" }) {
  const [registry] = useState(() =>
    AtomRegistry.make({
      initialValues: [
        Atom.initialValue(
          environmentSession.sessionStateAtom(target.environmentId),
          AsyncResult.success<AuthSessionState>({
            authenticated: true,
            scopes: [`${STORED_ID.prefix}chat`],
            auth: {
              policy: "loopback-browser",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test-session",
            },
          }),
        ),
      ],
    }),
  );
  const [open, setOpen] = useState<{ page: string; key: AvalonRecordKey } | null>(
    props.openKey === undefined ? null : { page: "deal", key: AvalonRecordKey.make(props.openKey) },
  );
  return (
    <RegistryContext.Provider value={registry}>
      <ToastProvider>
        <div className="flex h-screen flex-col">
          <AvalonSpacePage
            opensIn={props.opensIn ?? "side"}
            {...target}
            space="prospects"
            openPage={open?.page ?? null}
            openKey={open?.key ?? null}
            onOpen={setOpen}
            owner={null}
            onOwner={() => {}}
          />
        </div>
      </ToastProvider>
    </RegistryContext.Provider>
  );
}

/** `count` invented closed deals, the newest first, as Deals lists them. */
const closedDeals = (state: "won" | "lost", count: number): Array<AvalonDealRow> =>
  Array.from({ length: count }, (_, index) => ({
    ...dealOf((index % 4) + 1),
    recordId: AvalonRecordId.make(`rec-${state}-${index}`),
    key: AvalonRecordKey.make(`DL-${state === "won" ? 100 + index : 300 + index}`),
    title: `Invented ${state} deal ${index + 1}`,
    state,
    closedAt: "2026-12-08T10:00:00.000Z",
  }));

function setup(openDeal = 3, closed: { won?: number; lost?: number } = {}) {
  held.view = VIEW;
  held.deal = pageOf(dealOf(openDeal));
  held.move = vi.fn();
  held.create = vi.fn();
  held.closed = {
    won: closedDeals("won", closed.won ?? 0),
    lost: closedDeals("lost", closed.lost ?? 0),
  };
  held.asked = [];
  return { move: held.move, create: held.create };
}

// Set VITE_AVALON_PROSPECTS_PICTURES=1 to save the states as pictures next to this file.
async function snap(name: string, widths: ReadonlyArray<number> = [1100, 390]) {
  if (!import.meta.env.VITE_AVALON_PROSPECTS_PICTURES) return;
  // The app shell paints the page; a bare test page has to be painted to match.
  document.body.style.background = "var(--background)";
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    for (const width of widths) {
      await page.viewport(width, 900);
      // A toast slides in and a tooltip fades in: the picture is of where they come to rest.
      await Promise.all(
        document
          .getAnimations()
          .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity)
          .map((one) => one.finished.catch(() => undefined)),
      );
      await page.screenshot({
        path: `__screenshots__/prospects-stage/${name}-${width}-${theme}.png`,
      });
    }
  }
  document.documentElement.classList.remove("dark");
  document.body.style.background = "";
  await page.viewport(1100, 900);
}

describe("deals in the Prospects space", () => {
  it("shows the pipeline with New prospect first and New deal behind its arrow", async () => {
    await page.viewport(1100, 900);
    setup();
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "New prospect" })).toBeVisible();
    expect(page.getByRole("button", { name: "New deal" }).elements()).toHaveLength(0);
    await expect.element(page.getByText("Invented clinic scheduling pilot")).toBeVisible();
    await snap("1-prospects-list");
    await userEvent.click(page.getByRole("button", { name: "More ways to add" }));
    await expect.element(page.getByRole("menuitem", { name: "New deal" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    // At phone width one plus offers both, so the header keeps the page's name.
    await page.viewport(390, 900);
    await userEvent.click(page.getByRole("button", { name: "Add", exact: true }));
    await expect.element(page.getByRole("menuitem", { name: "New prospect" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "New deal" })).toBeVisible();
    await snap("11-adds-menu", [390]);
  });

  it("adds a deal through Deals' own form", async () => {
    await page.viewport(1100, 900);
    setup(4);
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "More ways to add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New deal" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(page.getByRole("dialog").getByText("New deal").first()).toBeVisible();
    await snap("2-add-deal-form");
  });

  it("opens the whole deal, wins it, and loses it with the reason Deals asks for", async () => {
    await page.viewport(1100, 900);
    const { move } = setup(3);
    await using _screen = await render(<Space openKey="DL-3" />);
    const deal = (held.deal as AvalonDealPageValue).deal;
    await expect
      .element(page.getByRole("heading", { name: "Invented clinic scheduling pilot", level: 2 }))
      .toBeVisible();
    await snap("3-record-page");
    await userEvent.click(page.getByRole("button", { name: "Won", exact: true }));
    expect(move).toHaveBeenLastCalledWith(deal, { _tag: "won" });
    await userEvent.click(page.getByRole("button", { name: "Lost", exact: true }));
    const why = page.getByRole("dialog");
    await expect.element(why.getByRole("button", { name: "Mark lost" })).toBeDisabled();
    await userEvent.type(why.getByRole("textbox"), "Invented: chose an in-house tool");
    await snap("4-lost-reason");
    await userEvent.click(why.getByRole("button", { name: "Mark lost" }));
    expect(move).toHaveBeenLastCalledWith(deal, {
      _tag: "lost",
      reason: "Invented: chose an in-house tool",
    });
  });

  it.each(["side", "main"] as const)(
    "uses the %s preference and returns to the same list",
    async (choice) => {
      await page.viewport(1100, 900);
      setup(3);
      await using _screen = await render(<Space openKey="DL-3" opensIn={choice} />);
      const detail = page.getByRole("complementary").element();
      const container = detail.parentElement!;
      const list = container.firstElementChild!;
      expect(list.getBoundingClientRect().width > 0).toBe(choice === "side");
      if (choice === "main")
        expect(detail.getBoundingClientRect().width).toBe(container.getBoundingClientRect().width);
      await page.viewport(390, 900);
      expect(list.getBoundingClientRect().width).toBe(0);
      await userEvent.click(page.getByRole("button", { name: "Close deal" }));
      await expect
        .element(page.getByRole("heading", { name: "Invented clinic scheduling pilot", level: 2 }))
        .not.toBeInTheDocument();
      expect(list.isConnected).toBe(true);
      expect(list.getBoundingClientRect().width).toBeGreaterThan(0);
    },
  );

  it("closes the deal with its own close button", async () => {
    await page.viewport(1100, 900);
    setup(3);
    await using _screen = await render(<Space openKey="DL-3" />);
    await userEvent.click(page.getByRole("button", { name: "Close deal" }));
    await expect
      .element(page.getByRole("heading", { name: "Invented clinic scheduling pilot", level: 2 }))
      .not.toBeInTheDocument();
  });

  it("offers Undo right after Won, and Undo reopens the deal through Deals", async () => {
    await page.viewport(1100, 900);
    const { move } = setup(3);
    await using _screen = await render(<Space openKey="DL-3" />);
    const deal = (held.deal as AvalonDealPageValue).deal;
    await userEvent.click(page.getByRole("button", { name: "Won", exact: true }));
    await expect
      .element(page.getByText("Marked won: Invented clinic scheduling pilot"))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await snap("7-undo-toast");
    await userEvent.click(page.getByRole("button", { name: "Undo" }));
    expect(move).toHaveBeenLastCalledWith(deal, { _tag: "reopen" });
    await expect.element(page.getByText("Reopened")).toBeVisible();
  });

  it("shows nothing about closed deals while there are none", async () => {
    await page.viewport(1100, 900);
    setup(3);
    await using _screen = await render(<Space />);
    await expect.element(page.getByText("Invented clinic scheduling pilot")).toBeVisible();
    expect(page.getByText("Won and lost").elements()).toHaveLength(0);
  });

  it("lists the won and the lost a page at a time, each opening where it reopens", async () => {
    await page.viewport(1100, 900);
    setup(3, { won: 60, lost: 2 });
    await using _screen = await render(<Space />);
    const closed = page.getByRole("heading", { name: "Won and lost" });
    await expect.element(closed).toBeVisible();
    // Collapsed until asked: the count only, then the won, fifty at a time.
    expect(page.getByText("Invented won deal 1", { exact: true }).elements()).toHaveLength(0);
    await snap("8-closed-collapsed");
    await userEvent.click(page.getByRole("button", { name: /^Won\s*60/ }));
    await expect.element(page.getByText("Invented won deal 1", { exact: true })).toBeVisible();
    expect(page.getByText("Invented won deal 51", { exact: true }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Show more" }));
    await expect.element(page.getByText("Invented won deal 60", { exact: true })).toBeVisible();
    expect(held.asked).toContainEqual(
      expect.objectContaining({ state: "won", offset: 50, limit: 50 }),
    );
    await userEvent.click(page.getByRole("button", { name: /^Lost\s*2/ }));
    await expect.element(page.getByText("Invented lost deal 2", { exact: true })).toBeVisible();
    await snap("9-closed-lost");
    // A closed deal opens on the space's deal page, where Reopen is.
    held.deal = pageOf({ ...dealOf(3), key: AvalonRecordKey.make("DL-301"), state: "lost" });
    await userEvent.click(page.getByRole("button", { name: /^Invented lost deal 2/ }));
    await expect.element(page.getByRole("button", { name: "Reopen" })).toBeVisible();
    await snap("10-closed-deal-page");
  });
});

describe("a Space's adds in its header", () => {
  const items = (STARTER.pages[0]!.blocks[0] as Extract<AvalonSpaceBlock, { type: "actions" }>)
    .items;
  const prospects = STARTER.pages[0]!.blocks.find((block) => block.id === "prospects")!;
  const LIFTED: AvalonSpaceBody = {
    name: "Studio desk",
    version: 1,
    pages: [
      {
        id: "home",
        blocks: [
          {
            type: "container",
            id: "quick",
            title: "Quick adds",
            direction: "row",
            blocks: [{ type: "slot", id: "cmd-deal", slot: "newDeal" }],
          },
          {
            type: "container",
            id: "glance",
            title: "Pipeline at a glance",
            blocks: [
              { type: "actions", id: "inner-add", items },
              {
                type: "figure",
                id: "prospect-count",
                title: "Prospects",
                source: { list: "clients" },
                agg: { op: "count" },
              },
            ],
          },
          prospects,
        ],
      },
      {
        id: "deal",
        param: "key",
        blocks: [
          { type: "slot", id: "deal-record", slot: "deal" },
          {
            type: "actions",
            id: "deal-adds",
            items: [{ ...items[0]!, id: "deal-prospect", label: "Record a prospect" }],
          },
        ],
      },
    ],
  };
  const lifted = () => {
    setup();
    held.view = { ...VIEW, body: LIFTED } as AvalonSpaceView;
  };
  const offered = async () => {
    const adds = page.getByRole("group", { name: "Add" });
    await expect.element(adds).toBeVisible();
    // The commands' own screens load on their own, after the page's actions.
    await expect
      .poll(() => adds.getByRole("button").first().element().textContent)
      .toBe("New deal");
    const first = adds.getByRole("button").first().element().textContent;
    await userEvent.click(page.getByRole("button", { name: "More ways to add" }));
    await expect.element(page.getByRole("menuitem").first()).toBeVisible();
    const rest = page
      .getByRole("menuitem")
      .elements()
      .map((one) => one.textContent);
    await userEvent.keyboard("{Escape}");
    return [first, ...rest];
  };

  it("offers every add once, in page order, and drops a frame that held only adds", async () => {
    await page.viewport(1100, 900);
    lifted();
    await using _screen = await render(<Space />);
    await expect
      .element(page.getByRole("heading", { name: "Studio desk", level: 1 }))
      .toBeVisible();
    // The command and the action open the one deal form; the command comes first in the page.
    expect(await offered()).toEqual(["New deal", "New prospect"]);
    expect(page.getByText("Quick adds").elements()).toHaveLength(0);
    await snap("12-lifted-adds");
    await expect.element(page.getByText("Pipeline at a glance")).toBeVisible();
    // The page's own list can be searched; the layout menu is a quiet ellipsis.
    const search = page.getByRole("button", { name: "Search", exact: true });
    await expect.element(search).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(search);
    await expect.element(search).toHaveAttribute("aria-pressed", "true");
    expect(page.getByRole("button", { name: "Starter layout" }).element().textContent).toBe("");
  });

  it("asks an action's fields beside the header's button, and Cancel leaves nothing added", async () => {
    await page.viewport(1100, 900);
    lifted();
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "More ways to add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New prospect" }));
    const form = page.getByRole("dialog");
    await expect.element(form.getByText("New prospect").first()).toBeVisible();
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    await expect.element(form).not.toBeInTheDocument();
  });

  it("keeps a record page's own adds on that page", async () => {
    await page.viewport(1100, 900);
    lifted();
    await using _screen = await render(<Space openKey="DL-3" />);
    await expect
      .element(page.getByRole("button", { name: "Record a prospect", exact: true }))
      .toBeVisible();
    expect(await offered()).not.toContain("Record a prospect");
  });

  it("keeps phone lists free of toolbar rows and searches two sections from one field", async () => {
    await page.viewport(390, 844);
    lifted();
    const pipeline = STARTER.pages[0]!.blocks.find((one) => one.id === "pipeline")!;
    held.view = {
      ...VIEW,
      body: { ...LIFTED, pages: [{ id: "home", blocks: [prospects, pipeline] }, LIFTED.pages[1]!] },
    } as AvalonSpaceView;
    await using _screen = await render(<Space />);
    const tools = page.getByRole("button", { name: "Filter and view" });
    await expect.element(tools).toBeVisible();
    expect(page.getByRole("button", { name: "Filter", exact: true }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Mine", exact: true }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Search", exact: true }));
    const field = page.getByRole("searchbox");
    await expect.element(field).toBeVisible();
    expect(field.elements()).toHaveLength(1);
    await userEvent.fill(field, "studio");
    await userEvent.keyboard("{Escape}");
    await expect.element(field).toHaveValue("");
    await userEvent.keyboard("{Escape}");
    await expect.element(field).not.toBeInTheDocument();
    await userEvent.click(tools);
    await expect
      .element(page.getByRole("button", { name: "Filter", exact: true }).first())
      .toBeVisible();
  });

  it("collapses to one plus at phone width", async () => {
    await page.viewport(390, 900);
    lifted();
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "Add", exact: true }));
    await expect.element(page.getByRole("menuitem", { name: "New deal" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "New prospect" })).toBeVisible();
  });
});
