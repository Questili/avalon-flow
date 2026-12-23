import {
  AuthStandardClientScopes,
  type AuthSessionState,
  EnvironmentId,
  AvalonListId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonAccessMeResult,
  type AvalonCash,
  type AvalonListDefinition,
  type AvalonMoneySummary,
  type AvalonNamedFigure,
  type AvalonRecord,
  type AvalonSpacePage,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { environmentSession } from "../state/session";
import { RegistryProvider } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

// What the host answers, set per test, and everything Money opened or asked.
const host = vi.hoisted(() => ({
  opened: [] as Array<unknown>,
  asked: [] as Array<string>,
  cash: { _tag: "loading" } as unknown,
  /** Whether each `useAvalonCash` asked the host, render by render. */
  cashOn: [] as Array<boolean>,
  moneyListsOn: false,
  /** Whether each `useAvalonOutlook` asked the host, render by render. */
  outlookOn: [] as Array<boolean>,
  summaryStale: false,
  summaryRefused: false,
  summaryLoading: false,
  summaryFailed: false,
  summaryRefreshes: 0,
  ownerLevel: true,
  reach: null as { readonly money: boolean; readonly clients: boolean } | null,
  directoryOrgs: [] as Array<AvalonOrgId>,
  teamAccess: new Map<string, AvalonAccessMeResult>(),
  agent: false,
  /** The one invoice owed, when the host says there is only one. */
  only: null as unknown,
}));

vi.mock(import("./useAvalonMoney"), async (importOriginal) => {
  const { useState } = await import("react");
  return {
    ...(await importOriginal()),
    useAvalonMoneySummary: (() => ({
      state: host.summaryRefused
        ? { _tag: "refused" }
        : host.summaryFailed
          ? { _tag: "failed", cause: null }
          : host.summaryLoading
            ? { _tag: "loading" }
            : {
                _tag: "ready",
                value:
                  host.only === null
                    ? summary
                    : {
                        ...summary,
                        owed: { ...summary.owed, invoices: 1, overdueInvoices: 1, only: host.only },
                      },
                stale: host.summaryStale,
              },
      refresh: () => {
        host.summaryRefreshes += 1;
      },
    })) as never,
    useAvalonLists: ((_target: unknown, options: { enabled: boolean; money?: boolean }) => {
      if (options.money) {
        host.moneyListsOn = options.enabled;
        if (!options.enabled) return { state: { _tag: "loading" }, refresh: () => {} };
      }
      return {
        state: { _tag: "ready", value: { lists: [expenses, invoices] }, stale: false },
        refresh: () => {},
      };
    }) as never,
    useAvalonListContext: (() => ({ names: names(), refs: new Map(), now: new Date(0) })) as never,
    useAvalonListEntries: ((_target: unknown, _list: unknown, initial: unknown) => {
      const [filter] = useState(() => {
        host.opened.push(initial);
        return initial;
      });
      return {
        state: {
          filter,
          records,
          total: records.length,
          more: false,
          seq: 1,
          loading: false,
          failed: null,
          refreshing: false,
          loadingMore: false,
          moreFailed: false,
          stale: false,
        },
        entries: { setFilter: () => {}, refresh: () => {}, loadMore: async () => {} },
        totals: null,
      };
    }) as never,
    useAvalonRates: () => null,
    useAvalonAskAgent: (() =>
      host.agent
        ? {
            name: "Accounts and expense reconciliation",
            ask: (message: string) => host.asked.push(message),
          }
        : null) as never,
    useAvalonCountryNeeded: () => false,
    useAvalonCompanyProfile: (() => ({ state: { _tag: "loading" }, refresh: () => {} })) as never,
  };
});
vi.mock(import("./useAvalonMoneyAnswers"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonCash: ((_target: unknown, enabled: boolean) => {
    host.cashOn.push(enabled);
    return { state: host.cash, refresh: () => {} };
  }) as never,
  useAvalonOutlook: ((_target: unknown, enabled: boolean) => {
    host.outlookOn.push(enabled);
    return { state: { _tag: "loading" }, refresh: () => {} };
  }) as never,
}));
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHostAt: (() => ({ _tag: "host", connected: true, probe: { _tag: "loading" } })) as never,
}));
vi.mock(import("./useAvalonWork"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonWork: (() => ({
    _tag: "ready",
    live: { seq: 1, summary: { parties: {} } },
    stale: false,
  })) as never,
  useAvalonWorkDirectory: (() => ({ names: names() })) as never,
}));
vi.mock(import("./useAvalonPlaces"), () => ({
  useAvalonDestinations: (() => ({
    destinations: ["chats", "tasks", "money", "clients", "docs"],
    known: true,
  })) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: (() => host.ownerLevel) as never,
  useAvalonPlaceReach: (() => host.reach) as never,
  useAvalonSeesClients: () => true,
}));
// Money's other sections read the host for themselves; their own tests cover them.
vi.mock(import("./AvalonMoneyAnswers"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonOutlookSection: () => null,
  AvalonQuotesSection: () => null,
  AvalonBudgetsSection: () => null,
  AvalonPartnersToName: () => null,
}));
vi.mock(import("./AvalonMoneyHome"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonMoneyFacts: () => [],
}));
vi.mock(import("./AvalonSubscriptions"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonSubscriptionsSection: () => null,
}));
vi.mock(import("./AvalonReceipts"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonReceiptsSection: () => null,
}));
// An entry's own sheet is tested on its own; here it only says which entry opened over Money.
vi.mock(import("./AvalonWorkItemSheet"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonWorkItemSheet: ((props: { readonly itemKey: string; readonly onClose: () => void }) => (
    <section aria-label={`Entry ${props.itemKey}`}>
      <button type="button" onClick={props.onClose}>
        Close entry
      </button>
    </section>
  )) as never,
}));
vi.mock(import("./AvalonGoals"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonGoals: () => null,
}));
vi.mock(import("./AvalonAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonAttentionSection: () => null,
}));
vi.mock(import("./useAvalonAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonGoals: (() => ({
    state: { _tag: "ready", value: { goals: [] } },
    canSave: false,
  })) as never,
}));

