// oxlint-disable effecttsgo/global-date -- Pure view helpers format host times for React render, outside an Effect runtime.
/**
 * Files, one model for web and phone: what a row says, what a person may do with an item, and how
 * a change or a refusal reads. The host decides everything; this only words what it answered.
 */

import {
  KinFileId,
  kinWhenFormat,
  KinRecordKey,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type KinFileBy,
  type KinFileChange,
  type KinFileItem,
  type KinFilePlanId,
  type KinFilesChanged,
  type KinFilesChangeResult,
  type KinFilesListResult,
  type KinFileStep,
  type KinFilesWider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";
import { AsyncResult } from "effect/reactivity";

import { squashAtomCommandFailure } from "../state/runtime.ts";
import { kinFailure } from "./kinAnswers.ts";
import { kinDaysBetween } from "./kinDays.ts";
import { kinWorkName, type KinWhoNames } from "./kinWork.ts";

export const KIN_FILES_RECENT_LIMIT = 3;

export const KIN_FILES_SORTS = ["nameAsc", "nameDesc", "newest", "oldest"] as const;
export type KinFilesSort = (typeof KIN_FILES_SORTS)[number];
const displaySchema = Schema.fromJsonString(
  Schema.Struct({
    view: Schema.Literals(["list", "grid"]),
    sort: Schema.Literals(KIN_FILES_SORTS),
  }),
);
export type KinFilesDisplay = typeof displaySchema.Type;
const decodeDisplay = Schema.decodeUnknownOption(displaySchema);
export const kinFilesDisplay = (saved: string | null): KinFilesDisplay =>
  Option.getOrElse(decodeDisplay(saved), () => ({ view: "list", sort: "nameAsc" }) as const);

export function kinFilesDisplayControls(
  current: KinFilesDisplay,
  save: (value: KinFilesDisplay) => void,
) {
  return {
    ...current,
    byDate: current.sort === "newest" || current.sort === "oldest",
    setView: (view: KinFilesDisplay["view"]) => save({ ...current, view }),
    setSort: (sort: KinFilesSort) => save({ ...current, sort }),
  };
}

export const KIN_FILES = {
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
  } satisfies Record<KinFilesSort, string>,
  browse: msg({ context: "heading for browsing folders and files" })`Browse`,
  showMore: msg("Show more"),
  showLess: msg("Show less"),
  trash: msg("Trash"),
  search: msg("Search files by name"),
  searchNothing: msg("No files match that name."),
  searchFailed: msg("Couldn't search Files."),
  upload: msg("Upload"),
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
  emptyFolderDetail: msg("Upload files or drop them here, or make a folder."),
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
  folder: msg("Folder"),
  doc: msg("Document"),
  pdf: msg("PDF"),
  image: msg("Image"),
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
  share: msg("Share or save"),
  opening: msg("Opening…"),
  emptyFolderPhone: msg("Add a file or a photo, or make a folder."),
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
  viewerGone: msg("This file isn't here any more"),
  viewerGoneDetail: msg("It may have been deleted, or it isn't shared with you."),
  folderGone: msg("This folder isn't here any more"),
  toFiles: msg("Go to Files"),
  tooLarge: msg("This file is too large to show here."),
  cantShow: msg("This file can't be shown here."),
  // oxlint-disable-next-line t3code/kin-failure-words -- translated upload-row retry button label via msg
  retry: msg("Retry"),
  dismiss: msg("Dismiss"),
  filedUnderEmpty: msg("No files here yet."),
  filedUnderFailed: msg("Couldn't read these files."),
  whatWeSell: msg("What we sell"),
  whatWeSellUnwritten: msg("Not written yet"),
  allInFiles: msg("See all in Files"),
} as const;

/** A doc in Trash says where it went; `deleted` is who deleted it and when, when known. */
export const kinDocInTrash = (deleted: string | null, resolve: M = mSource) =>
  deleted === null
    ? resolve(msg("This doc is in Trash. Restore it from Files › Trash."))
    : resolve(msg`${{ deleted }}. This doc is in Trash. Restore it from Files › Trash.`);

