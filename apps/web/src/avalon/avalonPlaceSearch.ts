import {
  AvalonAgentId,
  AvalonBillBatchId,
  AvalonDocSectionId,
  AvalonFileId,
  AvalonListId,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonWidgetId,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { AvalonDocWhere } from "./AvalonDocPage";
import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_PATH,
  type AvalonPlace,
} from "./avalonPlacePaths";

export { AVALON_PLACE_PATH, AVALON_PROSPECTS_SPACE, AVALON_SPACE_PATH, type AvalonPlace };

/** The page a space opens a deal on when its layout names none; the space draws it whole. */
export const AVALON_SPACE_DEAL_PAGE = "deal";

/** The place an address's last part names; anything else is Tasks. */
export const avalonPlaceNamed = (segment: string | undefined): AvalonPlace =>
  segment === "money" || segment === "clients" || segment === "files" ? segment : "tasks";

export type AvalonRecordWhere =
  | { readonly party: AvalonRecordKey }
  | { readonly project: AvalonRecordKey }
  | { readonly list: AvalonListId }
  | { readonly dates: true }
  | { readonly subscriptions: true }
  | { readonly bills: AvalonBillBatchId | null }
  | AvalonMoneyWhere
  | { readonly file: AvalonFileId }
  | AvalonDocWhere;

const AVALON_MONEY_PAGES = ["bank", "month", "outlook", "look", "more", "entries"] as const;
export type AvalonMoneyPageName = (typeof AVALON_MONEY_PAGES)[number];
export type AvalonMoneyWhere = { readonly money: AvalonMoneyPageName; readonly figure?: string };
export type AvalonInvalidLink = "doc" | "task" | "client" | "project";

export interface AvalonPlaceSearch {
  task?: AvalonRecordKey;
  list?: AvalonListId;
  client?: AvalonRecordKey;
  project?: AvalonRecordKey;
  dates?: true;
  subscriptions?: true;
  bills?: AvalonBillBatchId | true;
  money?: AvalonMoneyPageName;
  figure?: string;
  doc?: AvalonRecordKey;
  v?: number;
  card?: AvalonWidgetId;
  section?: string;
  changes?: number;
  from?: number;
  history?: true;
  folder?: AvalonFileId;
  view?: "trash";
  file?: AvalonFileId;
  open?: AvalonPlaceDialog;
  tab?: "deals" | "projects";
  person?: AvalonPersonId;
  invalidLink?: AvalonInvalidLink;
}

const AVALON_PLACE_DIALOGS = ["new", "search", "import", "invoice", "expense"] as const;
export type AvalonPlaceDialog = (typeof AVALON_PLACE_DIALOGS)[number];
const isDialog = (raw: unknown): raw is AvalonPlaceDialog =>
  AVALON_PLACE_DIALOGS.some((dialog) => dialog === raw);

export interface AvalonAgentSearch {
  agent?: AvalonAgentId;
}

export function validatedSearch<T extends object>(
  raw: Record<string, unknown>,
  keys: ReadonlyArray<keyof T & string>,
  keep: T,
): T {
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(keep));
  for (const key of keys) if (key in raw && !(key in out)) out[key] = undefined;
  return out as T;
}

const isAgent = Schema.is(AvalonAgentId);
const isKey = Schema.is(AvalonRecordKey);
const isFile = Schema.is(AvalonFileId);
const isPerson = Schema.is(AvalonPersonId);
const isList = Schema.is(AvalonListId);
const isSection = Schema.is(AvalonDocSectionId);
const isCard = Schema.is(AvalonWidgetId);
const isBatch = Schema.is(AvalonBillBatchId);
const isMoneyPage = (raw: unknown): raw is AvalonMoneyPageName =>
  AVALON_MONEY_PAGES.some((page) => page === raw);
const isFigure = (raw: unknown): raw is string =>
  typeof raw === "string" && raw.trim() !== "" && raw.length <= 400;
const isEmptyParam = (raw: unknown) =>
  raw === undefined || raw === "" || (typeof raw === "string" && raw.trim() === "");
const versionOf = (raw: unknown) => {
  const version = Number(raw);
  return Number.isSafeInteger(version) && version > 0 ? version : undefined;
};
const CLIENT = "client";

