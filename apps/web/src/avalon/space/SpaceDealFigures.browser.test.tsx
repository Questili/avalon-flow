import {
  EnvironmentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDealNumbers,
  type AvalonDealPage as AvalonDealPageValue,
  type AvalonDealRow,
  type AvalonShell,
  type AvalonSpaceBody,
  type AvalonSpaceField,
  type AvalonSpaceRow,
  type AvalonSpaceView,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// Invented company, people, prospects and deals only.
const held = vi.hoisted(() => ({
  view: null as unknown,
  shape: vi.fn(),
  deal: null as unknown,
  figures: "ready" as "ready" | "loading" | "failed",
  numbers: null as unknown,
  concerns: [] as Array<unknown>,
  closed: { won: [] as Array<unknown>, lost: [] as Array<unknown> },
  ownerLevel: true,
  narrows: [] as Array<unknown>,
  narrowed: new Map<string, unknown>(),
  dealsOn: true,
  /** Narrowed reads that fail, by person id, and how. */
  refuse: new Map<string, unknown>(),
  asked: [] as Array<Record<string, unknown>>,
}));

const sameOwner = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

vi.mock(import("../useAvalonSpace"), () => ({
  useAvalonSpaces: (() => []) as never,
  useAvalonProspectsShown: () => true,
  // The host narrows the deals in its query; here the invented rows are narrowed the same way.
  useAvalonSpace: ((_: unknown, __: unknown, ___: unknown, narrow?: { owner?: unknown }) => {
    held.narrows.push(narrow?.owner ?? null);
    const view = held.view as AvalonSpaceView;
    const owner = narrow?.owner;
    if (owner === undefined) return { _tag: "ready", value: view, stale: false };
    const id = `${(owner as AvalonWorkPrincipal)._tag}:${(owner as { personId: string }).personId}`;
    const refused = held.refuse.get((owner as { personId: string }).personId);
    if (refused !== undefined) return refused;
    // Like the live atom, the same answer comes back for the same question.
    const kept = held.narrowed.get(id);
    if (kept !== undefined && (kept as { from: unknown }).from === view)
      return (kept as { state: unknown }).state;
    const lists = view.lists.map((one) =>
      one.list !== "deals" ? one : { ...one, rows: one.rows.filter((r) => r.values.owner === id) },
    );
    const deals = lists.find((one) => one.list === "deals")!.rows;
    const state = {
      _tag: "ready",
      value: {
        ...view,
        lists,
        summaries: (view.summaries ?? []).map((one) =>
          one.id === "pipeline" || one.id === "open-value"
            ? { ...one, count: deals.length, groups: undefined, sums: undefined }
            : one,
        ),
      },
      stale: false,
    };
    held.narrowed.set(id, { from: view, state });
    return state;
  }) as never,
  useAvalonSpaceSend: (() => ({
    change: async () => ({ ok: true, value: { key: "CL-1", rev: 2 } }),
    shape: async (input: unknown) => {
      held.shape(input);
      return { ok: true, value: { ok: true, rev: 1, receipt: "" } };
    },
    rows: async () => ({
      ok: true,
      value: { rows: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-09" },
    }),
  })) as never,
}));

vi.mock(import("../useAvalonDeals"), () => {
  const ready = (value: unknown) => ({
    state: { _tag: "ready", value, stale: false },
    refresh: () => {},
  });
  return {
    useAvalonDeals: ((_: unknown, input: Record<string, unknown>) => {
      held.asked.push(input);
      if (input.figuresOnly === true) {
        if (held.figures === "loading") return { state: { _tag: "loading" }, refresh: () => {} };
        if (held.figures === "failed")
          return {
            state: { _tag: "failed", cause: new Error("Invented: the host went quiet") },
            refresh: () => {},
          };
        const narrowed = input.owner !== undefined;
        // Narrowed, every part counts only that person's deals: none for someone with none.
        const theirs =
          !narrowed ||
          ["person-rhea", "person-zoya"].some((id) =>
            sameOwner(input.owner, { _tag: "person", personId: id }),
          );
        const numbers = held.numbers as AvalonDealNumbers | null;
        return ready({
          stages: STAGES,
          deals: [],
          more: 0,
          open: { count: 0, values: [] },
          canCreate: true,
          concerns: !theirs ? [] : narrowed ? held.concerns.slice(0, 1) : held.concerns,
          ...(numbers === null || !theirs
            ? {}
            : {
                numbers: narrowed
                  ? {
                      ...numbers,
                      people: numbers.people.filter((one) => sameOwner(one.owner, input.owner)),
                    }
                  : numbers,
              }),
        });
      }
      if (input.concern !== undefined)
        return ready({
          stages: STAGES,
          deals: raisedBy(input.concern as string).filter(
            (deal) => input.state === undefined || deal.state === input.state,
          ),
          more: 0,
        });
      const all = (
        input.state === "open"
          ? DEALS.map((_, i) => dealOf(i + 1))
          : (held.closed[input.state as "won" | "lost"] as Array<AvalonDealRow>)
      ).filter((deal) => input.owner === undefined || sameOwner(deal.owner, input.owner));
      const from = (input.offset as number | undefined) ?? 0;
      const deals = all.slice(from, from + (input.limit as number));
      return ready({ stages: STAGES, deals, more: all.length - from - deals.length });
    }) as never,
    useAvalonDealPage: (() => ready(held.deal)) as never,
    useAvalonDealStages: (() => ready({ stages: STAGES, quietDays: 14, canSet: true })) as never,
    useAvalonDealSend: (() => ({
      move: async (deal: unknown) => ({ ok: true, value: { deal } }),
      update: async () => ({ ok: true, value: { deal: null } }),
      create: async () => ({ ok: true, value: { deal: { key: "DL-9" } } }),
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
    useAvalonSectionOn: ((_: unknown, id: "deals") =>
      id === "deals" ? held.dealsOn : avalonSectionOn(shell, id)) as never,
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
  useAvalonOwnerLevel: () => held.ownerLevel,
  useAvalonSeesClients: () => true,
}));

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { RegistryProvider } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { avalonClient } from "../avalonClient";
import { AvalonSpacePage } from "../AvalonSpacePage";

const rhea = AvalonPersonId.make("person-rhea");
const zoya = AvalonPersonId.make("person-zoya");
// Looks after no deal at all.
const mira = AvalonPersonId.make("person-mira");
const ZOYA: AvalonWorkPrincipal = { _tag: "person", personId: zoya };
const DIRECTORY = {
  names: {
    people: new Map([
      [rhea, "Rhea"],
      [zoya, "Zoya"],
      [mira, "Mira"],
    ]),
    agents: new Map(),
    me: rhea,
    zone: null,
  },
} as never;
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const STAGES = [
  { id: "new", name: "New" },
  { id: "talking", name: "In talks" },
  { id: "proposal", name: "Proposal" },
];

/** The starter Prospects as the host now sends it, its deals' figures and What we hear with it. */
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
        { type: "slot", id: "deal-filters", slot: "dealFilters" },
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
        { type: "slot", id: "deal-figures", title: "How deals are going", slot: "dealFigures" },
        { type: "slot", id: "what-we-hear", title: "What we hear", slot: "dealConcerns" },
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
  { name: "owner", label: "Looks after", kind: "person", writes: true },
];
const DEAL_FIELDS: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Deal", kind: "text", writes: false },
  { name: "party", label: "With", kind: "link", to: "clients", writes: false },
  { name: "stage", label: "Stage", kind: "choice", options: STAGES, writes: true },
  { name: "value", label: "Value", kind: "money", writes: false },
  { name: "owner", label: "Looks after", kind: "person", writes: false },
  { name: "expected", label: "Expected", kind: "date", writes: false },
];
const PARTIES = [
  "Invented Fernhill Bakery",
  "Invented Kestrel Yoga",
  "Invented Tidewater Clinic",
  "Invented Larchmont Florist",
] as const;
const DEALS = [
  ["Invented bakery ordering app", 0, "new", 420_000, zoya],
  ["Invented studio booking site", 1, "talking", 180_000, rhea],
  ["Invented clinic scheduling pilot", 2, "proposal", 650_000, zoya],
  ["Invented florist loyalty cards", 3, "new", 90_000, rhea],
] as const;
const dealRows = (moneyOff = false): ReadonlyArray<AvalonSpaceRow> =>
  DEALS.map(([title, party, stage, minor, owner], index) => ({
    key: AvalonRecordKey.make(`DL-${index + 1}`),
    rev: 3,
    values: {
      title,
      party: { key: AvalonRecordKey.make(`CL-${party + 1}`), title: PARTIES[party] },
      stage,
      // A teammate without Money sees values only on the deals they look after.
      value: moneyOff && owner !== zoya ? null : { minor, currency: "EUR" },
      owner: `person:${owner}`,
      expected: `2027-01-${10 + index}T00:00:00.000Z`,
    },
    can: { edit: true, remove: false },
  }));

const viewOf = (
  input: {
    readonly me?: AvalonPersonId;
    readonly moneyOff?: boolean;
    readonly body?: AvalonSpaceBody;
  } = {},
) => {
  const rows = dealRows(input.moneyOff);
  return {
    space: "prospects",
    body: input.body ?? STARTER,
    from: input.body === undefined ? "starter" : "mine",
    rev: input.body === undefined ? 0 : 4,
    history: [],
    can: { add: ["clients", "deals"] },
    me: `person:${input.me ?? rhea}`,
    people: [
      { id: `person:${rhea}`, name: "Rhea" },
      { id: `person:${zoya}`, name: "Zoya" },
      { id: `person:${mira}`, name: "Mira" },
    ],
    lists: [
      {
        list: "clients",
        fields: CLIENT_FIELDS,
        rows: PARTIES.map((title, index) => ({
          key: AvalonRecordKey.make(`CL-${index + 1}`),
          rev: 1,
          values: { title, kind: "prospect", owner: `person:${zoya}` },
          can: { edit: true, remove: true },
        })),
        more: 0,
        total: 4,
        nextCursor: null,
      },
      { list: "deals", fields: DEAL_FIELDS, rows, more: 0, total: 4, nextCursor: null },
    ],
    summaries: [
      { id: "pipeline", count: rows.length },
      { id: "prospect-count", count: 4, sums: [{ amount: 4, currency: null }], currency: null },
    ],
  } as unknown as AvalonSpaceView;
};

const dealOf = (n: number): AvalonDealRow => {
  const [title, party, stage, minor, owner] = DEALS[n - 1]!;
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
      title: PARTIES[party],
    },
    owner: { _tag: "person", personId: owner },
    sensitive: false,
    next: null,
    can: { edit: true, move: true, give: true, mark: false },
    rev: 3,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    closedAt: null,
  } as AvalonDealRow;
};
/** The deals behind each row of CONCERNS, in the states it counts. */
const raisedBy = (concern: string): ReadonlyArray<AvalonDealRow> => {
  // Closed deals of their own, so none is also an open card on the board.
  const closed = (n: number, state: "won" | "lost", title: string): AvalonDealRow => ({
    ...dealOf(n),
    recordId: AvalonRecordId.make(`rec-d${n}0`),
    key: AvalonRecordKey.make(`DL-${n}0`),
    title,
    state,
    closedAt: "2026-11-20T00:00:00.000Z",
    ...(state === "lost" ? { lostReason: "Invented: went with a spreadsheet" } : {}),
  });
  if (concern === "Price")
    return [dealOf(1), dealOf(3), closed(4, "lost", "Invented cafe catering trial")];
  if (concern === "Timing before the spring menu")
    return [dealOf(2), closed(2, "won", "Invented gallery ticket desk")];
  return [];
};
const pageOf = (row: AvalonDealRow): AvalonDealPageValue => ({
  deal: row,
  stages: STAGES,
  notes: "Invented: wants a pilot in two shops before the spring menu.",
  changes: [],
  steps: [],
  seq: 1,
});

const eur = (count: number, minor: number) => ({
  count,
  values: minor === 0 ? [] : [{ minor, currency: "EUR" as const }],
});
/** Deals' figures as the host counts them: everyone's for the owner level, Zoya's own for her. */
const numbersFor = (ownerLevel: boolean, moneyOff = false): AvalonDealNumbers => ({
  month: "2026-12",
  lastMonth: "2026-11",
  weekStart: "2026-12-07" as AvalonDealNumbers["weekStart"],
  open: eur(4, moneyOff ? 1_070_000 : 1_340_000),
  stages: [],
  wonThisMonth: eur(2, moneyOff ? 0 : 1_900_000),
  week: {
    won: [
      {
        key: AvalonRecordKey.make("DL-9"),
        title: "Invented warehouse app" as never,
        party: "Invented Kestrel Freight" as never,
        owner: ZOYA,
        ...(moneyOff ? {} : { value: { minor: 1_900_000, currency: "EUR" as const } }),
      },
    ],
    lost: [],
    new: [],
    moved: [],
    counts: { won: 1, lost: 0, new: 3, moved: 0 },
  },
  people: [
    { owner: ZOYA, open: eur(2, 1_070_000), wonThisMonth: eur(1, 1_900_000), late: 1 },
    ...(ownerLevel
      ? [
          {
            owner: { _tag: "person" as const, personId: rhea },
            open: eur(2, 270_000),
            wonThisMonth: eur(1, 0),
            late: 0,
          },
        ]
      : []),
  ],
  ...(ownerLevel
    ? {
        wonLastMonth: eur(1, 300_000),
        lostThisMonth: eur(1, 650_000),
        lostLastMonth: eur(0, 0),
        winRate: { won: 2, decided: 3 },
        sources: [{ source: "Invented harbour trade fair", count: 2 }],
        late: 1,
      }
    : {}),
});
const CONCERNS = [
  { label: "Price", deals: 3, open: 2, won: 0, lost: 1 },
  { label: "Timing before the spring menu", deals: 2, open: 1, won: 1, lost: 0 },
];

function Space(props: {
  readonly openKey?: string;
  readonly openPage?: string;
  readonly owner?: AvalonWorkPrincipal;
}) {
  const [open, setOpen] = useState<{ page: string; key: AvalonRecordKey } | null>(
    props.openKey === undefined
      ? null
      : { page: props.openPage ?? "deal", key: AvalonRecordKey.make(props.openKey) },
  );
  const [owner, setOwner] = useState<AvalonWorkPrincipal | null>(props.owner ?? null);
  return (
    <RegistryProvider
      initialValues={[
        Atom.initialValue(avalonClient.spaceShape.permissionAtom(target.environmentId), true),
      ]}
    >
      <ToastProvider>
        <div className="flex h-screen flex-col">
          <AvalonSpacePage
            opensIn="side"
            {...target}
            space="prospects"
            openPage={open?.page ?? null}
            openKey={open?.key ?? null}
            onOpen={setOpen}
            owner={owner}
            onOwner={setOwner}
          />
        </div>
      </ToastProvider>
    </RegistryProvider>
  );
}

function setup(
  input: {
    readonly figures?: "ready" | "loading" | "failed";
    readonly noDeals?: boolean;
    readonly teammate?: boolean;
    readonly moneyOff?: boolean;
    readonly body?: AvalonSpaceBody;
    readonly closed?: number;
    /** The company switched Deals off: the host sends no deals list at all. */
    readonly dealsOff?: boolean;
  } = {},
) {
  const teammate = input.teammate === true;
  held.view = viewOf({
    ...(teammate ? { me: zoya } : {}),
    ...(input.moneyOff === true ? { moneyOff: true } : {}),
    ...(input.body === undefined ? {} : { body: input.body }),
  });
  if (input.noDeals === true) {
    const view = held.view as AvalonSpaceView;
    held.view = {
      ...view,
      lists: view.lists.map((one) => (one.list === "deals" ? { ...one, rows: [], total: 0 } : one)),
      summaries: [{ id: "pipeline", count: 0 }],
    };
  }
  if (input.dealsOff === true) {
    const view = held.view as AvalonSpaceView;
    held.view = {
      ...view,
      can: { add: ["clients"] },
      lists: view.lists.filter((one) => one.list !== "deals"),
      summaries: (view.summaries ?? []).filter((one) => one.id === "prospect-count"),
    };
  }
  held.dealsOn = input.dealsOff !== true;
  held.refuse = new Map();
  held.deal = pageOf(dealOf(3));
  held.figures = input.figures ?? "ready";
  held.numbers = input.noDeals === true ? null : numbersFor(!teammate, input.moneyOff === true);
  held.concerns = input.noDeals === true ? [] : CONCERNS;
  held.ownerLevel = !teammate;
  held.closed = {
    won: Array.from({ length: input.closed ?? 0 }, (_, index) => ({
      ...dealOf((index % 4) + 1),
      key: AvalonRecordKey.make(`DL-${100 + index}`),
      title: `Invented won deal ${index + 1}`,
      state: "won",
    })),
    lost: [],
  };
  held.narrows = [];
  held.asked = [];
}

const figuresAsked = () => held.asked.filter((one) => one.figuresOnly === true);

// Set VITE_AVALON_PROSPECTS_PICTURES=1 to save the states as pictures next to this file.
async function snap(name: string, widths: ReadonlyArray<number> = [1100, 390]) {
  if (!import.meta.env.VITE_AVALON_PROSPECTS_PICTURES) return;
  document.body.style.background = "var(--background)";
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    for (const width of widths) {
      await page.viewport(width, 900);
      await Promise.all(
        document
          .getAnimations()
          .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity)
          .map((one) => one.finished.catch(() => undefined)),
      );
      await page.screenshot({
        path: `__screenshots__/prospects-figures/${name}-${width}-${theme}.png`,
      });
    }
  }
  document.documentElement.classList.remove("dark");
  document.body.style.background = "";
  await page.viewport(1100, 900);
}