import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_BANK_SENDERS } from "@t3tools/client-runtime/avalon/avalonBankSenders";
import {
  AVALON_BANK,
  AVALON_LIST_DEFAULT_FILTER,
} from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MONEY_BLOCKS,
  type AvalonMoneyBlock,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import { useState } from "react";

import "~/index.css";
import { render } from "../../test/render";
import { connectionAtomRuntime } from "../connection/runtime";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import type { AvalonRecordWhere } from "./avalonPlaces";
import { AvalonPlaceView } from "./AvalonPlaceView";
import { AvalonMoneyHome } from "./AvalonWorkMoney";
import { avalonClient } from "./avalonClient";
import { useKit, type Send } from "./space/kit";
import { SpaceBlocks, SpaceMoneyHome } from "./space/SpaceBlocks";

// Tidewater Freight, invented: owner Rhea, partner Ishan Varde, bank and amounts invented too.
const rhea = AvalonPersonId.make("tidewater-rhea");
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("tidewater") };
const names = () => ({
  people: new Map([[rhea, "Rhea"]]),
  agents: new Map(),
  me: rhea,
  zone: "UTC",
});
const inr = (minor: number) => [{ minor, currency: "INR" }];
const list = (id: string, name: string, prefix: string) =>
  ({
    list: AvalonListId.make(id),
    name,
    prefix,
    builtIn: true,
    states: ["open", "waiting", "done", "dropped"],
    stateLabels: {},
    defaultState: "open",
    categories: [],
    fields: [],
    sensitive: true,
    amount: true,
    currency: "INR",
    archivedAt: null,
    rev: 1,
    open: 1,
  }) as unknown as AvalonListDefinition;
const expenses = list("expenses", "Expenses", "EXP");
const invoices = list("invoices", "Invoices", "INV");
const summary = {
  asOf: "2026-11-27T06:00:00.000Z",
  timeZone: "UTC",
  thisMonth: "2026-11",
  lastMonth: "2026-10",
  financialYear: "FY2026-27",
  owed: {
    total: inr(82_465_000),
    overdue: inr(6_000_000),
    invoices: 6,
    overdueInvoices: 2,
    byClient: [],
  },
  received: { thisMonth: inr(63_840_000), lastMonth: [] },
  receivedThisFinancialYear: [],
  spent: {
    thisMonth: { total: inr(3_259_000), byCategory: [] },
    lastMonth: { total: [], byCategory: [] },
  },
  spentThisFinancialYear: inr(3_259_000),
  upcoming: [],
  upcomingTotal: 0,
  series: [],
} as unknown as AvalonMoneySummary;
const entry = (n: number, title: string, state: string, dateAt: string) =>
  ({
    key: AvalonRecordKey.make(`EXP-${n}`),
    title,
    state,
    list: "expenses",
    dateAt,
    amount: { minor: 120_000, currency: "INR" },
    rev: 1,
  }) as unknown as AvalonRecord;
// Paid in September, and a bill not paid yet: neither is in November's Spent.
const records = [
  entry(7, "Diesel for the Pune run", "done", "2026-09-14"),
  entry(12, "Warehouse rent", "open", "2026-11-20"),
];

