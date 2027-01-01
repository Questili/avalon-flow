// oxlint-disable effecttsgo/global-date -- Pure view helpers format host times for React render, outside an Effect runtime.
/**
 * Files, one model for web and phone: what a row says, what a person may do with an item, and how
 * a change or a refusal reads. The host decides everything; this only words what it answered.
 */

import {
  AVALON_ATTACHMENT_TILE_EDGE,
  AVALON_ATTACHMENT_TILE_QUERY,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import {
  AVALON_FILES_ROUTE,
  type AvalonFileBy,
  type AvalonFileChange,
  type AvalonFileItem,
  type AvalonFilePlanId,
  type AvalonFilesChanged,
  type AvalonFilesChangeResult,
  type AvalonFilesListResult,
  type AvalonFilesReadersResult,
  type AvalonFileStep,
  type AvalonFilesWider,
} from "@t3tools/contracts/avalonFiles";
import { avalonWhenFormat } from "@t3tools/contracts/avalonWhen";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { squashAtomCommandFailure } from "../state/runtime.ts";
import { avalonFailure } from "./avalonAnswers.ts";
import { avalonDaysBetween } from "./avalonDays.ts";
import { avalonListed } from "./avalonList.ts";
import { avalonWorkName, type AvalonWhoNames } from "./avalonWork.ts";

export const AVALON_FILES_RECENT_LIMIT = 3;

export const AVALON_FILES_SORTS = ["nameAsc", "nameDesc", "newest", "oldest"] as const;
export type AvalonFilesSort = (typeof AVALON_FILES_SORTS)[number];
const displaySchema = Schema.fromJsonString(
  Schema.Struct({
    view: Schema.Literals(["list", "grid"]),
    sort: Schema.Literals(AVALON_FILES_SORTS),
  }),
);
export type AvalonFilesDisplay = typeof displaySchema.Type;
const decodeDisplay = Schema.decodeUnknownOption(displaySchema);
export const avalonFilesDisplay = (saved: string | null): AvalonFilesDisplay =>
  Option.getOrElse(decodeDisplay(saved), () => ({ view: "list", sort: "nameAsc" }) as const);

export function avalonFilesDisplayControls(
  current: AvalonFilesDisplay,
  save: (value: AvalonFilesDisplay) => void,
) {
  return {
    ...current,
    byDate: current.sort === "newest" || current.sort === "oldest",
    setView: (view: AvalonFilesDisplay["view"]) => save({ ...current, view }),
    setSort: (sort: AvalonFilesSort) => save({ ...current, sort }),
  };
}

export const AVALON_FILES = {
  title: msg("Files"),
  top: msg("Files"),
  recent: msg("Recent files"),
  gridView: msg("Grid view"),
  listView: msg("List view"),
  sortBy: msg("Sort by"),
  sortLabels: {
    nameAsc: msg("Name A–Z"),
    nameDesc: msg("Name Z–A"),
    newest: msg("Updated: newest"),
    oldest: msg("Updated: oldest"),
  } satisfies Record<AvalonFilesSort, string>,
  browse: msg({ context: "heading for browsing folders and files" })`Browse`,
  showMore: msg("Show more"),
  showLess: msg("Show less"),
  trash: msg("Trash"),
  search: msg("Search files by name"),
  searchNothing: msg("No files match that name."),
  searchFailed: msg("Couldn't search Files."),
  upload: msg("Upload"),
  newNote: msg("New note"),
  noteName: msg("Name"),
  noteText: msg("Write your note here"),
  noteSave: msg("Save"),
  noteUnnamed: msg("Give the note a name to save it."),
  noteEmpty: msg("Write something to save it."),
  noteNotSaved: msg("Your note wasn't saved. Everything you wrote is still here."),
  noteChange: msg("Change this"),
  noteOffline: msg("You're offline. Save it when the connection is back; your note stays here."),
  noteMoved: msg("This changed since you opened it. Copy your words, then open it again."),
  noteCopyText: msg("Copy text"),
  newFolder: msg("New folder"),
  newFolderName: msg("Folder name"),
  make: msg("Make folder"),
  open: msg({ context: "verb, opens a file or folder" })`Open`,
  download: msg("Download"),
  rename: msg("Rename"),
  renameTitle: msg("Rename"),
  renameSave: msg("Rename"),
  move: msg("Move to…"),
  moveHere: msg("Move here"),
  copy: msg("Make a copy"),
  copyHere: msg("Copy here"),
  toTrash: msg("Move to Trash"),
  restore: msg("Restore"),
  emptyTrash: msg("Empty Trash"),
  emptyTrashConfirm: msg("Delete for good"),
  cancel: msg("Cancel"),
  undo: msg("Undo"),
  emptyFolder: msg("This folder is empty"),
  emptyFolderDetail: msg("Write a note, upload files or drop them here, or make a folder."),
  emptyFolderReadOnly: msg("Nothing here yet."),
  emptyTrashView: msg("Trash is empty"),
  emptyTrashViewDetail: msg(
    "What you move to Trash stays here for 30 days, then it's deleted for good.",
  ),
  trashKept: msg("Items in Trash are deleted for good after 30 days."),
  loadFailed: msg("Couldn't open this folder"),
  trashLoadFailed: msg("Couldn't open Trash"),
  changeFailed: msg("That didn't change."),
  openFailed: msg("Couldn't open that file."),
  uploadFailed: msg("Couldn't upload that file."),
  uploadDropped: msg("Nothing was uploaded."),
  /** A picked photo or video whose own name the phone withheld, by when it was added. */
  photoName: (when: string) => msg`Photo ${{ when }}`,
  videoName: (when: string) => msg`Video ${{ when }}`,
  dropHere: msg("Drop to upload here"),
  uploading: msg("Uploading…"),
  uploaded: (done: number, total: number) => msg`${{ done }} of ${{ total }} uploaded`,
  folder: msg("Folder"),
  doc: msg("Document"),
  pdf: msg("PDF"),
  image: msg("Image"),
  sheet: msg("Spreadsheet"),
  audio: msg("Audio"),
  video: msg("Video"),
  file: msg("File"),
  name: msg("Name"),
  kind: msg("Kind"),
  size: msg("Size"),
  changed: msg("Changed"),
  ownersOnly: msg("Owners only"),
  ownersOnlyByFolder: msg("Its folder is owners only."),
  fromOutside: msg("From outside"),
  fromOutsideNote: msg("From outside the company. Open it only if you expected it."),
  savedAfterReading: (source: string) => msg`Saved after reading: ${{ source }}`,
  pickerTitle: msg("Move to"),
  pickerCopyTitle: msg("Copy to"),
  pickerEmpty: msg("No folders in here."),
  pickerSame: msg("It's already here."),
  pickerInside: msg("A folder can't go inside itself."),
  pickerUp: msg("Up one folder"),
  widerTitle: msg("More people would see this"),
  widen: msg("Let them see it"),
  widerLaterTitle: msg("More people could see this later"),
  widenLater: msg("Go ahead"),
  keepNarrow: msg("Keep it owners only"),
  newVersion: msg("Save as new version"),
  keepBoth: msg("Keep both"),
  againDetail: msg("You can bring the earlier version back later."),
  avalon: msg("Avalon Flow"),
  you: msg("You"),
  loading: msg("Loading Files"),
  searching: msg("Searching Files"),
  offline: {
    title: msg("You're offline"),
    detail: msg("Files come back when the connection does."),
  },
  add: msg("Add"),
  addFile: msg("Add a file"),
  addPhoto: msg("Add photos or videos"),
  takePhoto: msg("Take a photo"),
  share: msg("Share or save"),
  opening: msg("Opening…"),
  emptyFolderPhone: msg("Write a note, add a file or a photo, or make a folder."),
  history: msg("Versions"),
  historyDetail: msg("Who saved each version. Bring back any earlier one for 30 days."),
  historyEmpty: msg("No earlier versions."),
  historyFailed: msg("Couldn't read this file's versions."),
  versionFirst: msg("First version"),
  versionSaved: msg("Saved a new version"),
  versionNow: msg({ context: "the version a file is now" })`Current`,
  bringBack: msg("Bring this back"),
  broughtBack: msg("Brought the earlier version back"),
  versionGone: msg("Its copy is gone, so it can't come back"),
  back: msg({ context: "button, returns to the folder" })`Back`,
  viewerGone: {
    title: msg("This file isn't here any more"),
    detail: msg("It may have been deleted, or it isn't shared with you."),
  },
  folderGone: {
    title: msg("This folder isn't here any more"),
    detail: msg("It may have been deleted, or it isn't shared with you."),
  },
  closed: {
    title: msg("You can't open this"),
    detail: msg("It was deleted, or it isn't shared with you. An owner can share it."),
  },
  toFiles: msg("Go to Files"),
  tooLarge: msg("This file is too large to show here."),
  cantShow: msg("This file can't be shown here."),
  // oxlint-disable-next-line t3code/avalon-failure-words -- translated upload-row retry button label via msg
  retry: msg("Retry"),
  dismiss: msg("Dismiss"),
  whatWeSell: msg("What we sell"),
  whatWeSellUnwritten: msg("Not written yet"),
} as const;

/** A doc in Trash says where it went; `deleted` is who deleted it and when, when known. */
export const avalonDocInTrash = (deleted: string | null, resolve: M = mSource) =>
  deleted === null
    ? resolve(msg("This doc is in Trash. Restore it from Files › Trash."))
    : resolve(msg`${{ deleted }}. This doc is in Trash. Restore it from Files › Trash.`);

/** What the person reads for one action on one item; `files` says how this app opens a file. */
export function avalonFileActionLabel(
  action: AvalonFileAction,
  item: Pick<AvalonFileItem, "kind" | "doc">,
  files: "download" | "open",
  resolve: M = mSource,
): string {
  if (action !== "open")
    return resolve(
      {
        rename: AVALON_FILES.rename,
        move: AVALON_FILES.move,
        copy: AVALON_FILES.copy,
        trash: AVALON_FILES.toTrash,
        restore: AVALON_FILES.restore,
      }[action],
    );
  if (item.kind === "folder" || item.doc !== undefined || files === "open")
    return resolve(AVALON_FILES.open);
  return resolve(AVALON_FILES.download);
}

/**
 * The folders above one, as a bar's one line: past three, the middle goes, so the top and the
 * nearest two parents always show ("Files › … › Launch › Assets").
 */
export const avalonFilesTrail = (names: ReadonlyArray<string>) =>
  (names.length <= 3 ? names : [names[0], "…", ...names.slice(-2)]).join(" › ");

/** A search hit's folder, as a person reads it: "Files › Clients › Lumen Grove". */
export const avalonFilesWhere = (path: ReadonlyArray<AvalonFileStep>, resolve: M = mSource) =>
  avalonFilesCrumbs({ path }, resolve)
    .map((step) => step.name)
    .join(" › ");

/** How much of a name Rename selects at first: a file's name without its extension. */
export function avalonFilesStemEnd(name: string, kind: AvalonFileItem["kind"]): number {
  const dot = kind === "file" ? name.lastIndexOf(".") : -1;
  return dot > 0 ? dot : name.length;
}

/** One change as the host answered it: done with its Undo, a question first, or refused. */
export type AvalonFilesOutcome =
  | { readonly _tag: "done"; readonly text: string; readonly batchId: string | null }
  | {
      readonly _tag: "wider";
      readonly canKeepNarrow: boolean;
      readonly text: string;
      readonly gains: AvalonFilesWider["gains"];
      readonly planId: AvalonFilePlanId;
    }
  | { readonly _tag: "refused"; readonly text: string };

/** The host's question before it lets more people in, as every surface asks it. */
export const avalonFilesWiderOutcome = (
  wider: AvalonFilesWider,
  resolve: M = mSource,
): Extract<AvalonFilesOutcome, { readonly _tag: "wider" }> => ({
  _tag: "wider",
  canKeepNarrow: wider.canKeepNarrow !== false,
  text: wider.historyKept
    ? `${avalonFilesWiderText(wider.gains, resolve, wider.priced)} ${resolve(msg("Earlier versions stay private."))}`
    : avalonFilesWiderText(wider.gains, resolve, wider.priced),
  gains: wider.gains,
  planId: wider.planId,
});

/** `to` is the folder moved or copied into; Undo is offered on every change but Undo itself. */
export function avalonFilesOutcome(
  kind: AvalonFileChangeKind,
  answer: AsyncResult.AsyncResult<AvalonFilesChangeResult, unknown>,
  to: AvalonFileStep | null,
  resolve: M = mSource,
): AvalonFilesOutcome {
  if (!AsyncResult.isSuccess(answer))
    return {
      _tag: "refused",
      text: avalonFilesRefusal(
        AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
        resolve(AVALON_FILES.changeFailed),
      ),
    };
  const value = answer.value;
  if (value._tag === "wider") return avalonFilesWiderOutcome(value, resolve);
  const folder = to === null ? null : to.name === "" ? resolve(AVALON_FILES.top) : to.name;
  return {
    _tag: "done",
    text: avalonFilesChangedText(kind, value, folder, resolve),
    batchId: kind === "undo" || value.already === true ? null : value.batchId,
  };
}

/** The ⋯ button on a row, named for its item. */
export const avalonFileMoreLabel = (name: string, resolve: M = mSource) =>
  resolve(msg`More actions for ${{ name }}`);

/** The upload path's limit for one file; larger ones are refused before they leave the device. */
export const AVALON_FILES_MAX_BYTES = PROVIDER_SEND_TURN_MAX_FILE_BYTES;

export type AvalonFileIcon =
  | "folder"
  | "doc"
  | "pdf"
  | "sheet"
  | "image"
  | "audio"
  | "video"
  | "file";

const DOC_TYPE =
  /^(?:text\/markdown|application\/(?:msword|rtf|vnd\.openxmlformats-officedocument\.wordprocessingml\.document|vnd\.oasis\.opendocument\.text))$/;
const SHEET_TYPE =
  /^(?:text\/(?:csv|tab-separated-values|comma-separated-values)|application\/(?:vnd\.ms-excel|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.oasis\.opendocument\.spreadsheet))$/;

/** A file's kind, by its type first and by its name's ending when the type says nothing. */
function avalonFileIcon(
  item: Pick<AvalonFileItem, "kind" | "doc" | "mimeType" | "name">,
): AvalonFileIcon {
  if (item.kind === "folder") return "folder";
  if (item.doc !== undefined) return "doc";
  const type = item.mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const { name } = item;
  if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
  // Some systems type a .csv as the program that opens it, so its ending is read too.
  if (SHEET_TYPE.test(type) || /\.(?:csv|tsv|xlsx?|ods|numbers)$/i.test(name)) return "sheet";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  // An uploaded Markdown file reads as the written docs beside it do.
  if (DOC_TYPE.test(type) || /\.(?:md|markdown|docx?|odt|rtf|pages)$/i.test(name)) return "doc";
  if (type !== "" && type !== "application/octet-stream") return "file";
  if (/\.(?:png|jpe?g|gif|webp|heic|heif|avif|bmp|tiff?)$/i.test(name)) return "image";
  if (/\.(?:mp3|m4a|wav|aac|ogg|flac)$/i.test(name)) return "audio";
  if (/\.(?:mp4|mov|webm|m4v)$/i.test(name)) return "video";
  return "file";
}

const KIND_WORDS = {
  folder: AVALON_FILES.folder,
  doc: AVALON_FILES.doc,
  pdf: AVALON_FILES.pdf,
  sheet: AVALON_FILES.sheet,
  image: AVALON_FILES.image,
  audio: AVALON_FILES.audio,
  video: AVALON_FILES.video,
  file: AVALON_FILES.file,
} as const satisfies Record<AvalonFileIcon, unknown>;

/** Past this a row keeps its icon: a host that makes no tiles sends the whole picture. */
const TILE_SOURCE_MAX_BYTES = 6 * 1024 * 1024;

/**
 * Where a picture's small tile is read for its row, or null for a file whose row shows its icon.
 * Never an SVG: it can hold scripts, so it is drawn only in the viewer. `v` tells one version's
 * tile from the next, as a replaced file keeps its id; the host doesn't read it.
 */
export function avalonFileTilePath(
  orgId: AvalonOrgId,
  file: Pick<AvalonFileItem, "name" | "mimeType" | "bytes"> & {
    readonly id: string;
    readonly kind?: AvalonFileItem["kind"];
    /** A record's own row has none: its size stands in. */
    readonly changedAt?: string;
  },
): string | null {
  const icon = avalonFileIcon({ kind: "file", ...file });
  if (icon !== "image" || (file.bytes ?? 0) > TILE_SOURCE_MAX_BYTES) return null;
  if (file.mimeType?.startsWith("image/svg") === true || /\.svgz?$/i.test(file.name)) return null;
  return `${AVALON_FILES_ROUTE}/${encodeURIComponent(orgId)}/${encodeURIComponent(file.id)}?${AVALON_ATTACHMENT_TILE_QUERY}=${AVALON_ATTACHMENT_TILE_EDGE}&v=${encodeURIComponent(file.changedAt ?? file.bytes ?? 0)}`;
}

/** How far an upload is, for its banner: the words, the count once there are several, the bar. */
export interface AvalonFilesProgress {
  readonly text: string;
  readonly count: string | null;
  /** 0 to 1. */
  readonly value: number;
}
export const avalonFilesProgress = (
  files: ReadonlyArray<{ readonly name: string }>,
  /** Files sent, a file part-way there counted by its part. */
  sent: number,
  resolve: M = mSource,
): AvalonFilesProgress => ({
  text: avalonFilesUploading(files, resolve),
  count: files.length < 2 ? null : resolve(AVALON_FILES.uploaded(Math.floor(sent), files.length)),
  value: files.length === 0 ? 0 : Math.min(1, sent / files.length),
});

/**
 * "12 KB", "3.4 MB": what a person reads, base 1024 as file managers show it. Nothing is counted
 * in bytes, so "1007 B" never sits above "1 KB": a file under 1 KB is "1 KB", an empty one "0 KB".
 */
export function avalonFileSize(bytes: number | undefined, resolve: M = mSource): string {
  if (bytes === undefined) return "";
  const units = ["KB", "MB", "GB", "TB"] as const;
  let value = bytes === 0 ? 0 : Math.max(bytes, 1024) / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const size = value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value).toString();
  return resolve(msg`${{ size }} ${{ unit: units[unit]! }}`);
}

