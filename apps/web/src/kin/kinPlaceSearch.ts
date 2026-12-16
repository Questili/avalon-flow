import {
  KinAgentId,
  KinBillBatchId,
  KinDocSectionId,
  KinFileId,
  KinListId,
  KinPersonId,
  KinRecordKey,
  KinWidgetId,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { KinDocWhere } from "./KinDocPage";
import {
  KIN_PLACE_PATH,
  KIN_PROSPECTS_SPACE,
  KIN_SPACE_PATH,
  type KinPlace,
} from "./kinPlacePaths";

export { KIN_PLACE_PATH, KIN_PROSPECTS_SPACE, KIN_SPACE_PATH, type KinPlace };

/** The page a space opens a deal on when its layout names none; the space draws it whole. */
export const KIN_SPACE_DEAL_PAGE = "deal";

/** The place an address's last part names; anything else is Tasks. */
export const kinPlaceNamed = (segment: string | undefined): KinPlace =>
  segment === "money" || segment === "clients" || segment === "files" ? segment : "tasks";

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

const KIN_MONEY_PAGES = ["bank", "month", "outlook", "look", "more", "entries"] as const;
export type KinMoneyPageName = (typeof KIN_MONEY_PAGES)[number];
export type KinMoneyWhere = { readonly money: KinMoneyPageName; readonly figure?: string };
export type KinInvalidLink = "doc" | "task" | "client" | "project";

export interface KinPlaceSearch {
  task?: KinRecordKey;
  list?: KinListId;
  client?: KinRecordKey;
  project?: KinRecordKey;
  dates?: true;
  subscriptions?: true;
  bills?: KinBillBatchId | true;
  money?: KinMoneyPageName;
  figure?: string;
  doc?: KinRecordKey;
  v?: number;
  card?: KinWidgetId;
  section?: string;
  changes?: number;
  from?: number;
  history?: true;
  folder?: KinFileId;
  view?: "trash";
  file?: KinFileId;
  open?: KinPlaceDialog;
  tab?: "deals" | "projects";
  person?: KinPersonId;
  invalidLink?: KinInvalidLink;
}

const KIN_PLACE_DIALOGS = ["new", "search", "import", "invoice", "expense"] as const;
export type KinPlaceDialog = (typeof KIN_PLACE_DIALOGS)[number];
const isDialog = (raw: unknown): raw is KinPlaceDialog =>
  KIN_PLACE_DIALOGS.some((dialog) => dialog === raw);

export interface KinAgentSearch {
  agent?: KinAgentId;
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

const isAgent = Schema.is(KinAgentId);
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
const CLIENT = "client";

export function kinSpaceOwnerOf(raw: unknown): KinWorkPrincipal | null {
  if (typeof raw !== "string") return null;
  const at = raw.indexOf(":");
  if (at < 0) return null;
  const [tag, id] = [raw.slice(0, at), raw.slice(at + 1)];
  if (tag === "person" && isPerson(id)) return { _tag: "person", personId: id };
  if (tag === "agent" && isAgent(id)) return { _tag: "agent", agentId: id };
  return null;
}

export const kinSpaceOwnerParam = (principal: KinWorkPrincipal): string =>
  principal._tag === "person" ? `person:${principal.personId}` : `agent:${principal.agentId}`;

export const validateKinAgentSearch = (raw: Record<string, unknown>): KinAgentSearch =>
  validatedSearch(raw, ["agent"], isAgent(raw.agent) ? { agent: raw.agent } : {});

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

export function kinDealAddress(search: Pick<KinPlaceSearch, "tab" | "task">) {
  const deal = search.task !== undefined && search.task.startsWith("DL-") ? search.task : null;
  if (deal === null && search.tab !== "deals") return null;
  return {
    to: KIN_SPACE_PATH,
    search: deal === null ? {} : { page: KIN_SPACE_DEAL_PAGE, open: deal },
  };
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

export function kinPlaceOfRecord(record: KinRecordWhere | null): KinPlace {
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