/** What the person reads for one action on one item; `files` says how this app opens a file. */
export function kinFileActionLabel(
  action: KinFileAction,
  item: Pick<KinFileItem, "kind" | "doc">,
  files: "download" | "open",
  resolve: M = mSource,
): string {
  if (action !== "open")
    return resolve(
      {
        rename: KIN_FILES.rename,
        move: KIN_FILES.move,
        copy: KIN_FILES.copy,
        trash: KIN_FILES.toTrash,
        restore: KIN_FILES.restore,
      }[action],
    );
  if (item.kind === "folder" || item.doc !== undefined || files === "open")
    return resolve(KIN_FILES.open);
  return resolve(KIN_FILES.download);
}

/**
 * The folders above one, as a bar's one line: past three, the middle goes, so the top and the
 * nearest two parents always show ("Files › … › Launch › Assets").
 */
export const kinFilesTrail = (names: ReadonlyArray<string>) =>
  (names.length <= 3 ? names : [names[0], "…", ...names.slice(-2)]).join(" › ");

/** A search hit's folder, as a person reads it: "Files › Clients › Lumen Grove". */
export const kinFilesWhere = (path: ReadonlyArray<KinFileStep>, resolve: M = mSource) =>
  kinFilesCrumbs({ path }, resolve)
    .map((step) => step.name)
    .join(" › ");

/** How much of a name Rename selects at first: a file's name without its extension. */
export function kinFilesStemEnd(name: string, kind: KinFileItem["kind"]): number {
  const dot = kind === "file" ? name.lastIndexOf(".") : -1;
  return dot > 0 ? dot : name.length;
}

/** One change as the host answered it: done with its Undo, a question first, or refused. */
export type KinFilesOutcome =
  | { readonly _tag: "done"; readonly text: string; readonly batchId: string | null }
  | {
      readonly _tag: "wider";
      readonly canKeepNarrow: boolean;
      readonly text: string;
      readonly gains: KinFilesWider["gains"];
      readonly planId: KinFilePlanId;
    }
  | { readonly _tag: "refused"; readonly text: string };

/** `to` is the folder moved or copied into; Undo is offered on every change but Undo itself. */
export function kinFilesOutcome(
  kind: KinFileChangeKind,
  answer: AsyncResult.AsyncResult<KinFilesChangeResult, unknown>,
  to: KinFileStep | null,
  resolve: M = mSource,
): KinFilesOutcome {
  if (!AsyncResult.isSuccess(answer))
    return {
      _tag: "refused",
      text: kinFilesRefusal(
        AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
        resolve(KIN_FILES.changeFailed),
      ),
    };
  const value = answer.value;
  if (value._tag === "wider")
    return {
      _tag: "wider",
      canKeepNarrow: value.canKeepNarrow !== false,
      text: kinFilesWiderText(value.gains, resolve),
      gains: value.gains,
      planId: value.planId,
    };
  const folder = to === null ? null : to.name === "" ? resolve(KIN_FILES.top) : to.name;
  return {
    _tag: "done",
    text: kinFilesChangedText(kind, value, folder, resolve),
    batchId: kind === "undo" ? null : value.batchId,
  };
}

/** The ⋯ button on a row, named for its item. */
export const kinFileMoreLabel = (name: string, resolve: M = mSource) =>
  resolve(msg`More actions for ${{ name }}`);

/** The upload path's limit for one file; larger ones are refused before they leave the device. */
export const KIN_FILES_MAX_BYTES = PROVIDER_SEND_TURN_MAX_FILE_BYTES;

export type KinFileIcon = "folder" | "doc" | "pdf" | "image" | "file";

function kinFileIcon(item: Pick<KinFileItem, "kind" | "doc" | "mimeType" | "name">): KinFileIcon {
  if (item.kind === "folder") return "folder";
  if (item.doc !== undefined) return "doc";
  const type = item.mimeType?.toLowerCase() ?? "";
  if (type === "application/pdf" || /\.pdf$/i.test(item.name)) return "pdf";
  if (type.startsWith("image/")) return "image";
  // An uploaded Markdown file reads as the written docs beside it do.
  if (type === "text/markdown" || /\.(md|markdown)$/i.test(item.name)) return "doc";
  return "file";
}

