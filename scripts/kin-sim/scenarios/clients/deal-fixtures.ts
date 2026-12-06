import {
  KinOrgId,
  KinPersonId,
  KinRecordId,
  type KinDealNext,
  type KinDealNumbers,
  type KinDealPage,
  type KinDealRow,
  type KinDealsResult,
  type KinDealStage,
  type KinMoney,
  type KinRecord,
} from "@t3tools/contracts";
import { concern, dealKey, reply } from "./shared.ts";

export const date = "2026-11-15T12:00:00.000Z";
export const dealTitle = "Clinic welcome packs";
export const stepTitle = "Send paper samples";
export const promiseTitle = "Send the final paper specification";
export const quoteTitle = "Welcome pack print quote";
export const loss = "Their renovation moved to next spring.";
export const owner = { _tag: "person", personId: KinPersonId.make("kin-default-owner") } as const;
export const client = {
  recordId: KinRecordId.make("sim-lumen-grove"),
  key: "C-1",
  title: "Lumen Grove Clinics",
} as const;

export const stages = [
  { id: "new", name: "New" },
  { id: "in-talks", name: "In talks" },
  { id: "proposal", name: "Proposal" },
  { id: "deciding", name: "Deciding" },
] as const satisfies ReadonlyArray<KinDealStage>;

export const quote = {
  recordId: KinRecordId.make("sim-welcome-pack-quote"),
  key: "QT-1",
  title: quoteTitle,
  accepted: true,
} as const;

const value: KinMoney = { minor: 8_450_000, currency: "INR" };
export const alternateValue: KinMoney = { minor: 975_000, currency: "EUR" };

export const dealConcern = { label: concern, heard: "Can we try a thicker recycled paper?" };

export function step(index = 0): KinDealNext {
  return {
    key: `W-${650 + index}`,
    title: index === 0 ? stepTitle : `Sample follow-up ${index + 1}`,
    dueAt: null,
    dueAllDay: false,
    late: false,
  };
}

export function deal(index = 0, patch: Partial<KinDealRow> = {}): KinDealRow {
  return {
    recordId: KinRecordId.make(`sim-printed-welcome-pack-${index + 1}`),
    key: `DL-${501 + index}`,
    title: index === 0 ? dealTitle : `Clinic welcome packs, edition ${index + 1}`,
    state: "open",
    stage: stages[0].id,
    value,
    expectedAt: null,
    expectedAllDay: false,
    party: client,
    owner,
    sensitive: false,
    next: null,
    can: { edit: true, move: true, give: true, mark: true },
    rev: 1,
    createdAt: date,
    updatedAt: date,
    closedAt: null,
    ...patch,
  };
}

const total = (rows: ReadonlyArray<KinDealRow>) => {
  const currencies = new Map<string, number>();
  for (const { value } of rows) {
    if (value === undefined) continue;
    currencies.set(value.currency, (currencies.get(value.currency) ?? 0) + value.minor);
  }
  return {
    count: rows.length,
    values: [...currencies].map(([currency, minor]) => ({ currency, minor })),
  };
};

const none = { count: 0, values: [] };

export function dealList(
  rows: ReadonlyArray<KinDealRow>,
  summary: Partial<KinDealsResult> = {},
): KinDealsResult {
  const open = rows.filter((item) => item.state === "open");
  const heard = rows.filter((item) => item.concerns?.some(({ label }) => label === concern));
  const numbers: KinDealNumbers = {
    month: "2026-11",
    lastMonth: "2026-10",
    weekStart: "2026-11-16",
    open: total(open),
    stages: stages.map(({ id, name }) => ({
      name,
      ...total(open.filter((item) => item.stage === id)),
    })),
    wonThisMonth: total(rows.filter((item) => item.state === "won")),
    wonLastMonth: none,
    lostThisMonth: total(rows.filter((item) => item.state === "lost")),
    lostLastMonth: none,
    winRate: {
      won: rows.filter((item) => item.state === "won").length,
      decided: rows.length - open.length,
    },
    people: [{ owner, open: total(open), wonThisMonth: none, late: 0 }],
  };
  return {
    stages,
    deals: rows,
    open: total(open),
    more: 0,
    canCreate: true,
    seq: 100,
    asOf: date,
    ...(rows.length === 0 ? {} : { numbers }),
    concerns:
      heard.length === 0
        ? []
        : [
            {
              label: concern,
              deals: heard.length,
              open: heard.filter(({ state }) => state === "open").length,
              won: heard.filter(({ state }) => state === "won").length,
              lost: heard.filter(({ state }) => state === "lost").length,
            },
          ],
    ...summary,
  };
}

export const concerned = [
  deal(0, { next: step(), concerns: [dealConcern] }),
  deal(1, { next: step(1), stage: "in-talks", concerns: [dealConcern], value: alternateValue }),
];

export const listReply = (rows: ReadonlyArray<KinDealRow>, match?: unknown) =>
  reply("kin.work.deals", dealList(rows), match);

export function dealPage(patch: Partial<KinDealPage> = {}): KinDealPage {
  return {
    deal: deal(),
    stages,
    notes: "",
    changes: [],
    steps: [],
    quotes: [quote],
    promises: [],
    seq: 100,
    ...patch,
  };
}

export const pageReply = (patch: Partial<KinDealPage> = {}) =>
  reply("kin.work.deal", dealPage(patch), { key: dealKey });

export function promise(index = 0): KinRecord {
  return {
    orgId: KinOrgId.make("kin-default"),
    recordId: KinRecordId.make(`sim-deal-promise-${index + 1}`),
    key: `W-${800 + index}`,
    title: index === 0 ? promiseTitle : `Confirm print details for edition ${index + 1}`,
    state: "open",
    waitingOn: null,
    owner,
    category: "obligation",
    side: index % 2 === 0 ? "ours" : "theirs",
    dueAt: null,
    dueAllDay: false,
    late: false,
    confirmed: true,
    sensitive: false,
    working: false,
    pullRequest: null,
    rev: 1,
    createdAt: date,
    updatedAt: date,
    closedAt: null,
    party: client,
  };
}
