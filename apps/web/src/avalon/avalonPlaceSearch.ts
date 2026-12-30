import {
  AvalonAgentId,
  AvalonDocSectionId,
  AvalonFileId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Schema from "effect/Schema";

import type { AvalonDocWhere } from "./AvalonDocPage";

export const AVALON_FILES_PATH = "/avalon/$environmentId/$orgId/files";
export const AVALON_ENGINE_PATH = "/avalon/$environmentId/$orgId/engine/$space";
/** Opens any record by its id, or by a key it had before, in the Space it lives in. */
export const AVALON_RECORD_PATH = "/avalon/$environmentId/$orgId/record/$record";

/** The scanned bills to check, under no Space: keeping one writes it into the company's Space. */
export const AVALON_BILLS_PATH = "/avalon/$environmentId/$orgId/bills";

/** What Files has open: a file, or a doc at a version, section or comparison. */
export type AvalonFilesOpen = { readonly file: AvalonFileId } | AvalonDocWhere;

export interface AvalonFilesSearch {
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
}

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
const isSection = Schema.is(AvalonDocSectionId);
const isCard = Schema.is(AvalonWidgetId);
const versionOf = (raw: unknown) => {
  const version = Number(raw);
  return Number.isSafeInteger(version) && version > 0 ? version : undefined;
};

export const validateAvalonAgentSearch = (raw: Record<string, unknown>): AvalonAgentSearch =>
  validatedSearch(raw, ["agent"], isAgent(raw.agent) ? { agent: raw.agent } : {});

const FILES_SEARCH_KEYS: ReadonlyArray<keyof AvalonFilesSearch> = [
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
];

export function validateAvalonFilesSearch(raw: Record<string, unknown>): AvalonFilesSearch {
  const v = versionOf(raw.v);
  const changes = versionOf(raw.changes);
  const from = versionOf(raw.from);
  return validatedSearch<AvalonFilesSearch>(raw, FILES_SEARCH_KEYS, {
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
  });
}

export function avalonFilesOpen(search: AvalonFilesSearch): AvalonFilesOpen | null {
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
  return search.file === undefined ? null : { file: search.file };
}

export function avalonFilesSearchOf(open: AvalonFilesOpen | null): AvalonFilesSearch {
  if (open === null) return {};
  if ("file" in open) return { file: open.file };
  return {
    doc: open.doc,
    ...(open.version === undefined ? {} : { v: open.version }),
    ...(open.card === undefined ? {} : { card: open.card }),
    ...(open.section === undefined ? {} : { section: open.section }),
    ...(open.changes === undefined
      ? {}
      : {
          changes: open.changes.to,
          ...(open.changes.from === undefined ? {} : { from: open.changes.from }),
        }),
    ...(open.history === true ? { history: true } : {}),
  };
}

/** Pages under a company that are gone. A bookmark or a sent link may still name one. */
export const AVALON_OLD_PAGES: ReadonlySet<string> = new Set([
  "bell",
  "clients",
  "list",
  "lists",
  "money",
  "numbers",
  "space",
  "tasks",
  "waiting",
  "work",
]);

/** Where an address of a page that is gone goes: the doc or record it named, else the company's home. */
export function avalonOldAddress(
  raw: Record<string, unknown>,
  params: { readonly environmentId: string; readonly orgId: string },
) {
  const { environmentId, orgId } = params;
  if (isKey(raw.doc) || isFile(raw.file))
    return {
      to: AVALON_FILES_PATH,
      params: { environmentId, orgId },
      search: validateAvalonFilesSearch(raw),
      replace: true,
    } as const;
  const record = ["task", "open", "client", "project"].map((name) => raw[name]).find(isKey);
  return record === undefined
    ? ({
        to: "/avalon/$environmentId/$orgId",
        params: { environmentId, orgId },
        replace: true,
      } as const)
    : ({
        to: AVALON_RECORD_PATH,
        params: { environmentId, orgId, record },
        replace: true,
      } as const);
}