const KIND_WORDS = {
  folder: KIN_FILES.folder,
  doc: KIN_FILES.doc,
  pdf: KIN_FILES.pdf,
  image: KIN_FILES.image,
  file: KIN_FILES.file,
} as const;

/**
 * "12 KB", "3.4 MB": what a person reads, base 1024 as file managers show it. Nothing is counted
 * in bytes, so "1007 B" never sits above "1 KB": a file under 1 KB is "1 KB", an empty one "0 KB".
 */
export function kinFileSize(bytes: number | undefined, resolve: M = mSource): string {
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

/** Who made a change, as every Kin screen names them; Kin itself is "Avalon Flow". */
function kinFileByName(by: KinFileBy, names: KinWhoNames, resolve: M = mSource) {
  if (by._tag === "system") return resolve(KIN_FILES.avalon);
  if (by._tag === "agent")
    return kinWorkName({ _tag: "agent", agentId: by.agentId }, names, resolve(KIN_FILES.you));
  return kinWorkName({ _tag: "person", personId: by.personId }, names, resolve(KIN_FILES.you));
}

/**
 * Who made one version, in full: "Maya", "Maya's coding agent", "Finance, for Maya", or
 * "Avalon Flow". An agent's save is a version like anyone's, named for the person it worked for.
 */
export function kinFileAuthor(by: KinFileBy, names: KinWhoNames, resolve: M = mSource): string {
  if (by._tag === "system") return resolve(KIN_FILES.avalon);
  const person = (personId: NonNullable<Extract<KinFileBy, { _tag: "agent" }>["for"]>) =>
    kinWorkName({ _tag: "person", personId }, names, resolve(KIN_FILES.you));
  if (by._tag === "agent") {
    const agent = kinWorkName({ _tag: "agent", agentId: by.agentId }, names);
    if (by.for === undefined) return agent;
    if (by.for === names.me) return resolve(msg`${{ agent }}, for you`);
    return resolve(msg`${{ agent }}, for ${{ person: person(by.for) }}`);
  }
  if (by.codingAgent === undefined) return person(by.personId);
  return by.personId === names.me
    ? resolve(msg("Your coding agent"))
    : resolve(msg`${{ person: person(by.personId) }}'s coding agent`);
}

const clockFormat = kinWhenFormat("time");
const dayFormat = kinWhenFormat("date");
const dayYearFormat = kinWhenFormat("dateYear");

/** "today 14:02", "yesterday 09:10", "12 Nov", or "12 Nov 2025" for another year. */
function kinFileWhen(at: string, now: Date, resolve: M = mSource): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const days = kinDaysBetween(now, date);
  const time = clockFormat.format(date);
  if (days === 0) return resolve(msg`today ${{ time }}`);
  if (days === -1) return resolve(msg`yesterday ${{ time }}`);
  return date.getFullYear() === now.getFullYear()
    ? dayFormat.format(date)
    : dayYearFormat.format(date);
}

export interface KinFileRowView {
  readonly id: KinFileItem["id"];
  readonly name: string;
  readonly icon: KinFileIcon;
  readonly kind: string;
  readonly size: string;
  /** "Maya · today 14:02". */
  readonly changed: string;
  readonly when: string;
  /** In Trash: "Moved to Trash by Maya · 12 days left". */
  readonly trashed: string | null;
  readonly ownersOnly: boolean;
  /** Shows "From outside": it came from outside, or a doc saved after reading outside text. */
  readonly untrusted: boolean;
  readonly accessibilityLabel: string;
}

/** What a file is and how big, for a row on any screen. */
export function kinFileLook(
  item: Pick<KinFileItem, "kind" | "doc" | "mimeType" | "name" | "bytes">,
  resolve: M = mSource,
) {
  const icon = kinFileIcon(item);
  return {
    icon,
    kind: resolve(KIND_WORDS[icon]),
    size: item.kind === "folder" ? "" : kinFileSize(item.bytes, resolve),
  };
}

