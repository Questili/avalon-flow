import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import { avalonSearchHitRecord } from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonRecordSpaceReached } from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import {
  avalonPrimaryLayout,
  type AvalonNavigationSpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonClientsTab } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonWorkEntryKind } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  type AvalonAgentId,
  type AvalonMessageLinkTarget,
  AvalonRecordKey,
} from "@t3tools/contracts";

import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonDealAddress,
  avalonPlaceNamed,
  avalonPlaceOfRecord,
  avalonPlaceOfWork,
  avalonRecordOf,
  avalonSpaceOwnerOf,
  avalonSpaceOwnerParam,
  validateAvalonAgentSearch,
  validateAvalonPlaceSearch,
  type AvalonAgentSearch,
  type AvalonInvalidLink,
  type AvalonMoneyPageName,
  type AvalonMoneyWhere,
  type AvalonPlace,
  type AvalonPlaceDialog,
  type AvalonPlaceSearch,
  type AvalonRecordWhere,
} from "./avalonPlaceSearch";

export {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonDealAddress,
  avalonPlaceNamed,
  avalonPlaceOfRecord,
  avalonPlaceOfWork,
  avalonRecordOf,
  avalonSpaceOwnerOf,
  avalonSpaceOwnerParam,
  validateAvalonAgentSearch,
  validateAvalonPlaceSearch,
  type AvalonAgentSearch,
  type AvalonInvalidLink,
  type AvalonMoneyPageName,
  type AvalonMoneyWhere,
  type AvalonPlace,
  type AvalonPlaceDialog,
  type AvalonPlaceSearch,
  type AvalonRecordWhere,
};

/** A home redirect replaces history: wait for access (undefined) or keep the older host's page (null). */
export function avalonPlaceHome(
  spaces: readonly AvalonNavigationSpace[] | null,
  place: AvalonPlace,
  tab: AvalonClientsTab,
  seesClients: boolean | null,
) {
  if (!spaces) return undefined;
  if (place === "clients") {
    const projects = spaces.some((space) => space.id === "projects" && !space.archived);
    if (projects && (tab === "projects" || seesClients === false)) return "projects";
    if (seesClients === null && (projects || avalonPrimaryLayout(spaces, place))) return undefined;
  }
  return avalonPrimaryLayout(spaces, place, seesClients === true) ? place : null;
}

export const AVALON_ENGINE_PATH = "/avalon/$environmentId/$orgId/engine/$space";
type AvalonRecordLink = Omit<Extract<AvalonMessageLinkTarget, { readonly _tag: "record" }>, "_tag">;
type AvalonRecordKind = Exclude<AvalonRecordLink["kind"], "record">;

/** Where a record named in a chat opens: in its Space, else where its kind lives; null for a hidden one. */
export function avalonChatRecordPlace({ key, kind, space }: AvalonRecordLink) {
  if (space !== undefined)
    return {
      to: AVALON_ENGINE_PATH,
      params: { space },
      search: { record: key },
    } as const;
  return kind === "record"
    ? null
    : { ...avalonRecordPlace({ kind, key: AvalonRecordKey.make(key) }), params: {} };
}

/**
 * The page and search that open a record, from a message link, a notice or a search hit alike.
 * A deal's address under Clients forwards to its page in Prospects (`avalonDealAddress`).
 */
export function avalonRecordPlace(to: {
  readonly kind: AvalonRecordKind;
  readonly key: AvalonRecordKey;
}) {
  if ((to.kind === "entry" || to.kind === "task") && avalonIsDealKey(to.key))
    return { to: AVALON_PLACE_PATH.clients, search: { task: to.key } };
  switch (to.kind) {
    case "client":
      return { to: AVALON_PLACE_PATH.clients, search: { client: to.key } };
    case "project":
      return { to: AVALON_PLACE_PATH.clients, search: { project: to.key } };
    case "doc":
      return { to: AVALON_PLACE_PATH.files, search: { doc: to.key } };
    case "entry":
      return { to: AVALON_PLACE_PATH.money, search: { task: to.key } };
    case "task":
      return { to: AVALON_PLACE_PATH.tasks, search: { task: to.key } };
  }
}

/**
 * Where an old address naming one task, client or project lands now: that record open in its
 * Space, beside the Space's own list. Undefined while access is unknown; null keeps the address,
 * as with no such Space, Clients unseen or turned off, or more than one thing open.
 */
export function avalonSpaceRecordAddress(
  search: AvalonPlaceSearch,
  spaces: readonly AvalonNavigationSpace[] | null,
  seesClients: boolean | null,
  clientsOff: boolean,
) {
  if (search.open !== undefined || search.invalidLink !== undefined) return null;
  const record = avalonRecordOf(search);
  const task = search.task;
  const want =
    record === null && task !== undefined && avalonWorkEntryKind(task).noun === "task"
      ? { space: "tasks", page: "task", open: task }
      : record === null || task !== undefined || clientsOff
        ? null
        : "party" in record
          ? { space: "clients", page: "client", open: record.party }
          : "project" in record
            ? { space: "projects", page: "project", open: record.project }
            : null;
  return want === null ? null : avalonRecordSpaceReached(want, spaces, seesClients);
}

/** Where a search hit opens, at the doc section found; null for memory, which opens in Settings. */
export function avalonSearchHitPlace(
  hit: Parameters<typeof avalonSearchHitRecord<AvalonRecordKey>>[0],
) {
  const record = avalonSearchHitRecord(hit);
  if (record === null) return null;
  const place = avalonRecordPlace(record);
  return place.to === AVALON_PLACE_PATH.files && record.section !== null
    ? { ...place, search: { ...place.search, section: record.section } }
    : place;
}

/** The address with an agent's page open over it; Settings closes as it opens. */
export const withAvalonAgentPage = <T extends object>(search: T, agent: AvalonAgentId) => {
  const { settings: _closed, ...rest } = search as T & { readonly settings?: unknown };
  return { ...rest, agent };
};

export function avalonSearchOf(record: AvalonRecordWhere | null): AvalonPlaceSearch {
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
export const avalonFilesKept = (place: AvalonPlace, search: AvalonPlaceSearch): AvalonPlaceSearch =>
  place !== "files"
    ? {}
    : {
        ...(search.folder === undefined ? {} : { folder: search.folder }),
        ...(search.view === undefined ? {} : { view: search.view }),
      };

/** The address with a task open over what the place shows, or closed; nothing else changes. */
export function avalonTaskAddress(
  place: AvalonPlace,
  search: AvalonPlaceSearch,
  task: AvalonRecordKey | null,
) {
  return {
    to: AVALON_PLACE_PATH[place],
    search: {
      ...avalonSearchOf(avalonRecordOf(search)),
      ...(place === "clients" && search.tab !== undefined ? { tab: search.tab } : {}),
      ...avalonFilesKept(place, search),
      ...(task === null ? {} : { task }),
    },
  };
}