/** Who made a change, as every Avalon screen names them; Avalon itself is "Avalon Flow". */
function avalonFileByName(by: AvalonFileBy, names: AvalonWhoNames, resolve: M = mSource) {
  if (by._tag === "system") return resolve(AVALON_FILES.avalon);
  if (by._tag === "agent")
    return avalonWorkName({ _tag: "agent", agentId: by.agentId }, names, resolve(AVALON_FILES.you));
  return avalonWorkName(
    { _tag: "person", personId: by.personId },
    names,
    resolve(AVALON_FILES.you),
  );
}

/**
 * Who made one version, in full: "Maya", "Maya's coding agent", "Finance, for Maya", or
 * "Avalon Flow". An agent's save is a version like anyone's, named for the person it worked for.
 */
export function avalonFileAuthor(
  by: AvalonFileBy,
  names: AvalonWhoNames,
  resolve: M = mSource,
): string {
  if (by._tag === "system") return resolve(AVALON_FILES.avalon);
  const person = (personId: NonNullable<Extract<AvalonFileBy, { _tag: "agent" }>["for"]>) =>
    avalonWorkName({ _tag: "person", personId }, names, resolve(AVALON_FILES.you));
  if (by._tag === "agent") {
    const agent = avalonWorkName({ _tag: "agent", agentId: by.agentId }, names);
    if (by.for === undefined) return agent;
    if (by.for === names.me) return resolve(msg`${{ agent }}, for you`);
    return resolve(msg`${{ agent }}, for ${{ person: person(by.for) }}`);
  }
  if (by.codingAgent === undefined) return person(by.personId);
  return by.personId === names.me
    ? resolve(msg("Your coding agent"))
    : resolve(msg`${{ person: person(by.personId) }}'s coding agent`);
}