const account = "Invented Bank Current ••4821";
const balance: AvalonNamedFigure = {
  name: "cash.balance",
  label: account,
  values: inr(48_231_050),
  asOf: "2026-11-27T05:50:00.000Z",
  basis: "bank",
  source: "bank alert",
  parts: [{ label: account, values: inr(48_231_050) }],
  behind: { _tag: "list", list: "bank" },
};
const moved: AvalonNamedFigure = {
  name: "cash.moved_since",
  label: "Recorded in Avalon Flow since 27 Nov",
  values: inr(1_200_000),
  asOf: "2026-11-27T06:00:00.000Z",
  basis: "recorded",
  source: "recorded in Avalon Flow",
  parts: [
    { label: "Money in", values: inr(1_200_000) },
    { label: "Money out", values: [] },
  ],
  behind: { _tag: "entries", keys: ["INV-405"], more: 0 },
};
const partner: AvalonNamedFigure = {
  name: "partners.owed",
  label: "Ishan Varde",
  partnerPersonId: AvalonPersonId.make("tidewater-ishan"),
  values: inr(1_850_000),
  asOf: "2026-11-27T06:00:00.000Z",
  basis: "recorded",
  line: "6 expenses paid personally, since 2 Oct",
  behind: { _tag: "entries", keys: ["EXP-1", "EXP-2"], more: 4 },
};
const cash = (
  figures: ReadonlyArray<AvalonNamedFigure>,
  over: Partial<AvalonCash> = {},
): AvalonCash => ({
  asOf: "2026-11-27T06:00:00.000Z",
  today: "2026-11-27",
  timeZone: "UTC",
  known: true,
  accounts: [
    {
      label: account,
      kind: "account",
      balance: { minor: 39_612_000, currency: "INR" },
      on: "2026-10-31",
      ageDays: 27,
      stale: true,
      check: "adds_up",
      cannotTellApart: false,
      newerRead: null,
      alert: { balance: { minor: 48_231_050, currency: "INR" }, at: "2026-11-27T05:50:00.000Z" },
    },
  ],
  notOfRecord: [],
  byCurrency: [],
  bankKnown: { through: "2026-10-31" },
  recent: [
    {
      key: "BT-9",
      title: "Harbourline Logistics",
      line: "Invoices · INV-405",
      money: { minor: 1_200_000, currency: "INR" },
      day: "2026-11-27",
      state: "explained",
    },
    {
      key: "BT-8",
      title: "NEFT to I VARDE",
      line: "Invented Bank ••4821",
      money: { minor: -1_850_000, currency: "INR" },
      day: "2026-11-26",
      state: "unexplained",
    },
  ],
  figures,
  ...over,
});
const ready = (value: AvalonCash) => ({ _tag: "ready", value, stale: false });

function setup(over: Partial<typeof host> = {}) {
  host.opened = [];
  host.asked = [];
  host.cash = ready(cash([balance, moved, partner]));
  host.summaryStale = false;
  host.summaryRefused = false;
  host.summaryLoading = false;
  host.summaryFailed = false;
  host.summaryRefreshes = 0;
  host.ownerLevel = true;
  host.cashOn = [];
  host.moneyListsOn = false;
  host.outlookOn = [];
  host.reach = null;
  host.directoryOrgs = [];
  host.teamAccess = new Map();
  host.agent = false;
  host.only = null;
  Object.assign(host, over);
}

function Money(props: { readonly start?: AvalonRecordWhere }) {
  const [record, setRecord] = useState<AvalonRecordWhere | null>(props.start ?? null);
  const [openKey, setOpenKey] = useState<AvalonRecordKey | null>(null);
  return (
    <AvalonPlaceView
      {...target}
      place="money"
      tab="clients"
      onTab={() => {}}
      record={record}
      onGo={(place, next) => {
        host.opened.push({ place, next });
        setRecord(next);
      }}
      openKey={openKey}
      onOpenKey={(key) => {
        host.opened.push({ key });
        setOpenKey(key);
      }}
      dialog={null}
      onDialog={() => {}}
      docLink={() => ""}
    />
  );
}

const mount = (start?: AvalonRecordWhere) =>
  render(
    <AppAtomRegistryProvider>
      {/* The app shell holds a place to the window's height; its home scrolls inside. */}
      <div className="flex h-dvh flex-col">
        <Money {...(start === undefined ? {} : { start })} />
      </div>
    </AppAtomRegistryProvider>,
  );
const back = () => userEvent.click(page.getByRole("button", { name: "Back to Money" }));
const bank = () => page.getByRole("region", { name: "In the bank" });

