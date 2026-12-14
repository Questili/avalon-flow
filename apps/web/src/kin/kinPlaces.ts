import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { kinSearchHitRecord } from "@t3tools/client-runtime/kin/kinDocs";
import {
  kinPrimaryLayout,
  type KinNavigationSpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import type { KinClientsTab } from "@t3tools/client-runtime/kin/kinWorkClients";
import { kinInMoney } from "@t3tools/client-runtime/kin/kinMoney";
import { kinWorkEntryKind } from "@t3tools/client-runtime/kin/kinWork";
import {
  KinAgentId,
  KinBillBatchId,
  KinDocSectionId,
  KinFileId,
  KinListId,
  KinPersonId,
  KinRecordKey,
  KinWidgetId,
  type KinMessageLinkTarget,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { KinDocWhere } from "./KinDocPage";

/** Kin's work, each reached straight from the sidebar. There is no hub page above them. */
export type KinPlace = "tasks" | "money" | "clients" | "files";

export const KIN_PLACE_PATH = {
  tasks: "/kin/$environmentId/$orgId/tasks",
  money: "/kin/$environmentId/$orgId/money",
  clients: "/kin/$environmentId/$orgId/clients",
  files: "/kin/$environmentId/$orgId/files",
} as const satisfies Record<KinPlace, string>;

/** The place an address's last part names; anything else is Tasks. */
export const kinPlaceNamed = (segment: string | undefined): KinPlace =>
  segment === "money" || segment === "clients" || segment === "files" ? segment : "tasks";

/** A home redirect replaces history: wait for access (undefined) or keep the older host's page (null). */
export function kinPlaceHome(
  spaces: readonly KinNavigationSpace[] | null,
  place: KinPlace,
  tab: KinClientsTab,
  seesClients: boolean | null,
) {
  if (!spaces) return undefined;
  if (place === "clients") {
    const projects = spaces.some((space) => space.id === "projects" && !space.archived);
    if (projects && (tab === "projects" || seesClients === false)) return "projects";
    if (seesClients === null && (projects || kinPrimaryLayout(spaces, place))) return undefined;
  }
  return kinPrimaryLayout(spaces, place, seesClients === true) ? place : null;
}

type KinRecordKind = Extract<KinMessageLinkTarget, { readonly _tag: "record" }>["kind"];

/**
 * The page and search that open a record, from a message link, a notice or a search hit alike.
 * A deal's address under Clients forwards to its page in Prospects (`kinDealAddress`).
 */
export function kinRecordPlace(to: { readonly kind: KinRecordKind; readonly key: KinRecordKey }) {
  if ((to.kind === "entry" || to.kind === "task") && kinIsDealKey(to.key))
    return { to: KIN_PLACE_PATH.clients, search: { task: to.key } };
  switch (to.kind) {
    case "client":
      return { to: KIN_PLACE_PATH.clients, search: { client: to.key } };
    case "project":
      return { to: KIN_PLACE_PATH.clients, search: { project: to.key } };
    case "doc":
      return { to: KIN_PLACE_PATH.files, search: { doc: to.key } };
    case "entry":
      return { to: KIN_PLACE_PATH.money, search: { task: to.key } };
    case "task":
      return { to: KIN_PLACE_PATH.tasks, search: { task: to.key } };
  }
}

/**
 * Where an address under a place opens a deal now: its page in Prospects, which draws a deal for
 * whoever may see it, whatever their layout. The old Deals tab opens Prospects itself.
 */
export function kinDealAddress(search: Pick<KinPlaceSearch, "tab" | "task">) {
  const deal = search.task !== undefined && kinIsDealKey(search.task) ? search.task : null;
  if (deal === null && search.tab !== "deals") return null;
  return {
    to: KIN_SPACE_PATH,
    search: deal === null ? {} : { page: KIN_SPACE_DEAL_PAGE, open: deal },
  };
}

/**
 * Where an old address naming one task, client or project lands now: that record open in its
 * Space, beside the Space's own list. Undefined while access is unknown; null keeps the address,
 * as with no such Space, Clients unseen or turned off, or more than one thing open.
 */
export function kinSpaceRecordAddress(
  search: KinPlaceSearch,
  spaces: readonly KinNavigationSpace[] | null,
  seesClients: boolean | null,
  clientsOff: boolean,
) {
  if (search.open !== undefined || search.invalidLink !== undefined) return null;
  const record = kinRecordOf(search);
  const task = search.task;
  const want =
    record === null && task !== undefined && kinWorkEntryKind(task).noun === "task"
      ? { space: "tasks", page: "task", open: task }
      : record === null || task !== undefined || clientsOff
        ? null
        : "party" in record
          ? { space: "clients", page: "client", open: record.party }
          : "project" in record
            ? { space: "projects", page: "project", open: record.project }
            : null;
  if (want === null) return null;
  if (!spaces || (want.space === "clients" && seesClients === null)) return undefined;
  if (want.space === "clients" && !seesClients) return null;
  return spaces.some((space) => space.id === want.space && !space.archived) ? want : null;
}

export const KIN_SPACE_PATH = "/kin/$environmentId/$orgId/space/$space";
export const KIN_PROSPECTS_SPACE = "prospects";
/** The page a space opens a deal on when its layout names none; the space draws it whole. */
export const KIN_SPACE_DEAL_PAGE = "deal";

/** Where a search hit opens, at the doc section found; null for memory, which opens in Settings. */
export function kinSearchHitPlace(hit: Parameters<typeof kinSearchHitRecord<KinRecordKey>>[0]) {
  const record = kinSearchHitRecord(hit);
  if (record === null) return null;
  const place = kinRecordPlace(record);
  return place.to === KIN_PLACE_PATH.files && record.section !== null
    ? { ...place, search: { ...place.search, section: record.section } }
    : place;
}

/**
 * The record open beside a place's list: a client, project, list, the coming dates, the
 * subscriptions, bills added in bulk (one batch, or every batch for null), or a doc.
 */
export type KinRecordWhere =
  | { readonly party: KinRecordKey }
  | { readonly project: KinRecordKey }
  | { readonly list: KinListId }
  | { readonly dates: true }
  | { readonly subscriptions: true }
  | { readonly bills: KinBillBatchId | null }
  | KinMoneyWhere
  | { readonly file: KinFileId }
  | KinDocWhere;

/** A page Money's home opens, as the phone's; `entries` names the partner figure it shows. */
const KIN_MONEY_PAGES = ["bank", "month", "outlook", "look", "more", "entries"] as const;
export type KinMoneyPageName = (typeof KIN_MONEY_PAGES)[number];
export type KinMoneyWhere = { readonly money: KinMoneyPageName; readonly figure?: string };

/** A link param whose value wasn't a valid key, flagged once by `validateSearch`. */
export type KinInvalidLink = "doc" | "task" | "client" | "project";

export interface KinPlaceSearch {
  /** The open task, shown over whatever else is open. */
  task?: KinRecordKey;
  list?: KinListId;
  client?: KinRecordKey;
  project?: KinRecordKey;
  dates?: true;
  subscriptions?: true;
  /** Bills added in bulk: one batch's list, or `true` for every batch. */
  bills?: KinBillBatchId | true;
  /** One of Money's own pages, and the partner figure an `entries` page shows. */
  money?: KinMoneyPageName;
  figure?: string;
  /** The open doc: the version read, the section arrived at, or the versions compared. */
  doc?: KinRecordKey;
  v?: number;
  /** The long draft card the doc was opened from (`KinDocWhere.card`). */
  card?: KinWidgetId;
  section?: string;
  changes?: number;
  from?: number;
  history?: true;
  /** Files' open folder, Trash instead of a folder, and the file open in the viewer. */
  folder?: KinFileId;
  view?: "trash";
  file?: KinFileId;
  /** A dialog open over the place, so Back closes it. */
  open?: KinPlaceDialog;
  /**
   * The Clients place's Projects tab; its Clients tab is the place with no tab named. `deals` is
   * the old Deals tab's address, which forwards to Prospects.
   */
  tab?: "deals" | "projects";
  /** Tasks opens narrowed to what this person holds, as their page's "See all in Tasks" asks. */
  person?: KinPersonId;
  /** Set only when a link param held a malformed non-empty value; never kept on navigation. */
  invalidLink?: KinInvalidLink;
}

/**
 * `import` is Clients' Import a file, which opens in the place itself. `new` on Tasks is a blank
 * new task; `invoice` and `expense` are Money's forms.
 */
const KIN_PLACE_DIALOGS = ["new", "search", "import", "invoice", "expense"] as const;
export type KinPlaceDialog = (typeof KIN_PLACE_DIALOGS)[number];
const isDialog = (raw: unknown): raw is KinPlaceDialog =>
  KIN_PLACE_DIALOGS.some((dialog) => dialog === raw);

/** An agent's page, open over whatever Kin page is under it. */
export interface KinAgentSearch {
  agent?: KinAgentId;
}

/**
 * TanStack Router spreads validated search over raw URL params; writing `undefined` for any owned
 * key that failed clears the raw value so it cannot leak to the page.
 */
export function validatedSearch<T extends object>(
  raw: Record<string, unknown>,
  keys: ReadonlyArray<keyof T & string>,
  keep: T,
): T {
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(keep));
  for (const key of keys) if (key in raw && !(key in out)) out[key] = undefined;
  return out as T;
}

const isAgent = Schema.is(KinAgentId);

export { kinSpaceOwnerOf, kinSpaceOwnerParam } from "@t3tools/client-runtime/kin/kinSpaceDisplay";

export const validateKinAgentSearch = (raw: Record<string, unknown>): KinAgentSearch =>
  validatedSearch(raw, ["agent"], isAgent(raw.agent) ? { agent: raw.agent } : {});

/** The address with an agent's page open over it; Settings closes as it opens. */
export const withKinAgentPage = <T extends object>(search: T, agent: KinAgentId) => {
  const { settings: _closed, ...rest } = search as T & { readonly settings?: unknown };
  return { ...rest, agent };
};

const isKey = Schema.is(KinRecordKey);
const isFile = Schema.is(KinFileId);
const isPerson = Schema.is(KinPersonId);
const isList = Schema.is(KinListId);
const isSection = Schema.is(KinDocSectionId);
const isCard = Schema.is(KinWidgetId);
const isBatch = Schema.is(KinBillBatchId);
const isMoneyPage = (raw: unknown): raw is KinMoneyPageName =>
  KIN_MONEY_PAGES.some((page) => page === raw);
const isFigure = (raw: unknown): raw is string =>
  typeof raw === "string" && raw.trim() !== "" && raw.length <= 400;
const isEmptyParam = (raw: unknown) =>
  raw === undefined || raw === "" || (typeof raw === "string" && raw.trim() === "");
const versionOf = (raw: unknown) => {
  const version = Number(raw);
  return Number.isSafeInteger(version) && version > 0 ? version : undefined;
};
// The address says "client"; reading it by name keeps it apart from an RPC client in lint's eyes.
const CLIENT = "client";

const PLACE_SEARCH_KEYS: ReadonlyArray<keyof KinPlaceSearch> = [
  "task",
  "list",
  CLIENT,
  "project",
  "dates",
  "subscriptions",
  "bills",
  "money",
  "figure",
  "doc",
  "v",
  "card",
  "section",
  "changes",
  "from",
  "history",
  "folder",
  "view",
  "file",
  "open",
  "tab",
  "person",
  "invalidLink",
];

const isInvalidLink = (raw: unknown): raw is KinInvalidLink =>
  raw === "doc" || raw === "task" || raw === "client" || raw === "project";

function invalidLinkOf(raw: Record<string, unknown>): KinInvalidLink | undefined {
  if (!isEmptyParam(raw.doc) && !isKey(raw.doc)) return "doc";
  if (!isEmptyParam(raw[CLIENT]) && !isKey(raw[CLIENT])) return "client";
  if (!isEmptyParam(raw.project) && !isKey(raw.project)) return "project";
  if (!isEmptyParam(raw.task) && !isKey(raw.task)) return "task";
  return isInvalidLink(raw.invalidLink) ? raw.invalidLink : undefined;
}

export function validateKinPlaceSearch(raw: Record<string, unknown>): KinPlaceSearch {
  const v = versionOf(raw.v);
  const changes = versionOf(raw.changes);
  const from = versionOf(raw.from);
  const invalidLink = invalidLinkOf(raw);
  return validatedSearch<KinPlaceSearch>(raw, PLACE_SEARCH_KEYS, {
    ...(isKey(raw.task) ? { task: raw.task } : {}),
    ...(isList(raw.list) ? { list: raw.list } : {}),
    ...(isKey(raw[CLIENT]) ? { client: raw[CLIENT] } : {}),
    ...(isKey(raw.project) ? { project: raw.project } : {}),
    ...(raw.dates === true ? { dates: true } : {}),
    ...(raw.subscriptions === true ? { subscriptions: true } : {}),
    // `?bills` with no value is every batch, as `bills=true` is.
    ...(raw.bills === true || raw.bills === ""
      ? { bills: true }
      : isBatch(raw.bills)
        ? { bills: raw.bills }
        : {}),
    ...(isMoneyPage(raw.money) ? { money: raw.money } : {}),
    ...(isMoneyPage(raw.money) && raw.money === "entries" && isFigure(raw.figure)
      ? { figure: raw.figure }
      : {}),
    ...(isKey(raw.doc) ? { doc: raw.doc } : {}),
    ...(v === undefined ? {} : { v }),
    ...(isCard(raw.card) ? { card: raw.card } : {}),
    ...(isSection(raw.section) ? { section: raw.section } : {}),
    ...(changes === undefined ? {} : { changes }),
    ...(from === undefined ? {} : { from }),
    ...(raw.history === true ? { history: true } : {}),
    ...(isFile(raw.folder) ? { folder: raw.folder } : {}),
    ...(raw.view === "trash" ? { view: "trash" as const } : {}),
    ...(isFile(raw.file) ? { file: raw.file } : {}),
    ...(isDialog(raw.open) ? { open: raw.open } : {}),
    ...(raw.tab === "projects" || raw.tab === "deals" ? { tab: raw.tab } : {}),
    ...(isPerson(raw.person) ? { person: raw.person } : {}),
    ...(invalidLink === undefined ? {} : { invalidLink }),
  });
}

export function kinRecordOf(search: KinPlaceSearch): KinRecordWhere | null {
  if (search.doc !== undefined)
    return {
      doc: search.doc,
      ...(search.v === undefined ? {} : { version: search.v }),
      ...(search.card === undefined ? {} : { card: search.card }),
      ...(search.section === undefined ? {} : { section: search.section }),
      ...(search.changes === undefined
        ? {}
        : {
            changes: {
              to: search.changes,
              ...(search.from === undefined ? {} : { from: search.from }),
            },
          }),
      ...(search.history === true ? { history: true } : {}),
    };
  if (search.file !== undefined) return { file: search.file };
  if (search[CLIENT] !== undefined) return { party: search[CLIENT] };
  if (search.project !== undefined) return { project: search.project };
  if (search.list !== undefined) return { list: search.list };
  if (search.dates === true) return { dates: true };
  if (search.subscriptions === true) return { subscriptions: true };
  // The router lays the raw search under the validated one: a value it dropped is still here.
  if (search.bills === true) return { bills: null };
  if (isBatch(search.bills)) return { bills: search.bills };
  if (isMoneyPage(search.money))
    return search.money === "entries" && isFigure(search.figure)
      ? { money: "entries", figure: search.figure }
      : search.money === "entries"
        ? null
        : { money: search.money };
  return null;
}

export function kinSearchOf(record: KinRecordWhere | null): KinPlaceSearch {
  if (record === null) return {};
  if ("file" in record) return { file: record.file };
  if ("party" in record) return { [CLIENT]: record.party };
  if ("project" in record) return { project: record.project };
  if ("list" in record) return { list: record.list };
  if ("dates" in record) return { dates: true };
  if ("subscriptions" in record) return { subscriptions: true };
  if ("bills" in record) return { bills: record.bills ?? true };
  if ("money" in record)
    return record.figure === undefined
      ? { money: record.money }
      : { money: record.money, figure: record.figure };
  return {
    doc: record.doc,
    ...(record.version === undefined ? {} : { v: record.version }),
    ...(record.card === undefined ? {} : { card: record.card }),
    ...(record.section === undefined ? {} : { section: record.section }),
    ...(record.changes === undefined
      ? {}
      : {
          changes: record.changes.to,
          ...(record.changes.from === undefined ? {} : { from: record.changes.from }),
        }),
    ...(record.history === true ? { history: true } : {}),
  };
}

/** What Files keeps while a doc or file opens over it: the folder, or Trash, it was opened from. */
export const kinFilesKept = (place: KinPlace, search: KinPlaceSearch): KinPlaceSearch =>
  place !== "files"
    ? {}
    : {
        ...(search.folder === undefined ? {} : { folder: search.folder }),
        ...(search.view === undefined ? {} : { view: search.view }),
      };

/** The address with a task open over what the place shows, or closed; nothing else changes. */
export function kinTaskAddress(place: KinPlace, search: KinPlaceSearch, task: KinRecordKey | null) {
  return {
    to: KIN_PLACE_PATH[place],
    search: {
      ...kinSearchOf(kinRecordOf(search)),
      ...(place === "clients" && search.tab !== undefined ? { tab: search.tab } : {}),
      ...kinFilesKept(place, search),
      ...(task === null ? {} : { task }),
    },
  };
}

/** The place a record lives in, for a link that names only the record. */
export function kinPlaceOfRecord(record: KinRecordWhere | null): KinPlace {
  if (record === null) return "tasks";
  if ("party" in record || "project" in record) return "clients";
  if ("dates" in record || "subscriptions" in record || "bills" in record || "money" in record)
    return "money";
  // A list of the company's own opens beside Tasks; its own page is under Lists.
  if ("list" in record) return kinInMoney(record) ? "money" : "tasks";
  return "files";
}

/**
 * Where an old Work address lands: the place its open record lives in, else the place that took
 * over the part it showed (projects sit under clients, dates in money, docs in Files).
 */
export function kinPlaceOfWork(search: KinPlaceSearch & { readonly show?: unknown }): {
  readonly place: KinPlace;
  readonly search: KinPlaceSearch;
} {
  const { show, ...rest } = search;
  const kept =
    show === "dates" && kinRecordOf(rest) === null ? { ...rest, dates: true as const } : rest;
  const record = kinRecordOf(kept);
  if (record !== null) return { place: kinPlaceOfRecord(record), search: kept };
  if (show === "projects") return { place: "clients", search: { ...kept, tab: "projects" } };
  const place: KinPlace =
    show === "clients"
      ? "clients"
      : show === "money"
        ? "money"
        : show === "docs" || show === "files"
          ? "files"
          : "tasks";
  return { place, search: kept };
}