const clockFormat = avalonWhenFormat("time");
const dayFormat = avalonWhenFormat("date");
const dayYearFormat = avalonWhenFormat("dateYear");

/** "today 14:02", "yesterday 09:10", "12 Nov", or "12 Nov 2025" for another year. */
function avalonFileWhen(at: string, now: Date, resolve: M = mSource): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const days = avalonDaysBetween(now, date);
  const time = clockFormat.format(date);
  if (days === 0) return resolve(msg`today ${{ time }}`);
  if (days === -1) return resolve(msg`yesterday ${{ time }}`);
  return date.getFullYear() === now.getFullYear()
    ? dayFormat.format(date)
    : dayYearFormat.format(date);
}

/**
 * What a link to something the host won't open says. An owner sees everything, so to them it is
 * gone. Anyone else reads one answer, whether it was ever there or not: the host tells neither
 * apart, because ids can be guessed.
 */
export const avalonFileClosed = (
  gone: { readonly title: string; readonly detail: string },
  ownerLevel: boolean,
  resolve: M = mSource,
) => {
  const { title, detail } = ownerLevel ? gone : AVALON_FILES.closed;
  return { title: resolve(title), detail: resolve(detail) };
};

export interface AvalonFileRowView {
  readonly id: AvalonFileItem["id"];
  readonly name: string;
  readonly icon: AvalonFileIcon;
  readonly kind: string;
  readonly size: string;
  /** "Maya · today 14:02". */
  readonly changed: string;
  readonly when: string;
  /** In Trash: "Moved to Trash by Maya · 12 days left". */
  readonly trashed: string | null;
  readonly ownersOnly: boolean;
  /** Shows "From outside": it came from outside. A doc's own page says what it was saved after. */
  readonly untrusted: boolean;
  readonly accessibilityLabel: string;
}

