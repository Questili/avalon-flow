import {
  formatAvalonWhen,
  avalonWhenParts,
  type EnvironmentId,
  type AvalonBankSendersResult,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import {
  createAvalonQueryAtomFamily,
  createAvalonRpcCommand,
  type AvalonPermission,
} from "./avalonAccess.ts";
import type { avalonGuardedRead } from "./avalonClient.ts";
import { createAvalonRefreshTriggers } from "./avalonRefresh.ts";

type AvalonBankSenderRow = AvalonBankSendersResult["rows"][number];
type AvalonBankSenderState = AvalonBankSenderRow["state"];
export type AvalonBankSenderFieldId = "address" | "bankName" | "accounts";

export interface AvalonBankSenderDraft {
  readonly address: string;
  readonly bankName: string;
  readonly accounts: string;
}

interface AvalonBankSenderAddPayload {
  readonly orgId: AvalonOrgId;
  readonly address: string;
  readonly bankName: string;
  readonly accounts: readonly [string, ...Array<string>];
}

interface AvalonBankSenderWords {
  readonly zone?: string | undefined;
  readonly locale?: string | undefined;
}

export const AVALON_BANK_SENDER_METHODS = {
  list: "avalon.bankSenders.list",
  add: "avalon.bankSenders.add",
  remove: "avalon.bankSenders.remove",
  approve: "avalon.bankSenders.approve",
  decline: "avalon.bankSenders.decline",
} as const;

export type AvalonBankSenderDecision = "approve" | "decline";

const ADDRESS_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const ENDING_RE = /^\d{4}$/;
const MAX_ADDRESS_LEN = 254;
const MAX_BANK_NAME_LEN = 160;

const endingsPhrase = (endings: ReadonlyArray<string>) =>
  endings.length === 1
    ? `the account ending ${endings[0]}`
    : `the accounts ending ${endings.slice(0, -1).join(", ")} and ${endings[endings.length - 1]}`;

export const AVALON_BANK_SENDERS = {
  title: "Bank alert addresses",
  /** The heading once there are any, with how many. */
  titleCount: (count: number) => `Bank alert addresses · ${count}`,
  description: "Addresses whose bank alert emails Avalon Flow counts as Bank transactions.",
  loading: "Loading bank alert addresses",
  loadFailed: "Couldn't load bank alert addresses.",
  empty:
    "No bank alert addresses yet. Avalon Flow asks in chat when it notices a bank's alerts, or you can add one here.",
  add: "Add address",
  addTitle: "Add bank alert address",
  addDescription:
    "Alerts from this address about the account endings below become Bank transactions. Nothing is marked paid without a tap.",
  addSubmit: "Add address",
  addFailed: "Couldn't add this bank alert address.",
  countAgain: "Count alerts",
  remove: "Remove",
  removeTitle: (address: string) => `Remove ${address}?`,
  removeDetail: "What it already recorded stays; new alerts from it will not be counted.",
  removeConfirm: "Remove address",
  removeFailed: "Couldn't remove this bank alert address.",
  states: {
    approved: "Counting",
    waiting: "Waiting for the owner",
    declined: "Not counted",
  } satisfies Readonly<Record<AvalonBankSenderState, string>>,
  waitingForOwner: (ownerName: string | null, asked: boolean) => {
    const name = ownerName?.trim() || "the owner";
    return asked
      ? `Waiting for ${name} to answer in chat`
      : `Avalon Flow will ask ${name} about this address in chat`;
  },
  accounts: (endings: ReadonlyArray<string>) =>
    endings.length === 1 ? `Account ending ${endings[0]}` : `Accounts ending ${endings.join(", ")}`,
  recorded: (count: number) =>
    count === 1 ? "1 transaction recorded" : `${count} transactions recorded`,
  held: (count: number) => (count === 1 ? "1 mail held" : `${count} mails held`),
  approvedByOn: (by: string, date: string) => `Approved by ${by} on ${date}`,
  approvedBy: (by: string) => `Approved by ${by}`,
  approvedOn: (date: string) => `Approved on ${date}`,
  declinedByOn: (by: string, date: string) => `Declined by ${by} on ${date}`,
  declinedBy: (by: string) => `Declined by ${by}`,
  declinedOn: (date: string) => `Declined on ${date}`,
  firstSeen: (date: string) => `First seen ${date}`,
  addReplaces: (bankName: string, endings: ReadonlyArray<string>) =>
    `Avalon Flow already counts this address as ${bankName}'s for ${endingsPhrase(endings)}, and adding it here replaces that with the bank name and endings below.`,
  addWaiting: (ownerName: string | null, asked: boolean) => {
    const name = ownerName?.trim() || "the owner";
    return asked
      ? `This address is waiting for ${name}'s answer in chat, and adding it here counts its alerts now.`
      : `Avalon Flow will ask ${name} about this address in chat; adding it here counts its alerts now.`;
  },
  carriedOver: "Carried over from earlier alerts",
  addressLabel: "Alert email address",
  addressPlaceholder: "alerts@bank.example",
  addressHelp: "Match the exact From address on the bank's alert emails.",
  bankNameLabel: "Bank name",
  bankNamePlaceholder: "Bank name",
  bankNameHelp: "Use the bank name from Company details or your statements so alerts match them.",
  bankNameKnown: "Already entered",
  accountsLabel: "Account endings",
  accountsPlaceholder: "4821, 7310",
  accountsHelp: "One or more four-digit endings, separated by commas or spaces.",
  addressRequired: "Enter the bank's alert email address.",
  addressInvalid: "Enter a full email address with one @, like alerts@bank.example.",
  bankNameRequired: "Enter the bank's name.",
  bankNameTooLong: "Use 160 characters or fewer for the bank name.",
  accountsRequired: "Enter at least one four-digit account ending.",
  accountsInvalid: "Enter four-digit account endings only, like 4821 or 4821, 7310.",
} as const;

/** Approve and Decline on a waiting address, said the way Billing senders says them. */
export const AVALON_BANK_SENDER_DECIDE = {
  action: {
    approve: msg("Approve"),
    decline: msg("Decline"),
  } satisfies Readonly<Record<AvalonBankSenderDecision, string>>,
  approveTitle: (address: string) => msg`Count alerts from ${{ address }}?`,
  approveDetail: (bankName: string, endings: string) =>
    msg`Its alerts about ${{ bankName }} accounts ending ${{ endings }} become Bank transactions, held ones too. Nothing is marked paid without a tap.`,
  declineTitle: (address: string) => msg`Decline ${{ address }}?`,
  declineDetail: msg(
    "Avalon Flow won't count its alerts or ask about it again. Count alerts here adds it back at any time.",
  ),
  failed: {
    approve: msg("Couldn't approve this bank alert address."),
    decline: msg("Couldn't decline this bank alert address."),
  } satisfies Readonly<Record<AvalonBankSenderDecision, string>>,
} as const;

export const AVALON_BANK_SENDER_EMPTY_DRAFT: AvalonBankSenderDraft = {
  address: "",
  bankName: "",
  accounts: "",
};

/**
 * The address in pieces that each end after an `@` or a `.`, so a client breaks a long one only
 * there (never inside a domain label, which reads as a different domain) and never cuts it.
 */
export function avalonBankSenderAddressSegments(
  address: string,
): ReadonlyArray<{ readonly text: string; readonly start: number; readonly domain: boolean }> {
  const at = address.lastIndexOf("@");
  return [...address.matchAll(/[^@.]*[@.]|[^@.]+$/g)].map(({ 0: text, index: start }) => ({
    text,
    start,
    domain: start > at,
  }));
}

/**
 * A sentence with an address in it, in pieces a client lays out one beside the other: each word with
 * its space, and the address cut as `avalonBankSenderAddressSegments` cuts it. Null with no address.
 */
export function avalonAddressSentencePieces(text: string): ReadonlyArray<string> | null {
  if (!text.includes("@")) return null;
  return (text.match(/\S+\s*/g) ?? []).flatMap((word) => {
    if (!word.includes("@")) return [word];
    const segments = avalonBankSenderAddressSegments(word).map((segment) => segment.text);
    return segments.length === 0 ? [word] : segments;
  });
}

/** Unique bank names already entered by the company, Company details first, deduplicated by case. */
export function avalonBankSenderKnownBanks(input: {
  readonly companyBankName?: string | null | undefined;
  readonly rows?: ReadonlyArray<Pick<AvalonBankSenderRow, "bankName">> | undefined;
}): ReadonlyArray<string> {
  const seen = new Set<string>();
  const names: Array<string> = [];
  const take = (raw: string | null | undefined) => {
    const trimmed = raw?.trim() ?? "";
    if (trimmed === "") return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(trimmed);
  };
  take(input.companyBankName);
  for (const row of input.rows ?? []) take(row.bankName);
  return names;
}

/** Validates and normalizes the Add bank alert address form into the exact RPC payload. */
export function avalonBankSenderAddInput(
  orgId: AvalonOrgId,
  draft: AvalonBankSenderDraft,
):
  | { readonly ok: true; readonly input: AvalonBankSenderAddPayload }
  | {
      readonly ok: false;
      readonly problems: Readonly<Partial<Record<AvalonBankSenderFieldId, string>>>;
    } {
  const problems: Partial<Record<AvalonBankSenderFieldId, string>> = {};

  const address = draft.address.trim().toLowerCase();
  if (address === "") problems.address = AVALON_BANK_SENDERS.addressRequired;
  else if (address.length > MAX_ADDRESS_LEN || !ADDRESS_RE.test(address))
    problems.address = AVALON_BANK_SENDERS.addressInvalid;

  const bankName = draft.bankName.trim();
  if (bankName === "") problems.bankName = AVALON_BANK_SENDERS.bankNameRequired;
  else if (bankName.length > MAX_BANK_NAME_LEN)
    problems.bankName = AVALON_BANK_SENDERS.bankNameTooLong;

  const tokens = draft.accounts
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  let accounts: readonly [string, ...Array<string>] | null = null;
  if (tokens.length === 0) problems.accounts = AVALON_BANK_SENDERS.accountsRequired;
  else if (!tokens.every((token) => ENDING_RE.test(token)))
    problems.accounts = AVALON_BANK_SENDERS.accountsInvalid;
  else {
    const sorted = [...new Set(tokens)].sort();
    accounts = [sorted[0]!, ...sorted.slice(1)];
  }

  if (Object.keys(problems).length > 0 || accounts === null) return { ok: false, problems };
  return { ok: true, input: { orgId, address, bankName, accounts } };
}

/** What Add will do to an address already on the list, said before submit; null when it only adds. */
export function avalonBankSenderAddNotice(
  address: string,
  rows: ReadonlyArray<
    Pick<AvalonBankSenderRow, "address" | "bankName" | "state" | "accounts" | "askedInChat">
  >,
  ownerName: string | null,
): string | null {
  const typed = address.trim().toLowerCase();
  if (typed === "") return null;
  const row = rows.find((candidate) => candidate.address.toLowerCase() === typed);
  if (row === undefined) return null;
  if (row.state === "approved" && row.accounts.length > 0)
    return AVALON_BANK_SENDERS.addReplaces(row.bankName, row.accounts);
  if (row.state === "waiting")
    return AVALON_BANK_SENDERS.addWaiting(ownerName, row.askedInChat !== false);
  return null;
}

const zoneOf = (words: AvalonBankSenderWords) =>
  words.zone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;

function formatSenderDate(at: number, now: number, words: AvalonBankSenderWords): string {
  const zone = zoneOf(words);
  const style =
    avalonWhenParts(at, zone).year === avalonWhenParts(now, zone).year ? "date" : "dateYear";
  return formatAvalonWhen(at, style, { zone, locale: words.locale });
}

export interface AvalonBankSenderRowView {
  readonly address: string;
  readonly addressSegments: ReturnType<typeof avalonBankSenderAddressSegments>;
  readonly bankName: string;
  readonly state: AvalonBankSenderState;
  readonly stateLabel: string;
  readonly accounts: ReadonlyArray<string>;
  readonly accountsLine: string | null;
  readonly countsLine: string | null;
  readonly decidedLine: string | null;
  readonly waitingLine: string | null;
  /** Waiting, with the endings its alerts named, which Approve counts. */
  readonly canDecide: boolean;
  readonly canRemove: boolean;
  readonly canAddAgain: boolean;
}

/** Formats one bank alert address row for both web and phone Settings. */
export function avalonBankSenderRowView(
  row: AvalonBankSenderRow,
  options: {
    readonly ownerName: string | null;
    readonly now: number;
    readonly words?: AvalonBankSenderWords | undefined;
  },
): AvalonBankSenderRowView {
  const words = options.words ?? {};
  const accountsLine = row.accounts.length > 0 ? AVALON_BANK_SENDERS.accounts(row.accounts) : null;
  const counts = [
    ...(row.recordedCount > 0 ? [AVALON_BANK_SENDERS.recorded(row.recordedCount)] : []),
    ...(row.heldCount > 0 ? [AVALON_BANK_SENDERS.held(row.heldCount)] : []),
  ];
  const countsLine = counts.length > 0 ? counts.join(" · ") : null;

  const by = row.decidedBy?.trim() || null;
  const decidedDate =
    row.decidedAt === null ? null : formatSenderDate(row.decidedAt, options.now, words);
  const firstSeenDate =
    row.firstSeenAt === null ? null : formatSenderDate(row.firstSeenAt, options.now, words);

  let decidedLine: string | null = null;
  if (row.state === "approved") {
    if (by !== null && decidedDate !== null)
      decidedLine = AVALON_BANK_SENDERS.approvedByOn(by, decidedDate);
    else if (by !== null) decidedLine = AVALON_BANK_SENDERS.approvedBy(by);
    else if (decidedDate !== null) decidedLine = AVALON_BANK_SENDERS.approvedOn(decidedDate);
    else decidedLine = AVALON_BANK_SENDERS.carriedOver;
  } else if (row.state === "declined") {
    if (by !== null && decidedDate !== null)
      decidedLine = AVALON_BANK_SENDERS.declinedByOn(by, decidedDate);
    else if (by !== null) decidedLine = AVALON_BANK_SENDERS.declinedBy(by);
    else if (decidedDate !== null) decidedLine = AVALON_BANK_SENDERS.declinedOn(decidedDate);
  } else if (firstSeenDate !== null) {
    decidedLine = AVALON_BANK_SENDERS.firstSeen(firstSeenDate);
  }

  return {
    address: row.address,
    addressSegments: avalonBankSenderAddressSegments(row.address),
    bankName: row.bankName,
    state: row.state,
    stateLabel: AVALON_BANK_SENDERS.states[row.state],
    accounts: row.accounts,
    accountsLine,
    countsLine,
    decidedLine,
    waitingLine:
      row.state === "waiting"
        ? // An older server sends no flag: keep the words it was built with.
          AVALON_BANK_SENDERS.waitingForOwner(options.ownerName, row.askedInChat !== false)
        : null,
    // An older server sends a waiting address without its endings, so only chat can approve it.
    canDecide: row.state === "waiting" && row.accounts.length > 0,
    canRemove: row.state === "approved",
    canAddAgain: row.state === "declined",
  };
}

const STATE_ORDER: Readonly<Record<AvalonBankSenderState, number>> = {
  approved: 0,
  waiting: 1,
  declined: 2,
};

/** Orders Counting first, then Waiting for the owner, then Not counted, alphabetical within each. */
export function avalonBankSenderRows(
  rows: ReadonlyArray<AvalonBankSenderRow>,
  options: {
    readonly ownerName: string | null;
    readonly now: number;
    readonly words?: AvalonBankSenderWords | undefined;
  },
): ReadonlyArray<AvalonBankSenderRowView> {
  return [...rows]
    .sort(
      (a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.address.localeCompare(b.address),
    )
    .map((row) => avalonBankSenderRowView(row, options));
}

/** Section and action availability from the guarded commands' permission atoms. */
export function avalonBankSenderPermissions(input: {
  readonly list: AvalonPermission;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly canApprove?: boolean | undefined;
  readonly canDecline?: boolean | undefined;
}): {
  readonly visible: boolean;
  readonly canAdd: boolean;
  readonly canRemove: boolean;
  readonly canApprove: boolean;
  readonly canDecline: boolean;
} {
  if (input.list === "refused")
    return {
      visible: false,
      canAdd: false,
      canRemove: false,
      canApprove: false,
      canDecline: false,
    };
  const ready = input.list === "granted";
  return {
    visible: true,
    canAdd: ready && input.canAdd,
    canRemove: ready && input.canRemove,
    canApprove: ready && input.canApprove === true,
    canDecline: ready && input.canDecline === true,
  };
}

/** The guarded bank alert sender commands and cached list query for one app runtime. */
export function makeAvalonBankSenders<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof avalonGuardedRead,
) {
  const refreshOn = createAvalonRefreshTriggers(runtime);
  const bankSendersList = createAvalonRpcCommand(runtime, {
    label: "avalon:bank-senders:list",
    tag: AVALON_BANK_SENDER_METHODS.list,
  });
  const readList = guardedRead(bankSendersList);
  return {
    bankSendersList,
    bankSenders: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:bank-senders",
      execute: Effect.fn("AvalonClient.bankSenders")(function* (input: {
        readonly orgId: AvalonOrgId;
      }) {
        return yield* readList(input);
      }),
      staleTimeMs: 30_000,
      refreshTrigger: (target: {
        readonly environmentId: EnvironmentId;
        readonly input: { readonly orgId: AvalonOrgId };
      }) => refreshOn("company")(target),
    }),
    bankSendersAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:bank-senders:add",
      tag: AVALON_BANK_SENDER_METHODS.add,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:bank-senders:remove",
      tag: AVALON_BANK_SENDER_METHODS.remove,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersApprove: createAvalonRpcCommand(runtime, {
      label: "avalon:bank-senders:approve",
      tag: AVALON_BANK_SENDER_METHODS.approve,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
    bankSendersDecline: createAvalonRpcCommand(runtime, {
      label: "avalon:bank-senders:decline",
      tag: AVALON_BANK_SENDER_METHODS.decline,
      concurrency: {
        mode: "singleFlight",
        key: ({ input }) => `${input.orgId}:${input.address.trim().toLowerCase()}`,
      },
    }),
  };
}