export function kinFileRow(
  item: KinFileItem,
  names: KinWhoNames,
  now: Date,
  resolve: M = mSource,
): KinFileRowView {
  const { icon, kind, size } = kinFileLook(item, resolve);
  const who = kinFileByName(item.changedBy, names, resolve);
  const when = kinFileWhen(item.changedAt, now, resolve);
  const changed = when === "" ? who : resolve(msg`${{ who }} · ${{ when }}`);
  const trashed =
    item.trashed === undefined ? null : kinFileTrashLine(item.trashed, names, resolve);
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
    untrusted: item.untrusted === true || item.afterReading !== undefined,
    accessibilityLabel: [item.name, kind, size, trashed ?? changed]
      .filter((one) => one !== "")
      .join(", "),
  };
}

function kinFileTrashLine(
  trashed: NonNullable<KinFileItem["trashed"]>,
  names: KinWhoNames,
  resolve: M = mSource,
) {
  const who = kinFileByName(trashed.by, names, resolve);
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
export function kinFilesSorted(
  items: ReadonlyArray<KinFileItem>,
  sort: KinFilesSort = "nameAsc",
): ReadonlyArray<KinFileItem> {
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
export function kinFilesBrowse(items: ReadonlyArray<KinFileItem>, sort: KinFilesSort) {
  const pinned = items.find((item) => item.doc?.whatWeSell === true);
  if (!pinned) return kinFilesSorted(items, sort);
  return [
    pinned,
    ...kinFilesSorted(
      items.filter((item) => item !== pinned),
      sort,
    ),
  ];
}

/** The path a person can walk back up: the top first, then each folder down to the open one. */
export function kinFilesCrumbs(
  result: Pick<KinFilesListResult, "folder" | "path">,
  resolve: M = mSource,
): ReadonlyArray<KinFileStep & { readonly top: boolean }> {
  const steps = [...result.path];
  if (result.folder !== undefined) steps.push({ id: result.folder.id, name: result.folder.name });
  return steps.map((step, index) => ({
    id: step.id,
    name: index === 0 && step.name === "" ? resolve(KIN_FILES.top) : step.name,
    top: index === 0,
  }));
}

export type KinFileAction = "open" | "rename" | "move" | "copy" | "trash" | "restore";

/**
 * What a person is offered on one item; Trash offers Restore. A doc is renamed, moved and deleted
 * in Files like any file, but never copied: its versions and history belong to the one doc.
 */
export function kinFileActions(
  item: Pick<KinFileItem, "doc" | "trashed" | "parentId" | "canTrash" | "bySpace">,
): ReadonlyArray<{ readonly action: KinFileAction; readonly off: string | null }> {
  const can = item.doc?.can;
  if (item.trashed !== undefined)
    return can?.trash === false ? [] : [{ action: "restore", off: null }];
  if (item.parentId === null || item.bySpace === true) return [{ action: "open", off: null }];
  return [
    { action: "open", off: null },
    ...(can?.rename === false ? [] : [{ action: "rename" as const, off: null }]),
    ...(can?.move === false ? [] : [{ action: "move" as const, off: null }]),
    ...(item.doc === undefined ? [{ action: "copy" as const, off: null }] : []),
    ...(item.canTrash === false || can?.trash === false
      ? []
      : [{ action: "trash" as const, off: null }]),
  ];
}

/**
 * The "Owners only" switch on one item's menu, for the owner level: on when its own label keeps it
 * to the owners, off when the team's folder decides. Null where no one may change it here: Kin's
 * own mark (Money, From mail, from outside), a doc without its own owners-only file label, Trash,
 * or the top.
 */
export function kinFileOwnersOnlySwitch(
  item: Pick<
    KinFileItem,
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
  if (item.doc !== undefined && item.narrower !== true) return null;
  // The host refuses to lift its own mark: no switch there, as with Kin's own folders.
  const kinMark =
    item.ownersFixed === true ||
    item.untrusted === true ||
    (item.role !== undefined &&
      (item.role === "mail" ||
        item.role === "found" ||
        item.role === "money" ||
        item.role.startsWith("money.")));
  if (kinMark) return null;
  if (item.audience === "team") return { checked: false, off: null };
  if (item.narrower === true) return { checked: true, off: null };
  return { checked: true, off: resolve(KIN_FILES.ownersOnlyByFolder) };
}

export type KinFileChangeKind =
  | "ownersOnly"
  | "upload"
  | "makeFolder"
  | "rename"
  | "move"
  | "copy"
  | "trash"
  | "restore"
  | "undo"
  | "bringBack";

/** What one change did, said as the toast that offers its Undo. */
export function kinFilesChangedText(
  kind: KinFileChangeKind,
  changed: Pick<KinFilesChanged, "items" | "placed">,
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
      const folder = placed.folder.name === "" ? resolve(KIN_FILES.top) : placed.folder.name;
      if (placed.elsewhere)
        return resolve(msg`Restored ${{ name }} to ${{ folder }}, as its old folder is gone`);
      return resolve(msg`Restored ${{ name }} to ${{ folder }}`);
    }
    case "undo":
      return resolve(msg("Undone"));
    case "bringBack":
      return resolve(KIN_FILES.broughtBack);
  }
}