/** What a file is and how big, for a row on any screen. */
export function avalonFileLook(
  item: Pick<AvalonFileItem, "kind" | "doc" | "mimeType" | "name" | "bytes">,
  resolve: M = mSource,
) {
  const icon = avalonFileIcon(item);
  return {
    icon,
    kind: resolve(KIND_WORDS[icon]),
    size: item.kind === "folder" ? "" : avalonFileSize(item.bytes, resolve),
  };
}

export function avalonFileRow(
  item: AvalonFileItem,
  names: AvalonWhoNames,
  now: Date,
  resolve: M = mSource,
): AvalonFileRowView {
  const { icon, kind, size } = avalonFileLook(item, resolve);
  const who = avalonFileByName(item.changedBy, names, resolve);
  const when = avalonFileWhen(item.changedAt, now, resolve);
  const changed = when === "" ? who : resolve(msg`${{ who }} · ${{ when }}`);
  const trashed =
    item.trashed === undefined ? null : avalonFileTrashLine(item.trashed, names, resolve);
  return {
    id: item.id,
    name: item.name,
    icon,
    kind,
    size,
    changed,
    when,
    trashed,
    ownersOnly: item.narrower === true,
    untrusted: item.untrusted === true,
    accessibilityLabel: [item.name, kind, size, trashed ?? changed]
      .filter((one) => one !== "")
      .join(", "),
  };
}