export function avalonSpaceOwnerOf(raw: unknown): AvalonWorkPrincipal | null {
  if (typeof raw !== "string") return null;
  const at = raw.indexOf(":");
  if (at < 0) return null;
  const [tag, id] = [raw.slice(0, at), raw.slice(at + 1)];
  if (tag === "person" && isPerson(id)) return { _tag: "person", personId: id };
  if (tag === "agent" && isAgent(id)) return { _tag: "agent", agentId: id };
  return null;
}

export const avalonSpaceOwnerParam = (principal: AvalonWorkPrincipal): string =>
  principal._tag === "person" ? `person:${principal.personId}` : `agent:${principal.agentId}`;

export const validateAvalonAgentSearch = (raw: Record<string, unknown>): AvalonAgentSearch =>
  validatedSearch(raw, ["agent"], isAgent(raw.agent) ? { agent: raw.agent } : {});

const PLACE_SEARCH_KEYS: ReadonlyArray<keyof AvalonPlaceSearch> = [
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

const isInvalidLink = (raw: unknown): raw is AvalonInvalidLink =>
  raw === "doc" || raw === "task" || raw === "client" || raw === "project";

function invalidLinkOf(raw: Record<string, unknown>): AvalonInvalidLink | undefined {
  if (!isEmptyParam(raw.doc) && !isKey(raw.doc)) return "doc";
  if (!isEmptyParam(raw[CLIENT]) && !isKey(raw[CLIENT])) return "client";
  if (!isEmptyParam(raw.project) && !isKey(raw.project)) return "project";
  if (!isEmptyParam(raw.task) && !isKey(raw.task)) return "task";
  return isInvalidLink(raw.invalidLink) ? raw.invalidLink : undefined;
}

export function validateAvalonPlaceSearch(raw: Record<string, unknown>): AvalonPlaceSearch {
  const v = versionOf(raw.v);
  const changes = versionOf(raw.changes);
  const from = versionOf(raw.from);
  const invalidLink = invalidLinkOf(raw);
  return validatedSearch<AvalonPlaceSearch>(raw, PLACE_SEARCH_KEYS, {
    ...(isKey(raw.task) ? { task: raw.task } : {}),
    ...(isList(raw.list) ? { list: raw.list } : {}),
    ...(isKey(raw[CLIENT]) ? { client: raw[CLIENT] } : {}),
    ...(isKey(raw.project) ? { project: raw.project } : {}),
    ...(raw.dates === true ? { dates: true } : {}),
    ...(raw.subscriptions === true ? { subscriptions: true } : {}),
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

export function avalonDealAddress(search: Pick<AvalonPlaceSearch, "tab" | "task">) {
  const deal = search.task !== undefined && search.task.startsWith("DL-") ? search.task : null;
  if (deal === null && search.tab !== "deals") return null;
  return {
    to: AVALON_SPACE_PATH,
    search: deal === null ? {} : { page: AVALON_SPACE_DEAL_PAGE, open: deal },
  };
}

export function avalonRecordOf(search: AvalonPlaceSearch): AvalonRecordWhere | null {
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

export function avalonPlaceOfRecord(record: AvalonRecordWhere | null): AvalonPlace {
  if (record === null) return "tasks";
  if ("party" in record || "project" in record) return "clients";
  if ("dates" in record || "subscriptions" in record || "bills" in record || "money" in record)
    return "money";
  if ("list" in record)
    return record.list === "invoices" || record.list === "expenses" || record.list === "quotes"
      ? "money"
      : "tasks";
  return "files";
}

export function avalonPlaceOfWork(search: AvalonPlaceSearch & { readonly show?: unknown }): {
  readonly place: AvalonPlace;
  readonly search: AvalonPlaceSearch;
} {
  const { show, ...rest } = search;
  const kept =
    show === "dates" && avalonRecordOf(rest) === null ? { ...rest, dates: true as const } : rest;
  const record = avalonRecordOf(kept);
  if (record !== null) return { place: avalonPlaceOfRecord(record), search: kept };
  if (show === "projects") return { place: "clients", search: { ...kept, tab: "projects" } };
  const place: AvalonPlace =
    show === "clients"
      ? "clients"
      : show === "money"
        ? "money"
        : show === "docs" || show === "files"
          ? "files"
          : "tasks";
  return { place, search: kept };
}
