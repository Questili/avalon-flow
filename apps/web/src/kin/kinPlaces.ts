import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { kinSearchHitRecord } from "@t3tools/client-runtime/kin/kinDocs";
import { kinRecordSpaceReached } from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import {
  kinPrimaryLayout,
  type KinNavigationSpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import type { KinClientsTab } from "@t3tools/client-runtime/kin/kinWorkClients";
import { kinWorkEntryKind } from "@t3tools/client-runtime/kin/kinWork";
import { type KinAgentId, type KinMessageLinkTarget, KinRecordKey } from "@t3tools/contracts";

import {
  KIN_PLACE_PATH,
  KIN_PROSPECTS_SPACE,
  KIN_SPACE_DEAL_PAGE,
  KIN_SPACE_PATH,
  kinDealAddress,
  kinPlaceNamed,
  kinPlaceOfRecord,
  kinPlaceOfWork,
  kinRecordOf,
  kinSpaceOwnerOf,
  kinSpaceOwnerParam,
  validateKinAgentSearch,
  validateKinPlaceSearch,
  type KinAgentSearch,
  type KinInvalidLink,
  type KinMoneyPageName,
  type KinMoneyWhere,
  type KinPlace,
  type KinPlaceDialog,
  type KinPlaceSearch,
  type KinRecordWhere,
} from "./kinPlaceSearch";

export {
  KIN_PLACE_PATH,
  KIN_PROSPECTS_SPACE,
  KIN_SPACE_DEAL_PAGE,
  KIN_SPACE_PATH,
  kinDealAddress,
  kinPlaceNamed,
  kinPlaceOfRecord,
  kinPlaceOfWork,
  kinRecordOf,
  kinSpaceOwnerOf,
  kinSpaceOwnerParam,
  validateKinAgentSearch,
  validateKinPlaceSearch,
  type KinAgentSearch,
  type KinInvalidLink,
  type KinMoneyPageName,
  type KinMoneyWhere,
  type KinPlace,
  type KinPlaceDialog,
  type KinPlaceSearch,
  type KinRecordWhere,
};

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

export const KIN_ENGINE_PATH = "/kin/$environmentId/$orgId/engine/$space";
type KinRecordLink = Omit<Extract<KinMessageLinkTarget, { readonly _tag: "record" }>, "_tag">;
type KinRecordKind = Exclude<KinRecordLink["kind"], "record">;

/** Where a record named in a chat opens: in its Space, else where its kind lives; null for a hidden one. */
export function kinChatRecordPlace({ key, kind, space }: KinRecordLink) {
  if (space !== undefined)
    return {
      to: KIN_ENGINE_PATH,
      params: { space },
      search: { record: key },
    } as const;
  return kind === "record"
    ? null
    : { ...kinRecordPlace({ kind, key: KinRecordKey.make(key) }), params: {} };
}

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
  return want === null ? null : kinRecordSpaceReached(want, spaces, seesClients);
}

/** Where a search hit opens, at the doc section found; null for memory, which opens in Settings. */
export function kinSearchHitPlace(hit: Parameters<typeof kinSearchHitRecord<KinRecordKey>>[0]) {
  const record = kinSearchHitRecord(hit);
  if (record === null) return null;
  const place = kinRecordPlace(record);
  return place.to === KIN_PLACE_PATH.files && record.section !== null
    ? { ...place, search: { ...place.search, section: record.section } }
    : place;
}

/** The address with an agent's page open over it; Settings closes as it opens. */
export const withKinAgentPage = <T extends object>(search: T, agent: KinAgentId) => {
  const { settings: _closed, ...rest } = search as T & { readonly settings?: unknown };
  return { ...rest, agent };
};

export function kinSearchOf(record: KinRecordWhere | null): KinPlaceSearch {
  if (record === null) return {};
  if ("file" in record) return { file: record.file };
  if ("party" in record) return { client: record.party };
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