function avalonFileTrashLine(
  trashed: NonNullable<AvalonFileItem["trashed"]>,
  names: AvalonWhoNames,
  resolve: M = mSource,
) {
  const who = avalonFileByName(trashed.by, names, resolve);
  if (trashed.onRecord === true)
    return resolve(msg`Moved to Trash by ${{ who }} · kept while a record uses it`);
  const days = trashed.daysLeft;
  if (days === undefined) return resolve(msg`Moved to Trash by ${{ who }} · kept until deleted`);
  return resolve(
    msg`${plural(
      { days },
      {
        "=0": part`Moved to Trash by ${{ who }} · deleted today`,
        one: part`Moved to Trash by ${{ who }} · ${{ days }} day left`,
        other: part`Moved to Trash by ${{ who }} · ${{ days }} days left`,
      },
    )}`,
  );
}

const fileNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Name groups folders first; date interleaves files and folders. */
export function avalonFilesSorted(
  items: ReadonlyArray<AvalonFileItem>,
  sort: AvalonFilesSort = "nameAsc",
): ReadonlyArray<AvalonFileItem> {
  return [...items].sort((a, b) => {
    if (sort === "newest" || sort === "oldest") {
      const byTime = Date.parse(a.changedAt) - Date.parse(b.changedAt);
      if (byTime) return sort === "newest" ? -byTime : byTime;
    }
    return (
      Number(a.kind === "file") - Number(b.kind === "file") ||
      (sort === "nameDesc" ? fileNames.compare(b.name, a.name) : fileNames.compare(a.name, b.name))
    );
  });
}

/** What we sell leads Company in Files, but not in pickers or linked file lists. */
export function avalonFilesBrowse(items: ReadonlyArray<AvalonFileItem>, sort: AvalonFilesSort) {
  const pinned = items.find((item) => item.doc?.whatWeSell === true);
  if (!pinned) return avalonFilesSorted(items, sort);
  return [
    pinned,
    ...avalonFilesSorted(
      items.filter((item) => item !== pinned),
      sort,
    ),
  ];
}

/** The path a person can walk back up: the top first, then each folder down to the open one. */
export function avalonFilesCrumbs(
  result: Pick<AvalonFilesListResult, "folder" | "path">,
  resolve: M = mSource,
): ReadonlyArray<AvalonFileStep & { readonly top: boolean }> {
  const steps = [...result.path];
  if (result.folder !== undefined) steps.push({ id: result.folder.id, name: result.folder.name });
  return steps.map((step, index) => ({
    id: step.id,
    name: index === 0 && step.name === "" ? resolve(AVALON_FILES.top) : step.name,
    top: index === 0,
  }));
}

export type AvalonFileAction = "open" | "rename" | "move" | "copy" | "trash" | "restore";

/**
 * What a person is offered on one item; Trash offers Restore. A copy of a doc is a plain file, free
 * of who may read the doc, so the host lets only the Files holders make one (`copyDocs`).
 */
export function avalonFileActions(
  item: Pick<AvalonFileItem, "doc" | "trashed" | "parentId" | "canTrash" | "bySpace">,
  copyDocs: boolean,
): ReadonlyArray<{ readonly action: AvalonFileAction; readonly off: string | null }> {
  const can = item.doc?.can;
  if (item.trashed !== undefined)
    return can?.trash === false ? [] : [{ action: "restore", off: null }];
  if (item.parentId === null || item.bySpace === true) return [{ action: "open", off: null }];
  return [
    { action: "open", off: null },
    ...(can?.rename === false ? [] : [{ action: "rename" as const, off: null }]),
    ...(can?.move === false ? [] : [{ action: "move" as const, off: null }]),
    ...(item.doc === undefined || copyDocs ? [{ action: "copy" as const, off: null }] : []),
    ...(item.canTrash === false || can?.trash === false
      ? []
      : [{ action: "trash" as const, off: null }]),
  ];
}

/**
 * The "Owners only" switch on one item's menu, for the owner level: on when its own label keeps it
 * to the owners, off when the team's folder decides. Null where no one may change it here: Avalon's
 * own mark (Money, From mail, from outside), Trash, or the top.
 */