/** Scrolls the space so a part is at the top of its picture. */
const scrollTo = (id: string) =>
  document.querySelector(`[data-avalon-block="${id}"]`)?.scrollIntoView({ block: "start" });

describe("Deals' figures, filters and What we hear in Prospects", () => {
  it("shows the owner Deals' figures, folded as Deals folds them, read once for both parts", async () => {
    await page.viewport(1100, 900);
    setup();
    await using _screen = await render(<Space />);
    const figures = page.getByRole("heading", { name: "How deals are going" });
    await expect.element(figures).toBeVisible();
    await expect.element(page.getByLabelText(/^Won in December: /)).toBeVisible();
    await expect.element(page.getByLabelText("This week: +3 new · 1 won · 0 lost")).toBeVisible();
    // Folded until opened.
    expect(
      page.getByText("Invented Kestrel Freight: Invented warehouse app").elements(),
    ).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /This week in deals/ }));
    await expect
      .element(page.getByText("Invented Kestrel Freight: Invented warehouse app"))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "By person" }));
    await expect.element(page.getByRole("cell", { name: "Zoya" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "This month and last" }));
    await expect.element(page.getByText("2 won of 3")).toBeVisible();
    await expect.element(page.getByText("Invented harbour trade fair")).toBeVisible();
    // Both parts read the one Deals read, figures only, with nobody narrowed.
    expect(figuresAsked().every((one) => one.owner === undefined && one.state === "open")).toBe(
      true,
    );
    scrollTo("deal-figures");
    await snap("1-figures");
  });

  it("applies only a confirmed team layout, never the viewer’s personal layout", async () => {
    setup();
    held.shape.mockClear();
    held.view = {
      ...viewOf(),
      team: { rev: 3, editorRev: 1, edit: true, eligible: [zoya, mira], editors: [mira] },
    };
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "Starter layout" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Team layout" }));
    const panel = page.getByRole("dialog");
    await expect.element(panel.getByText("Space editors")).toBeVisible();
    await expect.element(panel.getByRole("button", { name: "Stages", exact: true })).toBeVisible();
    await snap("team-layout", [960, 320]);
    await userEvent.click(
      panel.getByRole("group", { name: "Pipeline" }).getByRole("button", { name: "Table" }),
    );
    expect(held.shape).not.toHaveBeenCalled();
    await userEvent.click(panel.getByRole("button", { name: "Save for the team" }));
    expect(held.shape).toHaveBeenCalledWith({
      team: true,
      rev: 3,
      ops: [
        expect.objectContaining({
          op: "set",
          part: "pipeline",
          props: expect.objectContaining({ layout: "table" }),
        }),
      ],
    });
  });

  it("searches prospects and deals together without clearing the selected person", async () => {
    await page.viewport(960, 800);
    setup({
      body: {
        ...STARTER,
        pages: STARTER.pages.map((one) =>
          one.id !== "home"
            ? one
            : {
                ...one,
                blocks: [
                  ...one.blocks,
                  {
                    type: "list",
                    id: "prospects",
                    source: { list: "clients" },
                    layout: "rows",
                    columns: ["title"],
                    opens: "prospect",
                  },
                ],
              },
        ),
      },
    });
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "Looked after by: Everyone" }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Zoya" }));
    await userEvent.fill(page.getByRole("searchbox"), "Clinic");
    await expect
      .element(page.getByRole("button", { name: /Prospect · Invented Tidewater Clinic/ }))
      .toBeVisible();
    await expect.element(page.getByText("Deal · Invented clinic scheduling pilot")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Looked after by: Zoya" })).toBeVisible();
    expect(
      held.asked.some(
        (one) => one.state === "open" && !one.figuresOnly && sameOwner(one.owner, ZOYA),
      ),
    ).toBe(true);
  });

  it("narrows the pipeline, the figures, What we hear and Won and lost together, and Clear undoes it", async () => {
    await page.viewport(1100, 900);
    setup({ closed: 3 });
    await using _screen = await render(<Space />);
    await expect.element(page.getByText("Invented studio booking site")).toBeVisible();
    const who = page.getByRole("button", { name: "Looked after by: Everyone" });
    await userEvent.click(who);
    await expect.element(page.getByRole("menuitemradio", { name: "Me" })).toBeVisible();
    await snap("2-filter-open");
    await userEvent.click(page.getByRole("menuitemradio", { name: "Zoya" }));
    // The view is read again narrowed, so the pipeline holds Zoya's deals only.
    await expect.element(page.getByRole("button", { name: "Looked after by: Zoya" })).toBeVisible();
    expect(held.narrows.at(-1)).toEqual(ZOYA);
    await expect.element(page.getByText("Invented clinic scheduling pilot")).toBeVisible();
    expect(page.getByText("Invented studio booking site").elements()).toHaveLength(0);
    // The figures and What we hear ask Deals for her deals, and so do Won and lost.
    expect(figuresAsked().at(-1)).toMatchObject({ owner: ZOYA, figuresOnly: true });
    expect(held.asked.some((one) => one.state === "won" && sameOwner(one.owner, ZOYA))).toBe(true);
    await expect.element(page.getByRole("heading", { name: "What we hear" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^Timing before/ }))
      .not.toBeInTheDocument();
    await snap("3-filter-applied");
    await userEvent.click(page.getByRole("button", { name: "Clear" }));
    await expect
      .element(page.getByRole("button", { name: "Looked after by: Everyone" }))
      .toBeVisible();
    expect(held.narrows.at(-1)).toBeNull();
    await expect.element(page.getByText("Invented studio booking site")).toBeVisible();
    expect(figuresAsked().at(-1)?.owner).toBeUndefined();
  });

  it("narrows to a person from their open value in By person", async () => {
    await page.viewport(1100, 900);
    setup();
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "By person" }));
    await userEvent.click(page.getByRole("button", { name: "Open deals looked after by Zoya" }));
    await expect.element(page.getByRole("button", { name: "Looked after by: Zoya" })).toBeVisible();
    expect(held.narrows.at(-1)).toEqual(ZOYA);
  });

  it("says when a narrowed page has nothing to count, with Clear beside the choice", async () => {
    await page.viewport(1100, 900);
    setup({ closed: 3 });
    await using _screen = await render(<Space />);
    await userEvent.click(page.getByRole("button", { name: "Looked after by: Everyone" }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Mira" }));
    await expect
      .element(page.getByText("No deals to count for this choice. Clear it to see everyone's."))
      .toBeVisible();
    // Every part narrows alike: no card, no concern, nothing won or lost for her.
    await expect.element(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
    expect(page.getByText(/^Invented .* (app|site|pilot|cards)$/).elements()).toHaveLength(0);
    expect(page.getByRole("heading", { name: "What we hear" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /^Won \d/ }).elements()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: "Clear" })).toBeVisible();
    await snap("4-filter-nothing");
  });

  it("lists What we hear, and one concern opens the deals that raised it", async () => {
    await page.viewport(1100, 900);
    setup();
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "What we hear" })).toBeVisible();
    scrollTo("what-we-hear");
    await snap("5-what-we-hear");
    await userEvent.click(page.getByRole("button", { name: /^Deals that raised Price/ }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Invented bakery ordering app")).toBeVisible();
    // It lists every deal the row counts (2 open, 1 lost), each marked as the row names it.
    await expect
      .element(dialog.getByRole("button", { name: /^Invented cafe catering trial/ }))
      .toBeVisible();
    expect(dialog.getByRole("listitem").elements()).toHaveLength(3);
    expect(dialog.getByText("Lost", { exact: true }).elements()).toHaveLength(1);
    expect(held.asked.at(-1)).toMatchObject({ concern: "Price" });
    expect(held.asked.at(-1)?.state).toBeUndefined();
    expect(held.asked.at(-1)?.figuresOnly).toBeUndefined();
    await snap("6-concern-deals");
    // A deal from it opens on the space's deal page.
    await userEvent.click(
      dialog.getByRole("button", { name: /^Invented clinic scheduling pilot/ }),
    );
    await expect
      .element(page.getByRole("heading", { name: "Invented clinic scheduling pilot", level: 2 }))
      .toBeVisible();
  });

  it("shows a teammate with Money off their own row, and no values on others' deals", async () => {
    await page.viewport(1100, 900);
    setup({ teammate: true, moneyOff: true });
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "How deals are going" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Yours" }));
    await expect.element(page.getByRole("cell", { name: "Zoya" })).toBeVisible();
    expect(page.getByRole("button", { name: "By person" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "This month and last" }).elements()).toHaveLength(0);
    await snap("7-teammate-money-off");
  });

  it("shows nothing deal-shaped but the filter for a company with no deals yet", async () => {
    await page.viewport(1100, 900);
    setup({ noDeals: true });
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
    expect(page.getByRole("heading", { name: "How deals are going" }).elements()).toHaveLength(0);
    expect(page.getByRole("heading", { name: "What we hear" }).elements()).toHaveLength(0);
    await snap("8-empty");
  });

  it("shows nothing deal-shaped, and reads no deals, when the company switched Deals off", async () => {
    await page.viewport(1100, 900);
    setup({ dealsOff: true, closed: 3 });
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "Prospects" }).first()).toBeVisible();
    for (const name of ["How deals are going", "What we hear", "Won and lost"])
      expect(page.getByRole("heading", { name }).elements()).toHaveLength(0);
    // The pipeline says why it is empty: Deals is off, not something kept from them.
    const pipeline = document.querySelector('[data-avalon-block="pipeline"][data-avalon-unread]');
    expect(pipeline?.textContent).toContain("Deals is turned off for this company.");
    expect(pipeline?.textContent).not.toContain("you can't see");
    expect(page.getByText("Invented clinic scheduling pilot").elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /^Looked after by/ }).elements()).toHaveLength(0);
    expect(held.asked).toEqual([]);
    await snap("11-deals-off");
  });

  it("draws a slot from a later release as a note to update, and the rest of the space as ever", async () => {
    await page.viewport(1100, 900);
    const later: AvalonSpaceBody = {
      ...STARTER,
      pages: STARTER.pages.map((one) =>
        one.id === "home"
          ? {
              ...one,
              blocks: [
                ...one.blocks,
                { type: "slot", id: "forecast", title: "Forecast", slot: "dealForecast" },
              ],
            }
          : one,
      ),
    };
    setup({ body: later });
    await using _screen = await render(<Space />);
    await expect.element(page.getByRole("heading", { name: "Forecast" })).toBeVisible();
    const note = document.querySelector('[data-avalon-block="forecast"]');
    expect(note?.textContent).toMatch(/Update Avalon Flow/);
    await expect.element(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
  });

  it("draws a space of the figures slot alone with Deals on, and nothing with it off", async () => {
    await page.viewport(1100, 900);
    const alone: AvalonSpaceBody = {
      name: "Sales numbers",
      version: 1,
      pages: [
        {
          id: "home",
          blocks: [
            { type: "slot", id: "deal-figures", title: "How deals are going", slot: "dealFigures" },
          ],
        },
      ],
    };
    setup({ body: alone });
    {
      await using _screen = await render(<Space />);
      await expect.element(page.getByLabelText(/^Won in December: /)).toBeVisible();
    }
    setup({ body: alone, dealsOff: true });
    await using _screen = await render(<Space />);
    await expect.element(page.getByText("Sales numbers").first()).toBeVisible();
    expect(page.getByRole("heading", { name: "How deals are going" }).elements()).toHaveLength(0);
    expect(held.asked).toEqual([]);
  });

  it("treats a choice that names no one here as no choice, and draws everyone's", async () => {
    await page.viewport(1100, 900);
    setup();
    held.refuse.set("person-ghost", {
      _tag: "failed",
      cause: Cause.fail(
        new AvalonChatError({
          reason: "invalid_state",
          message: "There is no one by that name in this company.",
        }),
      ),
    });
    await using _screen = await render(
      <Space owner={{ _tag: "person", personId: AvalonPersonId.make("person-ghost") }} />,
    );
    await expect
      .element(page.getByRole("button", { name: "Looked after by: Everyone" }))
      .toBeVisible();
    expect(held.narrows.at(-1)).toBeNull();
    await expect.element(page.getByText("Invented studio booking site")).toBeVisible();
  });

  it("keeps Clear, and no starter layout, when a narrowed read fails", async () => {
    await page.viewport(1100, 900);
    setup();
    held.refuse.set(zoya, {
      _tag: "failed",
      cause: Cause.fail(new Error("Invented: the host went quiet")),
    });
    await using _screen = await render(<Space owner={ZOYA} />);
    await expect.element(page.getByRole("button", { name: "Clear" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(page.getByRole("button", { name: /starter/i }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Clear" }));
    await expect
      .element(page.getByRole("button", { name: "Looked after by: Everyone" }))
      .toBeVisible();
  });

  it("says each part couldn't load, with Try again, and draws its outline while loading", async () => {
    await page.viewport(1100, 900);
    setup({ figures: "loading" });
    {
      await using _screen = await render(<Space />);
      await expect
        .element(page.getByRole("heading", { name: "How deals are going" }))
        .toBeVisible();
      expect(
        document.querySelector('[data-avalon-block="deal-figures"][aria-busy]'),
      ).not.toBeNull();
    }
    setup({ figures: "failed" });
    await using _screen = await render(<Space />);
    await expect.element(page.getByText(/^Couldn't load how deals are going/)).toBeVisible();
    await expect.element(page.getByText(/^Couldn't load what we hear/)).toBeVisible();
    expect(page.getByRole("button", { name: "Try again" }).elements().length).toBeGreaterThan(0);
    scrollTo("deal-figures");
    await snap("9-error");
  });

  it("opens a deal from an old link on the deal page, even on a layout made before there was one", async () => {
    await page.viewport(1100, 900);
    const older: AvalonSpaceBody = {
      ...STARTER,
      pages: STARTER.pages.filter((one) => one.id !== "deal"),
    };
    setup({ body: older });
    await using _screen = await render(<Space openKey="DL-3" openPage="deal" />);
    await expect
      .element(page.getByRole("heading", { name: "Invented clinic scheduling pilot", level: 2 }))
      .toBeVisible();
    await snap("10-old-link-deal-page");
  });
});