describe("Money's home", () => {
  it("puts what is owed before the bank, keeps what Avalon recorded since beside its balance, and drops the old home's buttons", async () => {
    setup({ agent: true });
    await page.viewport(1280, 900);
    await using _screen = await mount();
    await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
    await expect
      .element(bank().getByText("Since then: ₹12,000 in, recorded in Avalon Flow"))
      .toBeVisible();
    // A bank reading leads alone: no estimate beside it, no Why, no upload, no rate to set.
    expect(page.getByText("Estimate").elements()).toHaveLength(0);
    for (const gone of [AVALON_BANK.upload, "Why?", "Exchange rates", "Owed to us", "Overdue"])
      expect(page.getByRole("button", { name: gone, exact: true }).elements()).toHaveLength(0);
    // In the bank sits ahead of what clients owe in reading and keyboard order.
    expect(
      bank()
        .element()
        .compareDocumentPosition(page.getByRole("button", { name: /^Clients owe you/ }).element()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await expect
      .element(page.getByRole("button", { name: /^Clients owe you 6 invoices\s+₹60,000\soverdue/ }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /^In the bank\. ₹4,82,310\.50/ }));
    expect(host.opened.at(-1)).toEqual({ place: "money", next: { money: "bank" } });
    await expect.element(page.getByRole("heading", { name: "In the bank" })).toBeVisible();
    await expect.element(page.getByText("Bank alert")).toBeVisible();
    // Send a statement sits beside the page's name and opens the agent's chat.
    await userEvent.click(page.getByRole("button", { name: "Send a statement" }));
    expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
    await back();
    expect(host.opened.at(-1)).toEqual({ place: "money", next: null });
    expectAvalonScreenAccessible();
  });

  it("says a stale figure is an estimate, and names what it is made of", async () => {
    const stale: AvalonNamedFigure = {
      ...balance,
      values: inr(39_612_000),
      source: "statement",
      asOf: "2026-10-31T23:59:59.999Z",
    };
    const estimate: AvalonNamedFigure = {
      name: "cash.estimate",
      label: "Estimated now",
      values: inr(40_812_000),
      asOf: "2026-11-27T06:00:00.000Z",
      basis: "estimate",
    };
    setup({ cash: ready(cash([stale, moved, estimate], { accounts: [] })) });
    await page.viewport(1280, 900);
    await using _screen = await mount();
    await expect.element(bank().getByText("about ₹4,08,120")).toBeVisible();
    await expect.element(bank().getByText("Estimate", { exact: true })).toBeVisible();
    await expect.element(bank().getByText(/^The bank said ₹3,96,120\.00 on /)).toBeVisible();
  });

  it("before any bank reading, says so and offers one way to start", async () => {
    setup({
      agent: true,
      cash: ready(cash([], { accounts: [], recent: [], bankKnown: { through: null } })),
    });
    await page.viewport(320, 844);
    await using _screen = await mount();
    await expect.element(bank().getByText("Not read yet")).toBeVisible();
    const title = page.getByRole("heading", { name: "Money", level: 1 }).element();
    expect(title.clientWidth).toBeGreaterThan(0);
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
    await userEvent.click(
      page.getByRole("button", { name: "Ask Accounts and expense reconciliation" }),
    );
    expect(host.asked).toEqual([""]);
    host.asked = [];
    await userEvent.click(bank().getByRole("button"));
    expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
  });

  it("keeps the last figures with their time while Avalon isn't answering", async () => {
    setup({ summaryStale: true });
    await page.viewport(1280, 900);
    await using _screen = await mount();
    await expect
      .element(page.getByText(/^Avalon Flow isn't answering\. Last updated /))
      .toBeVisible();
    await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
    await expect.element(page.getByText("Clients owe you")).toBeVisible();
  });

  it("shows whoever the host keeps from the bank what is owed, and no bank or partners", async () => {
    setup({ cash: { _tag: "refused" } });
    await page.viewport(1280, 900);
    await using _screen = await mount();
    await expect.element(page.getByText("Clients owe you")).toBeVisible();
    expect(page.getByRole("region", { name: "In the bank" }).elements()).toHaveLength(0);
    expect(page.getByText("Ishan Varde is owed").elements()).toHaveLength(0);
    expect(page.getByText("Harbourline Logistics").elements()).toHaveLength(0);
  });

  it("never mounts the bank or the next 30 days for a lead, even while they load", async () => {
    setup({ cash: { _tag: "loading" }, ownerLevel: false, reach: { money: true, clients: true } });
    await page.viewport(1280, 900);
    await using screen = await mount();
    await expect.element(page.getByText("Clients owe you")).toBeVisible();
    expect(bank().elements()).toHaveLength(0);
    expect(screen.container.textContent).not.toContain("In the bank");
    expect(screen.container.textContent).not.toContain("Next 30 days");
    // The bank's figures are the owner level's: a lead never asks the host for them.
    expect(host.cashOn).not.toContain(true);
  });

  it("tells a teammate without Money at once, before the host has answered", async () => {
    setup({
      cash: { _tag: "loading" },
      summaryLoading: true,
      ownerLevel: false,
      reach: { money: false, clients: true },
    });
    await page.viewport(1280, 900);
    await using screen = await mount();
    await expect.element(page.getByText("Money isn't on for you")).toBeVisible();
    expect(screen.container.textContent).not.toContain("In the bank");
    expect(screen.container.textContent).not.toContain("Next 30 days");
  });

  it("opens from each row what the phone opens", async () => {
    setup();
    await page.viewport(1280, 900);
    await using _screen = await mount();
    const open = async (name: RegExp, next: unknown) => {
      host.opened = [];
      await userEvent.click(page.getByRole("button", { name }));
      // A list's page also notes the filter it opened with; the address comes first.
      expect(host.opened[0]).toEqual({ place: "money", next });
    };
    await open(/^Clients owe you/, { list: "invoices" });
    await back();
    // The address names the figure by its id, never by the partner's name.
    await open(/^Ishan Varde is owed/, {
      money: "entries",
      figure: '["partners.owed","person","tidewater-ishan"]',
    });
    await expect.element(page.getByRole("heading", { name: "Ishan Varde is owed" })).toBeVisible();
    await expect.element(page.getByText("₹18,500", { exact: true })).toBeVisible();
    await back();
    await open(/^November/, { money: "month" });
    await back();
    await open(/^Next 30 days/, { money: "outlook" });
    await back();
    await open(/^Reports$/, { money: "more" });
    await back();
    await open(/^All: Recent/, { list: "bank" });
    await back();
    // A bank line opens its own entry over Money.
    await userEvent.click(page.getByRole("button", { name: /^NEFT to I VARDE/ }));
    expect(host.opened.at(-1)).toEqual({ key: "BT-8" });
  });

  it("keeps each daily ledger a click away, and Reports beside them", async () => {
    setup();
    await page.viewport(1280, 900);
    await using _screen = await mount();
    const ledgers = page.getByRole("navigation", { name: "Money's ledgers" });
    await expect
      .element(ledgers.getByRole("button", { name: "Overview" }))
      .toHaveAttribute("aria-pressed", "true");
    const tab = async (name: string, next: unknown) => {
      host.opened = [];
      await userEvent.click(ledgers.getByRole("button", { name, exact: true }));
      expect(host.opened[0]).toEqual({ place: "money", next });
      await back();
    };
    await tab("Invoices", { list: "invoices" });
    await tab("Expenses", { list: "expenses" });
    await tab("Bills", { list: "expenses" });
    expect(page.getByRole("button", { name: /^Reports/ }).elements()).toHaveLength(1);
    await page.viewport(320, 844);
    const nav = ledgers.element();
    expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth);
    await tab("Reports", { money: "more" });
  });

  it("holds set-up behind the gear beside Money's title: the statement upload is one click into the chat", async () => {
    setup({ agent: true });
    await page.viewport(1280, 900);
    await using _screen = await mount();
    await userEvent.click(page.getByRole("button", { name: "Money set-up" }));
    await userEvent.click(page.getByRole("menuitem", { name: AVALON_BANK.upload }));
    expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
    // Reports keeps to the reports: no set-up rows under it.
    await userEvent.click(page.getByRole("button", { name: /^Reports$/ }));
    await expect.element(page.getByRole("heading", { name: "Reports" })).toBeVisible();
    // No dates due in the next 30 days, but the agenda still has earlier months.
    await expect.element(page.getByRole("button", { name: "All dates" })).toBeVisible();
    expect(page.getByText("Set-up", { exact: true }).elements()).toHaveLength(0);
    expect(
      page.getByRole("button", { name: new RegExp(`^${AVALON_BANK.upload}`) }).elements(),
    ).toHaveLength(0);
  });
});

describe("a Money page's address", () => {
  it("tells a reader the host refuses nothing it carries: no partner's name, only Money's refusal", async () => {
    setup({ cash: { _tag: "refused" }, summaryRefused: true });
    await page.viewport(1280, 900);
    // An older address held the partner's name after the figure's id.
    await using screen = await mount({
      money: "entries",
      figure: '["partners.owed","person","tidewater-ishan"]\nIshan Varde',
    });
    await expect.element(page.getByText("Money isn't on for you")).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Money", exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toContain("Ishan");
    expect(page.getByText(/behind this figure/).elements()).toHaveLength(0);
  });
});

describe("Money's row for one invoice", () => {
  it.each([
    [1440, 900],
    [390, 844],
  ])("at %s wide, opens that invoice over Money, and closing it comes back", async (w, h) => {
    setup({
      only: {
        recordId: "rec-405",
        key: AvalonRecordKey.make("INV-405"),
        title: "Retainer, November",
      },
    });
    await page.viewport(w, h);
    await using _screen = await mount();
    const row = page.getByRole("button", { name: /^Clients owe you Retainer, November/ });
    host.opened = [];
    await userEvent.click(row);
    expect(host.opened).toEqual([{ key: "INV-405" }]);
    const sheet = page.getByRole("region", { name: "Entry INV-405" });
    await expect.element(sheet).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Close entry" }));
    await expect.element(sheet).not.toBeInTheDocument();
    await expect.element(row).toBeVisible();
  });
});

describe("Money's Expenses row", () => {
  it("opens every expense, paid or not and from any month, and closes back to Money", async () => {
    setup();
    await page.viewport(390, 844);
    await using _screen = await mount();
    await userEvent.click(page.getByRole("button", { name: /^Reports$/ }));
    const row = page.getByRole("button", { name: /^Expenses ₹32,590 spent this month/ });
    host.opened = [];
    await userEvent.click(row);
    // The address carries the list, and the list opens with nothing narrowed.
    expect(host.opened).toEqual([
      { place: "money", next: { list: "expenses" } },
      AVALON_LIST_DEFAULT_FILTER,
    ]);
    await expect.element(page.getByText("Diesel for the Pune run")).toBeVisible();
    await expect.element(page.getByText("Warehouse rent")).toBeVisible();
    // Each row says which entry it is, in the rows layout too.
    await expect.element(page.getByText(/^EXP-7 · /)).toBeVisible();
    await back();
    expect(host.opened.at(-1)).toEqual({ place: "money", next: null });
  });
});

/** Opt-in variations; without them the fixture is the Space the first tests were written for. */
interface CollectionOptions {
  /** The setup actions show only before a balance is read (`when: "bankUnread"`). */
  readonly unread?: boolean;
  /** Only the setup actions: no balance, nothing owed, no Money actions. */
  readonly setupOnly?: boolean;
  readonly dueTitle?: string;
}

function CollectionSpace({
  alerts,
  statement,
  unread = false,
  setupOnly = false,
  dueTitle,
}: {
  readonly alerts: boolean;
  readonly statement: boolean;
} & CollectionOptions) {
  const when = unread ? { when: "bankUnread" as const } : {};
  const controls = {
    type: "container",
    id: "controls",
    title: "Reconcile",
    direction: "row",
    blocks: [
      {
        type: "slot",
        id: "upload",
        slot: "bankStatement",
        title: "Upload proof",
        hidden: !statement,
        ...when,
      },
      {
        type: "slot",
        id: "alerts",
        slot: "bankAlerts",
        title: "Connect alerts",
        hidden: !alerts,
        ...when,
      },
    ],
  } as const;
  const home: AvalonSpacePage = {
    id: "home",
    blocks: setupOnly
      ? [controls]
      : [
          { type: "slot", id: "balance", slot: "moneyBank", title: "Reserve" },
          controls,
          {
            type: "slot",
            id: "due",
            slot: "moneyOwed",
            ...(dueTitle === undefined ? {} : { title: dueTitle }),
          },
          { type: "slot", id: "quick", slot: "moneyActions" },
        ],
  };
  const view: AvalonSpaceView = {
    space: "collections",
    body: { name: "Collections", version: 1, pages: [home] },
    from: "mine",
    rev: 1,
    history: [],
    can: { add: [] },
    me: rhea,
    people: [],
    lists: [],
  };
  const kit = useKit(view, {} as Send, {
    ...target,
    openKey: null,
    onOpen: () => {},
    owner: null,
    onOwner: () => {},
  });
  return <SpaceBlocks page={home} kit={{ ...kit, param: undefined }} />;
}

describe("bank controls in a composed Space", () => {
  function collection(
    owner: boolean,
    alerts: boolean,
    statement: boolean,
    options: CollectionOptions = {},
  ) {
    const homeOrg = owner ? target.orgId : AvalonOrgId.make("other-company");
    const me = {
      personId: rhea,
      access: owner ? "owner" : "member",
      places: { clients: true, docs: true, money: true },
    } as AvalonAccessMeResult;
    return (
      <RegistryProvider
        initialValues={[
          Atom.initialValue(
            avalonClient.workRead.permissionStateAtom(target.environmentId),
            "granted" as const,
          ),
          // The live permission depends on both the signed-in session and its company role.
          Atom.initialValue(avalonDirectoryOrgsAtom(target.environmentId), [homeOrg]),
          ...(owner
            ? []
            : [
                Atom.initialValue(
                  avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, homeOrg),
                  AsyncResult.success({ ...me, access: "owner" as const }),
                  { skipInitialRun: true },
                ),
              ]),
          Atom.initialValue(
            environmentSession.sessionStateAtom(target.environmentId),
            AsyncResult.success<AuthSessionState>({
              authenticated: true,
              permissions: AuthStandardClientScopes,
              sessionMethod: "browser-session-cookie",
              auth: {
                policy: "loopback-browser",
                bootstrapMethods: [],
                sessionMethods: ["browser-session-cookie"],
                sessionCookieName: "test-session",
              },
            }),
            { skipInitialRun: true },
          ),
          Atom.initialValue(
            avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
            AsyncResult.success(me),
            { skipInitialRun: true },
          ),
        ]}
      >
        <CollectionSpace alerts={alerts} statement={statement} {...options} />
      </RegistryProvider>
    );
  }

  const setupMenu = async () => {
    await userEvent.click(page.getByRole("button", { name: "Money set-up" }));
    await expect.element(page.getByRole("menuitem", { name: "Exchange rates" })).toBeVisible();
    const items = page
      .getByRole("menuitem")
      .elements()
      .map((item) => item.textContent);
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("menuitem", { name: "Exchange rates" }))
      .not.toBeInTheDocument();
    return items;
  };

  it("can remove each setup action independently without losing the balance or the other action", async () => {
    setup({
      agent: true,
      cash: ready(cash([], { accounts: [], recent: [], bankKnown: { through: null } })),
    });
    await page.viewport(320, 844);
    await SpaceMoneyHome.load();
    await using screen = await render(collection(true, false, true));
    const reserve = page.getByRole("region", { name: "Reserve" });
    await expect.element(reserve.getByText("Not read yet")).toBeVisible();
    expect(reserve.getByRole("button").elements()).toHaveLength(0);
    expect(page.getByText("Connect alerts").elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Upload proof" }));
    expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
    await screen.rerender(collection(true, true, false));
    await expect.element(page.getByRole("button", { name: "Connect alerts" })).toBeVisible();
    expect(page.getByText("Upload proof").elements()).toHaveLength(0);
    expect(await setupMenu()).toEqual(["Exchange rates"]);
    await userEvent.click(page.getByRole("button", { name: "Connect alerts" }));
    expect(screen.router?.history.location.search).toContain("at=avalon-bank-senders");
  });

  it("moves setup placed until a balance is read into Money's set-up once one is, never past a removed or always-shown slot", async () => {
    const unread = ready(cash([], { accounts: [], recent: [], bankKnown: { through: null } }));
    setup({ agent: true, cash: unread });
    await page.viewport(1280, 900);
    await SpaceMoneyHome.load();
    {
      // Before a balance: the placed buttons, and set-up doesn't repeat them.
      await using _screen = await render(collection(true, true, true, { unread: true }));
      await expect.element(page.getByRole("button", { name: "Connect alerts" })).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Upload proof" })).toBeVisible();
      expect(await setupMenu()).toEqual(["Exchange rates"]);
    }
    setup({ agent: true });
    {
      // A balance arrived: the buttons leave, and set-up keeps both ways to manage the bank.
      await using _screen = await render(collection(true, true, true, { unread: true }));
      await expect.element(page.getByRole("region", { name: "Reserve" })).toBeVisible();
      expect(page.getByText("Connect alerts").elements()).toHaveLength(0);
      expect(page.getByText("Upload proof").elements()).toHaveLength(0);
      expect(await setupMenu()).toEqual([
        AVALON_BANK_SENDERS.title,
        AVALON_BANK.upload,
        "Exchange rates",
      ]);
      await userEvent.click(page.getByRole("button", { name: "Money set-up" }));
      await userEvent.click(page.getByRole("menuitem", { name: AVALON_BANK.upload }));
      expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
    }
    setup({ agent: true });
    {
      // A removed alerts slot stays removed.
      await using _screen = await render(collection(true, false, true, { unread: true }));
      await expect.element(page.getByRole("region", { name: "Reserve" })).toBeVisible();
      expect(await setupMenu()).toEqual([AVALON_BANK.upload, "Exchange rates"]);
    }
    setup({ agent: true });
    {
      // Always-shown slots keep their buttons, and set-up doesn't repeat them.
      await using _screen = await render(collection(true, true, true));
      await expect.element(page.getByRole("button", { name: "Connect alerts" })).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Upload proof" })).toBeVisible();
      expect(await setupMenu()).toEqual(["Exchange rates"]);
    }
  });

  it("keeps a setup-only Space usable while the balance is slow or fails", async () => {
    setup({ agent: true, cash: { _tag: "loading" } });
    await page.viewport(390, 844);
    await SpaceMoneyHome.load();
    {
      await using _screen = await render(
        collection(true, true, true, { unread: true, setupOnly: true }),
      );
      await expect.element(page.getByRole("status", { name: "Loading…" }).first()).toBeVisible();
    }
    setup({ agent: true, cash: { _tag: "failed", cause: null } });
    {
      await using _screen = await render(
        collection(true, true, true, { unread: true, setupOnly: true }),
      );
      await expect.element(page.getByRole("button", { name: "Connect alerts" })).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Upload proof" }));
      expect(host.asked).toEqual([AVALON_BANK.uploadMessage]);
      expect(page.getByText("Couldn't load Money.").elements()).toHaveLength(0);
    }
  });

  it("says a failed summary once and a slot's title once", async () => {
    setup({ agent: true, summaryFailed: true });
    await page.viewport(1280, 900);
    await SpaceMoneyHome.load();
    await using _screen = await render(collection(true, true, true, { dueTitle: "Due" }));
    await expect.element(page.getByText("Couldn't load Money.")).toBeVisible();
    expect(page.getByText("Couldn't load Money.").elements()).toHaveLength(1);
    expect(page.getByRole("heading", { name: "Due" }).elements()).toHaveLength(1);
    expect(page.getByText("Clients owe you").elements()).toHaveLength(0);
  });

  it("keeps shared amounts but never reads bank data for a teammate, even under an owner environment", async () => {
    setup({ agent: true });
    await page.viewport(1280, 900);
    await SpaceMoneyHome.load();
    await using _screen = await render(collection(false, true, true));
    await expect.element(page.getByText("Clients owe you")).toBeVisible();
    expect(page.getByText("Reserve").elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Money set-up" }).elements()).toHaveLength(0);
    expect(page.getByText("Upload proof").elements()).toHaveLength(0);
    expect(page.getByText("Connect alerts").elements()).toHaveLength(0);
    expect(host.cashOn).not.toContain(true);
  });
});

describe("customized Money Space and secondary orgs", () => {
  const mountHome = (options: {
    readonly orgId?: AvalonOrgId;
    readonly parts?: ReadonlyArray<AvalonMoneyBlock>;
    readonly onRefresh?: () => void;
  }) => {
    const orgId = options.orgId ?? target.orgId;
    const teamMe = host.teamAccess.get(orgId);
    const initialValues = [
      Atom.initialValue(avalonDirectoryOrgsAtom(target.environmentId), host.directoryOrgs),
      ...(teamMe === undefined
        ? []
        : [
            Atom.initialValue(
              avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, orgId),
              AsyncResult.success(teamMe),
            ),
          ]),
    ];
    return render(
      <RegistryProvider initialValues={initialValues}>
        <div className="flex h-dvh flex-col">
          <AvalonMoneyHome
            environmentId={target.environmentId}
            orgId={orgId}
            stale={false}
            names={names()}
            parts={options.parts ?? AVALON_MONEY_BLOCKS}
            lists={{
              state: { _tag: "ready", value: { lists: [expenses, invoices] }, stale: false },
              refresh: () => {},
            }}
            onOpenList={() => {}}
            onOpenKey={() => {}}
            onOpenPage={() => {}}
            onDates={() => {}}
            {...(options.onRefresh === undefined ? {} : { onRefresh: options.onRefresh })}
            scroll={{ remember: () => {}, take: () => null }}
          />
        </div>
      </RegistryProvider>,
    );
  };

  it("uses the secondary org's access rather than the primary org's ownerLevel", async () => {
    const secondary = AvalonOrgId.make("harbour-branch");
    setup({
      ownerLevel: true,
      directoryOrgs: [target.orgId],
      teamAccess: new Map([
        [
          secondary,
          {
            personId: rhea,
            access: "member",
            places: { clients: true, docs: true, money: true },
          } as AvalonAccessMeResult,
        ],
      ]),
    });
    await page.viewport(1280, 900);
    {
      await using screen = await mountHome({ orgId: secondary });
      await expect.element(page.getByText("Clients owe you")).toBeVisible();
      await expect
        .element(page.getByText("Figures shared with you and from your projects."))
        .toBeVisible();
      expect(screen.container.textContent).not.toContain("In the bank");
      expect(screen.container.textContent).not.toContain("Ishan Varde is owed");
      expect(screen.container.textContent).not.toContain("Next 30 days");
      expect(host.cashOn).not.toContain(true);
      expect(host.outlookOn).not.toContain(true);
    }

    setup({
      ownerLevel: false,
      reach: { money: true, clients: true },
      directoryOrgs: [target.orgId],
      teamAccess: new Map([
        [
          secondary,
          {
            personId: rhea,
            access: "co_owner",
            places: { clients: true, docs: true, money: true },
          } as AvalonAccessMeResult,
        ],
      ]),
    });
    {
      await using _screen = await mountHome({ orgId: secondary });
      await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
      await expect.element(page.getByText("Ishan Varde is owed")).toBeVisible();
      await expect.element(page.getByText("Next 30 days")).toBeVisible();
      expect(host.cashOn).toContain(true);
      expect(host.outlookOn).toContain(true);
    }
  });

  it("keeps Retry visible when Owed is hidden and the summary fails", async () => {
    let extraRefreshes = 0;
    setup({ summaryFailed: true });
    await page.viewport(1280, 900);
    await using screen = await mountHome({
      parts: ["bank", "folds"],
      onRefresh: () => {
        extraRefreshes += 1;
      },
    });
    await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
    await expect.element(page.getByText("Couldn't load Money.")).toBeVisible();
    expect(screen.container.textContent).not.toContain("Owed");
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(host.summaryRefreshes).toBe(1);
    expect(extraRefreshes).toBe(1);
  });

  it("hides the empty right column at wide widths so left blocks take full width", async () => {
    const assertRightHidden = (container: HTMLElement) => {
      const slot = container.querySelector("[data-avalon-money-slot]") as HTMLElement;
      const leftColumn = slot.parentElement as HTMLElement;
      const row = leftColumn.parentElement as HTMLElement;
      const rightColumn = row.children[1] as HTMLElement;
      expect(getComputedStyle(rightColumn).display).toBe("none");
      expect(leftColumn.getBoundingClientRect().width).toBeCloseTo(
        row.getBoundingClientRect().width,
        0,
      );
    };
    setup();
    await page.viewport(1280, 900);
    {
      await using screen = await mountHome({ parts: ["ledgers", "owed", "look"] });
      await expect.element(page.getByText("Clients owe you")).toBeVisible();
      assertRightHidden(screen.container);
    }
    setup({ ownerLevel: false, reach: { money: true, clients: true } });
    {
      await using screen = await mountHome({ parts: ["owed", "bank", "recent", "partners"] });
      await expect.element(page.getByText("Clients owe you")).toBeVisible();
      assertRightHidden(screen.container);
    }
  });

  it("shows partial loading only when summary-backed sections are waiting with Owed hidden", async () => {
    setup({ summaryLoading: true });
    await page.viewport(1280, 900);
    {
      await using _screen = await mountHome({ parts: ["bank", "folds"] });
      await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
      await expect.element(page.getByRole("status", { name: "Loading…" })).toBeVisible();
    }
    setup({ summaryLoading: true });
    {
      await using _screen = await mountHome({ parts: ["bank", "recent"] });
      await expect.element(bank().getByText("₹4,82,310.50")).toBeVisible();
      expect(page.getByRole("status", { name: "Loading…" }).elements()).toHaveLength(0);
    }
  });
});

it.each([390, 1280])(
  "stops reading the covered Money home when a list opens at %i px",
  async (width) => {
    setup();
    await page.viewport(width, 844);
    await using _screen = await mount();
    await userEvent.click(page.getByRole("button", { name: /^Clients owe you/ }));
    await expect
      .element(page.getByRole("heading", { name: "Invoices", exact: true, level: 1 }))
      .toBeVisible();
    expect(host.moneyListsOn).toBe(false);
    await back();
    await expect.element(bank()).toBeVisible();
    expect(host.moneyListsOn).toBe(true);
    if (width === 390) {
      await userEvent.click(page.getByRole("button", { name: /^NEFT to I VARDE/ }));
      await expect.element(page.getByRole("region", { name: "Entry BT-8" })).toBeVisible();
      expect(host.moneyListsOn).toBe(false);
      await userEvent.click(page.getByRole("button", { name: "Close entry" }));
      await expect.element(bank()).toBeVisible();
      expect(host.moneyListsOn).toBe(true);
    }
  },
);