export function avalonFileOwnersOnlySwitch(
  item: Pick<
    AvalonFileItem,
    | "doc"
    | "trashed"
    | "parentId"
    | "audience"
    | "narrower"
    | "ownersFixed"
    | "role"
    | "untrusted"
    | "bySpace"
  >,
  resolve: M = mSource,
): { readonly checked: boolean; readonly off: string | null } | null {
  if (item.trashed !== undefined || item.parentId === null || item.bySpace === true) return null;
  // Who may not even move a doc has no say in who reads it.
  if (item.doc?.can?.move === false && item.narrower !== true) return null;
  // The host refuses to lift its own mark: no switch there, as with Avalon's own folders.
  const avalonMark =
    item.ownersFixed === true ||
    item.untrusted === true ||
    (item.role !== undefined &&
      (item.role === "mail" ||
        item.role === "found" ||
        item.role === "money" ||
        item.role.startsWith("money.")));
  if (avalonMark) return null;
  if (item.audience === "team") return { checked: false, off: null };
  if (item.narrower === true) return { checked: true, off: null };
  return { checked: true, off: resolve(AVALON_FILES.ownersOnlyByFolder) };
}

export type AvalonFileChangeKind =
  | "ownersOnly"
  | "upload"
  | "note"
  | "makeFolder"
  | "rename"
  | "move"
  | "copy"
  | "trash"
  | "restore"
  | "undo"
  | "bringBack";

/** What one change did, said as the toast that offers its Undo. */
export function avalonFilesChangedText(
  kind: AvalonFileChangeKind,
  changed: Pick<AvalonFilesChanged, "items" | "placed">,
  to: string | null,
  resolve: M = mSource,
): string {
  const count = changed.items.length;
  const name = changed.items[0]?.name ?? "";
  const one = count === 1;
  switch (kind) {
    case "ownersOnly":
      return changed.items[0]?.audience === "owners"
        ? resolve(msg`Made ${{ name }} owners only`)
        : resolve(msg`${{ name }} is no longer owners only`);
    case "upload":
      return one ? resolve(msg`Uploaded ${{ name }}`) : resolve(msg`Uploaded ${{ count }} files`);
    case "note":
      return resolve(msg`Saved ${{ name }}`);
    case "makeFolder":
      return resolve(msg`Made the folder ${{ name }}`);
    case "rename":
      return resolve(msg`Renamed to ${{ name }}`);
    case "move":
      return one
        ? resolve(msg`Moved ${{ name }} to ${{ folder: to ?? "" }}`)
        : resolve(msg`Moved ${{ count }} items to ${{ folder: to ?? "" }}`);
    case "copy":
      return one
        ? resolve(msg`Copied ${{ name }} to ${{ folder: to ?? "" }}`)
        : resolve(msg`Copied ${{ count }} items to ${{ folder: to ?? "" }}`);
    case "trash":
      return one
        ? resolve(msg`Moved ${{ name }} to Trash`)
        : resolve(msg`Moved ${{ count }} items to Trash`);
    case "restore": {
      const placed = changed.placed?.[0];
      if (!one || placed === undefined)
        return resolve(
          msg`${plural(
            { count },
            {
              one: part`Restored ${{ count }} item`,
              other: part`Restored ${{ count }} items`,
            },
          )}`,
        );
      const folder = placed.folder.name === "" ? resolve(AVALON_FILES.top) : placed.folder.name;
      if (placed.elsewhere)
        return resolve(msg`Restored ${{ name }} to ${{ folder }}, as its old folder is gone`);
      return resolve(msg`Restored ${{ name }} to ${{ folder }}`);
    }
    case "undo":
      return resolve(msg("Undone"));
    case "bringBack":
      return resolve(AVALON_FILES.broughtBack);
  }
}

/** The host's refusal in its own words when they are for a person, else a plain sentence. */
export function avalonFilesRefusal(cause: unknown, what: string) {
  return avalonFailure(cause, what).text;
}

/** Asked before an upload that would sit beside this person's own file of the same name. */
export function avalonFilesAgainTitle(names: ReadonlyArray<string>, resolve: M = mSource): string {
  return names.length === 1
    ? resolve(msg`${{ name: names[0]! }} is already in this folder`)
    : resolve(msg`${{ count: names.length }} of these files are already in this folder`);
}

/** The question's title: named people now, or only people given that place later. */
export function avalonFilesWiderTitle(gains: ReadonlyArray<unknown>, resolve: M = mSource): string {
  return resolve(gains.length === 0 ? AVALON_FILES.widerLaterTitle : AVALON_FILES.widerTitle);
}

/** The go-ahead: "Let them see it" only when there is a "them". */
export function avalonFilesWidenLabel(gains: ReadonlyArray<unknown>, resolve: M = mSource): string {
  return resolve(gains.length === 0 ? AVALON_FILES.widenLater : AVALON_FILES.widen);
}

/** Who would gain sight of an item, moved or opened; `priced`, for a doc only Money opens. */
export function avalonFilesWiderText(
  gains: ReadonlyArray<{ readonly name: string }>,
  resolve: M = mSource,
  priced = false,
): string {
  if (priced)
    return gains.length === 0
      ? resolve(
          msg("It has prices, so only people with Money can open it. Nobody new could right now."),
        )
      : `${avalonFilesWiderText(gains, resolve)} ${resolve(msg("It has prices, so only people with Money can."))}`;
  const names = gains.map((gain) => gain.name);
  const count = names.length;
  if (count === 0)
    return resolve(msg("Nobody new can open it there now. People given that place later would."));
  if (count === 1) return resolve(msg`${{ name: names[0]! }} would be able to open it there.`);
  if (count <= 3)
    return resolve(
      msg`${{ names: names.slice(0, -1).join(", ") }} and ${{ last: names.at(-1)! }} would be able to open it there.`,
    );
  return resolve(
    msg`${{ names: names.slice(0, 2).join(", ") }} and ${{ more: count - 2 }} others would be able to open it there.`,
  );
}