/** The host's refusal in its own words when they are for a person, else a plain sentence. */
export function kinFilesRefusal(cause: unknown, what: string) {
  return kinFailure(cause, what).text;
}

/** Asked before an upload that would sit beside this person's own file of the same name. */
export function kinFilesAgainTitle(names: ReadonlyArray<string>, resolve: M = mSource): string {
  return names.length === 1
    ? resolve(msg`${{ name: names[0]! }} is already in this folder`)
    : resolve(msg`${{ count: names.length }} of these files are already in this folder`);
}

/** The question's title: named people now, or only people given that place later. */
export function kinFilesWiderTitle(gains: ReadonlyArray<unknown>, resolve: M = mSource): string {
  return resolve(gains.length === 0 ? KIN_FILES.widerLaterTitle : KIN_FILES.widerTitle);
}

/** The go-ahead: "Let them see it" only when there is a "them". */
export function kinFilesWidenLabel(gains: ReadonlyArray<unknown>, resolve: M = mSource): string {
  return resolve(gains.length === 0 ? KIN_FILES.widenLater : KIN_FILES.widen);
}

/** Who would gain sight of an item moved or copied into a wider folder. */
export function kinFilesWiderText(
  gains: ReadonlyArray<{ readonly name: string }>,
  resolve: M = mSource,
): string {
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
export function kinFilesEmptyTrashTitle(count: number, resolve: M = mSource): string {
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
export function kinFilesEmptyTrashDetail(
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

export function kinFilesEmptied(removed: number, resolve: M = mSource): string {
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
export function kinFilesNameTaken(
  siblings: ReadonlyArray<Pick<KinFileItem, "id" | "name">>,
  name: string,
  self: KinFileItem["id"] | null,
  resolve: M = mSource,
): string | null {
  const wanted = name.trim().normalize("NFC");
  const clash = siblings.find((item) => item.id !== self && item.name.normalize("NFC") === wanted);
  return clash === undefined
    ? null
    : resolve(msg`There's already something called ${{ name: clash.name }} in this folder.`);
}

/** What an upload under way says from its first moment: the file, or how many. */
export function kinFilesUploading(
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
export function kinFilesNotUploaded(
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
export function kinFilesUploadRefused(
  files: ReadonlyArray<{ readonly name: string; readonly size: number }>,
  resolve: M = mSource,
): string | null {
  const tooLarge = files.find((file) => file.size > KIN_FILES_MAX_BYTES);
  if (tooLarge !== undefined)
    return resolve(
      msg`${{ name: tooLarge.name }} is larger than ${{ max: kinFileSize(KIN_FILES_MAX_BYTES, resolve) }}, so nothing was uploaded.`,
    );
  const empty = files.find((file) => file.size === 0);
  if (empty !== undefined)
    return resolve(msg`${{ name: empty.name }} is empty, so nothing was uploaded.`);
  return null;
}

/** Moving or copying into a folder: none into itself, below itself, or where it already is. */
/** The picker's way to put it in the folder open there, naming that folder: "Move to Archive". */
export const kinFilesPutLabel = (copy: boolean, folder: string, resolve: M = mSource) =>
  copy ? resolve(msg`Copy to ${{ folder }}`) : resolve(msg`Move to ${{ folder }}`);

/**
 * The host's refusal when the folder already holds that name ("…already on Avalon Flow's computer
 * there…"), in plain words naming both; any other refusal as the host said it.
 */
export function kinFilesClashText(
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

export function kinFilesPickerProblem(
  moving: ReadonlyArray<Pick<KinFileItem, "id" | "parentId">>,
  target: { readonly id: KinFileItem["id"]; readonly path: ReadonlyArray<KinFileStep> },
  copy: boolean,
  resolve: M = mSource,
): string | null {
  const chain = new Set([...target.path.map((step) => step.id), target.id]);
  if (moving.some((item) => chain.has(item.id))) return resolve(KIN_FILES.pickerInside);
  if (!copy && moving.every((item) => item.parentId === target.id))
    return resolve(KIN_FILES.pickerSame);
  return null;
}

/**
 * What the file viewer opens: a Files item by its id, or a written doc by its key, which every
 * older link (a chat chip, an invoice, a Docs bookmark) carries. A section scrolls the doc to it.
 */
export type KinFileViewerTarget =
  | { readonly _tag: "file"; readonly id: KinFileId }
  | { readonly _tag: "doc"; readonly key: KinRecordKey; readonly section?: string };

const isFileId = Schema.is(KinFileId);
const isDocKey = Schema.is(KinRecordKey);

/** The viewer's target from an address: `file`, else `doc` with its `section`; null for neither. */
export function kinFileViewerTarget(search: {
  readonly file?: unknown;
  readonly doc?: unknown;
  readonly section?: unknown;
}): KinFileViewerTarget | null {
  if (isFileId(search.file)) return { _tag: "file", id: search.file };
  if (!isDocKey(search.doc)) return null;
  const section =
    typeof search.section === "string" && search.section !== "" ? search.section : null;
  return { _tag: "doc", key: search.doc, ...(section === null ? {} : { section }) };
}

export interface KinFileVersionView {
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
   * The line to bring back (`kin.files.bringBack`): any earlier version whose copy Files keeps
   * (30 days, or longer while a change names it). It comes back as a new version.
   */
  readonly bringBack: string | null;
  /** An earlier version whose copy is gone, so nothing can bring it back. */
  readonly gone: boolean;
}

/**
 * A file's versions, newest first, from its own Activity lines (`kin.files.activity { fileId }`):
 * each save that made or replaced its bytes and wasn't undone, with who made it and when.
 */
export function kinFileVersions(
  changes: ReadonlyArray<KinFileChange>,
  names: KinWhoNames,
  now: Date,
  resolve: M = mSource,
): ReadonlyArray<KinFileVersionView> {
  const saves = changes.filter(
    (line) =>
      (line.op === "make" || line.op === "write" || line.op === "copy") &&
      line.undoneBy === undefined,
  );
  // A save that undid another, like one Bring this back made, brought an earlier version back.
  const restored = (line: KinFileChange) =>
    line.broughtBack === true || changes.some((one) => one.undoneBy === line.batchId);
  return saves.map((line, index) => ({
    id: line.id,
    at: line.at,
    who: kinFileAuthor(line.by, names, resolve),
    when: kinFileWhen(line.at, now, resolve),
    what:
      line.op === "make" || line.op === "copy"
        ? resolve(KIN_FILES.versionFirst)
        : restored(line)
          ? resolve(KIN_FILES.broughtBack)
          : resolve(KIN_FILES.versionSaved),
    current: index === 0,
    bringBack: index > 0 && line.copy === "kept" ? line.id : null,
    gone: index > 0 && line.copy === "gone",
  }));
}