/** Empty Trash's confirm: it names exactly what goes. */
export function avalonFilesEmptyTrashTitle(count: number, resolve: M = mSource): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`Delete ${{ count }} item in Trash for good?`,
        other: part`Delete ${{ count }} items in Trash for good?`,
      },
    )}`,
  );
}

/** What Empty Trash deletes, by name: the first few, then how many more. */
export function avalonFilesEmptyTrashDetail(
  names: ReadonlyArray<string>,
  resolve: M = mSource,
): string {
  const shown = names.slice(0, 3).join(", ");
  const more = names.length - 3;
  return more > 0
    ? resolve(
        msg`${{ shown }} and ${plural({ more }, { one: part`${{ more }} more item`, other: part`${{ more }} more items` })} will be deleted for good. This can't be undone.`,
      )
    : resolve(msg`${{ shown }} will be deleted for good. This can't be undone.`);
}

export function avalonFilesEmptied(removed: number, resolve: M = mSource): string {
  return resolve(
    msg`${plural(
      { removed },
      {
        "=0": "Trash was already empty",
        one: part`Deleted ${{ removed }} item for good`,
        other: part`Deleted ${{ removed }} items for good`,
      },
    )}`,
  );
}

/**
 * A name already used in the folder on screen, said plainly before asking the host, which still
 * decides (its own refusal covers names this list can't see, such as one on disk only).
 */
export function avalonFilesNameTaken(
  siblings: ReadonlyArray<Pick<AvalonFileItem, "id" | "name">>,
  name: string,
  self: AvalonFileItem["id"] | null,
  resolve: M = mSource,
): string | null {
  const wanted = name.trim().normalize("NFC");
  const clash = siblings.find((item) => item.id !== self && item.name.normalize("NFC") === wanted);
  return clash === undefined
    ? null
    : resolve(msg`There's already something called ${{ name: clash.name }} in this folder.`);
}

/** The largest text Files shows as a plain page and lets its writer change in place. */
export const AVALON_NOTE_MAX_BYTES = 200_000;

/** A note's file name: what was typed, as a text file unless it already ends as one. */
export const avalonNoteFileName = (typed: string) => {
  const name = typed.trim();
  return name === "" || /\.(txt|md)$/i.test(name) ? name : `${name}.txt`;
};

/** Plain text small enough to read and change in place. */
export const avalonFileIsNote = (item: Pick<AvalonFileItem, "kind" | "doc" | "name" | "bytes">) =>
  item.kind === "file" &&
  item.doc === undefined &&
  /\.(txt|md)$/i.test(item.name) &&
  (item.bytes ?? 0) <= AVALON_NOTE_MAX_BYTES;

/**
 * Whether this person may change a note in place: the host keeps an upload as the next version only
 * of a file every version of which is theirs, so its whole history (`changes`) must say so.
 */
export function avalonNoteMine(
  item: AvalonFileItem,
  changes: ReadonlyArray<AvalonFileChange>,
  me: string | null,
): boolean {
  if (!avalonFileIsNote(item) || me === null) return false;
  if (item.parentId === null || item.trashed !== undefined || item.bySpace === true) return false;
  const saves = changes.filter((line) => ["make", "write", "copy"].includes(line.op));
  return (
    saves.some((line) => line.op !== "write") &&
    saves.every(
      ({ by }) => by._tag === "person" && by.personId === me && by.codingAgent === undefined,
    )
  );
}

const READERS_SHOWN = 5;
/**
 * Who can see the folder on screen, as the host worked it out for each person, the viewer first.
 * `more`: names were left out, which `all` shows.
 */
export function avalonFolderReadersText(
  readers: AvalonFilesReadersResult,
  view: {
    readonly me: string | null;
    readonly locale: string;
    readonly top: boolean;
    readonly all: boolean;
  },
  resolve: M = mSource,
): { readonly text: string; readonly more: boolean } {
  const { people } = readers;
  if (readers.everyone && people.length > 1)
    return {
      text: resolve(
        view.top
          ? msg("Everyone on the team can see what you add here.")
          : msg("Everyone on the team can see this folder."),
      ),
      more: false,
    };
  const others = people.filter((person) => person.personId !== view.me).map(({ name }) => name);
  const mine = others.length < people.length;
  if (mine && others.length === 0)
    return { text: resolve(msg("Only you can see this folder.")), more: false };
  const names = [...(mine ? [resolve(AVALON_FILES.you)] : []), ...others];
  if (names.length === 1)
    return { text: resolve(msg`Only ${{ name: names[0]! }} can see this folder.`), more: false };
  if (view.all || names.length <= READERS_SHOWN)
    return {
      text: resolve(
        msg`${{ names: avalonListed(names, view.locale, resolve) }} can see this folder.`,
      ),
      more: false,
    };
  const shown = names.slice(0, READERS_SHOWN - 2);
  return {
    text: resolve(
      msg`${{ names: shown.join(", ") }} and ${{ more: names.length - shown.length }} others can see this folder.`,
    ),
    more: true,
  };
}

/**
 * A doc's own item in Files, found by the names it may be filed under: Files moves, copies and
 * deletes a doc by it. Null when Files couldn't say.
 */
export async function avalonDocItem(
  doc: Pick<AvalonDocDetail, "key" | "title" | "latest" | "version">,
  search: (query: string) => Promise<ReadonlyArray<{ readonly item: AvalonFileItem }> | null>,
): Promise<AvalonFileItem | null> {
  const names = [doc.latest.file?.name, doc.version.file?.name, doc.title]
    .map((name) => name?.trim() ?? "")
    .filter((name) => name !== "");
  for (const name of new Set(names)) {
    const hits = await search(name.slice(0, 200));
    const hit = hits?.find((one) => one.item.doc?.key === doc.key);
    if (hit !== undefined) return hit.item;
  }
  return null;
}

/** What an upload under way says from its first moment: the file, or how many. */
function avalonFilesUploading(
  files: ReadonlyArray<{ readonly name: string }>,
  resolve: M = mSource,
): string {
  const count = files.length;
  if (count === 1) return resolve(msg`Uploading ${{ name: files[0]!.name }}…`);
  return resolve(
    msg`Uploading ${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}…`,
  );
}

/** Files an upload didn't keep (the connection or the host dropped it), named so they can be sent again. */
export function avalonFilesNotUploaded(
  files: ReadonlyArray<{ readonly name: string }>,
  resolve: M = mSource,
): string {
  const count = files.length;
  if (count === 1)
    return resolve(msg`${{ name: files[0]!.name }} wasn't uploaded, so it isn't in this folder.`);
  const name = files[0]!.name;
  const more = count - 1;
  return resolve(
    msg`${{ name }} and ${plural({ more }, { one: part`${{ more }} more file`, other: part`${{ more }} more files` })} weren't uploaded, so they aren't in this folder.`,
  );
}

/** Files this device won't send: too large for the upload path, or empty. */
export function avalonFilesUploadRefused(
  files: ReadonlyArray<{ readonly name: string; readonly size: number }>,
  resolve: M = mSource,
): string | null {
  const tooLarge = files.find((file) => file.size > AVALON_FILES_MAX_BYTES);
  if (tooLarge !== undefined)
    return resolve(
      msg`${{ name: tooLarge.name }} is larger than ${{ max: avalonFileSize(AVALON_FILES_MAX_BYTES, resolve) }}, so nothing was uploaded.`,
    );
  const empty = files.find((file) => file.size === 0);
  if (empty !== undefined)
    return resolve(msg`${{ name: empty.name }} is empty, so nothing was uploaded.`);
  return null;
}

/** Moving or copying into a folder: none into itself, below itself, or where it already is. */
/** The picker's way to put it in the folder open there, naming that folder: "Move to Archive". */
export const avalonFilesPutLabel = (copy: boolean, folder: string, resolve: M = mSource) =>
  copy ? resolve(msg`Copy to ${{ folder }}`) : resolve(msg`Move to ${{ folder }}`);

/**
 * The host's refusal when the folder already holds that name ("…already on Avalon Flow's computer
 * there…"), in plain words naming both; any other refusal as the host said it.
 */
export function avalonFilesClashText(
  refused: string,
  folder: string,
  name: string,
  resolve: M = mSource,
): string {
  if (!refused.startsWith("Something of that name is already")) return refused;
  return resolve(
    msg`${{ folder }} already has something called ${{ name }}, so nothing was changed.`,
  );
}

export function avalonFilesPickerProblem(
  moving: ReadonlyArray<Pick<AvalonFileItem, "id" | "parentId">>,
  target: { readonly id: AvalonFileItem["id"]; readonly path: ReadonlyArray<AvalonFileStep> },
  copy: boolean,
  resolve: M = mSource,
): string | null {
  const chain = new Set([...target.path.map((step) => step.id), target.id]);
  if (moving.some((item) => chain.has(item.id))) return resolve(AVALON_FILES.pickerInside);
  if (!copy && moving.every((item) => item.parentId === target.id))
    return resolve(AVALON_FILES.pickerSame);
  return null;
}

export interface AvalonFileVersionView {
  readonly id: string;
  readonly at: string;
  /** "Maya", "Finance, for Maya", "Maya's coding agent", "Avalon Flow". */
  readonly who: string;
  readonly when: string;
  /** "Uploaded" for the first, "Saved a new version" after. */
  readonly what: string;
  /** The file as it is now. */
  readonly current: boolean;
  /**
   * The line to bring back (`avalon.files.bringBack`): any earlier version whose copy Files keeps
   * (30 days, or longer while a change names it). It comes back as a new version.
   */
  readonly bringBack: string | null;
  /** An earlier version whose copy is gone, so nothing can bring it back. */
  readonly gone: boolean;
}

/**
 * A file's versions, newest first, from its own Activity lines (`avalon.files.activity { fileId }`):
 * each save that made or replaced its bytes and wasn't undone, with who made it and when.
 */
export function avalonFileVersions(
  changes: ReadonlyArray<AvalonFileChange>,
  names: AvalonWhoNames,
  now: Date,
  resolve: M = mSource,
): ReadonlyArray<AvalonFileVersionView> {
  const saves = changes.filter(
    (line) =>
      (line.op === "make" || line.op === "write" || line.op === "copy") &&
      line.undoneBy === undefined,
  );
  // A save that undid another, like one Bring this back made, brought an earlier version back.
  const restored = (line: AvalonFileChange) =>
    line.broughtBack === true || changes.some((one) => one.undoneBy === line.batchId);
  return saves.map((line, index) => ({
    id: line.id,
    at: line.at,
    who: avalonFileAuthor(line.by, names, resolve),
    when: avalonFileWhen(line.at, now, resolve),
    what:
      line.op === "make" || line.op === "copy"
        ? resolve(AVALON_FILES.versionFirst)
        : restored(line)
          ? resolve(AVALON_FILES.broughtBack)
          : resolve(AVALON_FILES.versionSaved),
    current: index === 0,
    bringBack: index > 0 && line.copy === "kept" ? line.id : null,
    gone: index > 0 && line.copy === "gone",
  }));
}
