import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import {
  IsoDateTime,
  AvalonText,
  AvalonTrimmedText,
  NonNegativeInt,
  PositiveInt,
} from "./baseSchemas.ts";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "./chatAttachment.ts";
import {
  AvalonAgentId,
  AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonFileId,
  AvalonLabelText,
  AvalonMessageFileChip,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordName,
} from "./avalonChat.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

/**
 * Files: the company's folder tree. Real files on Avalon's computer are the truth; the host's index
 * gives each item a stable id, who may open it, what points at it, and its history. Clients never
 * see a path on disk: they call by id and open bytes through the asset route, checked per viewer.
 */

/** Who may open a folder or a file: its folder's whole team, or the owners alone. */
export const AvalonFileAudience = Schema.Literals(["team", "owners"]);
export type AvalonFileAudience = typeof AvalonFileAudience.Type;

export const AvalonFileKind = Schema.Literals(["folder", "file"]);
export type AvalonFileKind = typeof AvalonFileKind.Type;

/** One name in Files: a single line, never a path. The host checks the rest. */
export const AvalonFileName = AvalonLabelText.check(Schema.isMaxLength(255));
export type AvalonFileName = typeof AvalonFileName.Type;

/** Who made a change: a person, an agent for the person its turn was for, or Avalon itself. */
export const AvalonFileBy = Schema.Union([
  Schema.TaggedStruct("person", {
    personId: AvalonPersonId,
    /** Through one of the person's coding-agent keys, not their own hand. */
    codingAgent: Schema.optional(AvalonText),
  }),
  Schema.TaggedStruct("agent", { agentId: AvalonAgentId, for: Schema.optional(AvalonPersonId) }),
  Schema.TaggedStruct("system", {}),
]);
export type AvalonFileBy = typeof AvalonFileBy.Type;

/** A crumb of the path a person can walk back up. */
export const AvalonFileStep = Schema.Struct({ id: AvalonFileId, name: AvalonText });
export type AvalonFileStep = typeof AvalonFileStep.Type;

/** One folder or file as this viewer sees it. */
export const AvalonFileItem = Schema.Struct({
  id: AvalonFileId,
  kind: AvalonFileKind,
  /** Empty for the top of the tree. */
  name: AvalonText,
  parentId: Schema.NullOr(AvalonFileId),
  /** Who may open it now: the narrowest of its folders and its own label. */
  audience: AvalonFileAudience,
  /** Its own label, or Avalon's own owners-only mark, is narrower than its folder's: the lock badge. */
  narrower: Schema.optional(Schema.Literal(true)),
  /** Avalon's own owners-only mark the host never lifts (Money's, From mail's, from outside). */
  ownersFixed: Schema.optional(Schema.Literal(true)),
  /** A folder Avalon made and files into by role; a person may still rename or move it. */
  role: Schema.optional(AvalonTrimmedText),
  /** This folder is or contains a filing home only an owner can move to Trash. */
  canTrash: Schema.optional(Schema.Literal(false)),
  /** Open to this viewer through a Space's record, where it is changed; here it is only read. */
  bySpace: Schema.optional(Schema.Literal(true)),
  /** An Avalon document: it opens in the doc reader, with its history. */
  doc: Schema.optional(
    Schema.Struct({
      key: AvalonRecordKey,
      /** The company's What we sell, which Files › Company pins. */
      whatWeSell: Schema.optional(Schema.Literal(true)),
      /** Actions the host allows this viewer on this doc; omitted when all three are allowed. */
      can: Schema.optional(
        Schema.Struct({
          rename: Schema.Boolean,
          move: Schema.Boolean,
          trash: Schema.Boolean,
        }),
      ),
    }),
  ),
  bytes: Schema.optional(NonNegativeInt),
  mimeType: Schema.optional(AvalonTrimmedText),
  /** Came from outside the company, such as a mail attachment. */
  untrusted: Schema.optional(Schema.Literal(true)),
  /** Rendered outside-read source when saved by an agent after reading outside text. */
  afterReading: Schema.optional(Schema.String),
  changedAt: IsoDateTime,
  changedBy: AvalonFileBy,
  /**
   * In Trash: who put it there and how many days it is kept; no days for a doc deleted in Docs
   * before Files held it, kept until a person deletes it.
   */
  trashed: Schema.optional(
    Schema.Struct({
      at: IsoDateTime,
      by: AvalonFileBy,
      daysLeft: Schema.optional(NonNegativeInt),
      /** A record holds it, so it is kept until it is taken off there. Told to the owners alone. */
      onRecord: Schema.optional(Schema.Literal(true)),
    }),
  ),
});
export type AvalonFileItem = typeof AvalonFileItem.Type;

export const AVALON_FILES_TRASH_DAYS = 30;
/** Where a file's bytes are fetched: `${AVALON_FILES_ROUTE}/<org>/<file id>`, never a shared link. */
export const AVALON_FILES_ROUTE = "/api/avalon/files";

export const AvalonFilesListInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** The folder to open; the top of the tree when absent. */
  folderId: Schema.optional(AvalonFileId),
  /** Trash, or the most recently changed files, instead of a folder. */
  view: Schema.optional(Schema.Literals(["trash", "recent"])),
  /**
   * Instead of `folderId`, the folder a client's or project's files are filed in, by its id:
   * none (an empty list) until one is filed there, or when this reader can't open it.
   */
  filedUnder: Schema.optional(AvalonRecordName),
});
export type AvalonFilesListInput = typeof AvalonFilesListInput.Type;
const TrashRevision = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export const AvalonFilesListResult = Schema.Struct({
  /** The exact Trash page shown, absent on hosts that only compare counts. */
  trashRevision: Schema.optional(TrashRevision),
  /** The folder opened; absent for Trash and Recent. */
  folder: Schema.optional(AvalonFileItem),
  /** From the top down to the folder's parent. */
  path: Schema.Array(AvalonFileStep),
  items: Schema.Array(AvalonFileItem),
});
export type AvalonFilesListResult = typeof AvalonFilesListResult.Type;

/** By id, or by the path a person reads, such as `Clients/Harbourline/Brief.md`. */
export const AvalonFilesGetInput = Schema.Union([
  Schema.Struct({ orgId: AvalonOrgId, id: AvalonFileId }),
  Schema.Struct({ orgId: AvalonOrgId, path: AvalonText.check(Schema.isMaxLength(4096)) }),
]);
export type AvalonFilesGetInput = typeof AvalonFilesGetInput.Type;
export const AvalonFilesGetResult = Schema.Struct({
  item: AvalonFileItem,
  path: Schema.Array(AvalonFileStep),
  /**
   * Its bytes: `url` is a path on this host under AVALON_FILES_ROUTE, fetched with the reader's own
   * session (cookie, or the device's token), checked on every fetch and always a download.
   */
  open: Schema.optional(
    Schema.Struct({
      url: AvalonTrimmedText,
      name: AvalonTrimmedText,
      mimeType: AvalonTrimmedText,
      bytes: NonNegativeInt,
    }),
  ),
});
export type AvalonFilesGetResult = typeof AvalonFilesGetResult.Type;

export const AvalonFilesSearchInput = Schema.Struct({
  orgId: AvalonOrgId,
  query: AvalonTrimmedText.check(Schema.isMaxLength(200)),
  limit: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(100))),
});
export type AvalonFilesSearchInput = typeof AvalonFilesSearchInput.Type;
export const AvalonFilesSearchResult = Schema.Struct({
  hits: Schema.Array(Schema.Struct({ item: AvalonFileItem, path: Schema.Array(AvalonFileStep) })),
});
export type AvalonFilesSearchResult = typeof AvalonFilesSearchResult.Type;

export const AvalonFilesMakeFolderInput = Schema.Struct({
  orgId: AvalonOrgId,
  parentId: AvalonFileId,
  name: AvalonFileName,
});
export type AvalonFilesMakeFolderInput = typeof AvalonFilesMakeFolderInput.Type;

/** Uploads still pending from `attachments.createUploadUrl`; the host claims them into the folder. */
export const AvalonFilesUploadInput = Schema.Struct({
  orgId: AvalonOrgId,
  parentId: AvalonFileId,
  attachments: Schema.Array(AvalonAttachment).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(PROVIDER_SEND_TURN_MAX_ATTACHMENTS),
  ),
  /**
   * For a file this same person put in this folder under the same name: `ask` answers `again` and
   * keeps nothing yet, `version` saves over it as its next version. Absent or `beside`, and beside
   * anyone else's always, the new one is numbered.
   */
  same: Schema.optional(Schema.Literals(["ask", "version", "beside"])),
});
export type AvalonFilesUploadInput = typeof AvalonFilesUploadInput.Type;

/**
 * Moving or copying into a folder more people may open widens who sees the items. The host asks
 * first; the person then chooses to let them see it, or to keep each item's narrower label.
 */
export const AvalonFilesWhenWider = Schema.Literals(["widen", "keepNarrow"]);
export type AvalonFilesWhenWider = typeof AvalonFilesWhenWider.Type;

const ids = Schema.Array(AvalonFileId).check(Schema.isMinLength(1), Schema.isMaxLength(200));
/**
 * A widening plan the host made when it answered `wider`. The tap sends only its id: the host runs
 * the plan it stored, for the person it showed it to, once, before it expires, and only if nothing
 * in it changed; otherwise nothing changes and it answers `wider` with a new plan.
 */
export const AvalonFilePlanId = Schema.String.check(Schema.isPattern(/^fp-[0-9a-f-]{36}$/));
export type AvalonFilePlanId = typeof AvalonFilePlanId.Type;
export const AvalonFilePlan = Schema.optional(AvalonFilePlanId);
const plan = AvalonFilePlan;
export const AvalonFilesMoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  ids,
  toId: AvalonFileId,
  whenWider: Schema.optional(AvalonFilesWhenWider),
  /** With `widen`. */
  plan,
});
export type AvalonFilesMoveInput = typeof AvalonFilesMoveInput.Type;
export const AvalonFilesRenameInput = Schema.Struct({
  orgId: AvalonOrgId,
  id: AvalonFileId,
  name: AvalonFileName,
});
export type AvalonFilesRenameInput = typeof AvalonFilesRenameInput.Type;
export const AvalonFilesIdsInput = Schema.Struct({ orgId: AvalonOrgId, ids });
export type AvalonFilesIdsInput = typeof AvalonFilesIdsInput.Type;

/** What one tap changed, as one batch Undo reverses; `placed` says where a restore put each. */
export const AvalonFilesChanged = Schema.TaggedStruct("changed", {
  batchId: AvalonTrimmedText,
  /** It was so already: nothing changed, so there is nothing to undo. */
  already: Schema.optional(Schema.Literal(true)),
  items: Schema.Array(AvalonFileItem),
  placed: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: AvalonFileId,
        folder: AvalonFileStep,
        /** Its old folder is gone, so it went to the nearest one that is still there. */
        elsewhere: Schema.Boolean,
        /** Renamed, as its old name was taken there. */
        renamed: Schema.optional(AvalonTrimmedText),
      }),
    ),
  ),
});
export type AvalonFilesChanged = typeof AvalonFilesChanged.Type;
/** Nothing changed yet: these people would gain sight of the items, so the person chooses. */
export const AvalonFilesWider = Schema.TaggedStruct("wider", {
  /** False when even owners-only would admit someone outside the original audience. */
  canKeepNarrow: Schema.optional(Schema.Boolean),
  gains: Schema.Array(Schema.Struct({ personId: AvalonPersonId, name: AvalonText })),
  /** It holds prices: whoever its place is open to, only people with Money can open it. */
  priced: Schema.optional(Schema.Literal(true)),
  /** True when earlier versions stay private to owners after sharing. */
  historyKept: Schema.optional(Schema.Literal(true)),
  /** The plan the person's tap confirms, by this id alone. */
  planId: AvalonFilePlanId,
});
export type AvalonFilesWider = typeof AvalonFilesWider.Type;
/** Nothing changed yet: this person's own files of these names are there already (`same: "ask"`). */
export const AvalonFilesAgain = Schema.TaggedStruct("again", { names: Schema.Array(AvalonText) });
export type AvalonFilesAgain = typeof AvalonFilesAgain.Type;
export const AvalonFilesUploadResult = Schema.Union([AvalonFilesChanged, AvalonFilesAgain]);
export type AvalonFilesUploadResult = typeof AvalonFilesUploadResult.Type;
export const AvalonFilesChangeResult = Schema.Union([AvalonFilesChanged, AvalonFilesWider]);
export type AvalonFilesChangeResult = typeof AvalonFilesChangeResult.Type;

/** Old clients omit the revision; the host refuses their tap with an update message. */
export const AvalonFilesEmptyTrashInput = Schema.Struct({
  orgId: AvalonOrgId,
  count: PositiveInt,
  trashRevision: Schema.optional(TrashRevision),
});
export type AvalonFilesEmptyTrashInput = typeof AvalonFilesEmptyTrashInput.Type;
export const AvalonFilesEmptyTrashResult = Schema.Struct({ removed: NonNegativeInt });
export type AvalonFilesEmptyTrashResult = typeof AvalonFilesEmptyTrashResult.Type;

export const AvalonFilesSetAudienceInput = Schema.Struct({
  orgId: AvalonOrgId,
  id: AvalonFileId,
  audience: AvalonFileAudience,
  plan,
});
export type AvalonFilesSetAudienceInput = typeof AvalonFilesSetAudienceInput.Type;
/** A file's own label: `owners` keeps it to the owners whatever its folder; `null` clears it. */
export const AvalonFilesLabelInput = Schema.Struct({
  orgId: AvalonOrgId,
  id: AvalonFileId,
  label: Schema.NullOr(Schema.Literal("owners")),
  plan,
});
export type AvalonFilesLabelInput = typeof AvalonFilesLabelInput.Type;

export const AvalonFilesUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  batchId: AvalonTrimmedText,
  plan,
});
export type AvalonFilesUndoInput = typeof AvalonFilesUndoInput.Type;
/** One earlier version of a file, by its Activity line, written back as a new version. */
export const AvalonFilesBringBackInput = Schema.Struct({
  orgId: AvalonOrgId,
  fileId: AvalonFileId,
  version: AvalonTrimmedText,
});
export type AvalonFilesBringBackInput = typeof AvalonFilesBringBackInput.Type;

export const AvalonFileOp = Schema.Literals([
  "make",
  "write",
  "move",
  "copy",
  "rename",
  "trash",
  "restore",
  "label",
  "purge",
]);
export type AvalonFileOp = typeof AvalonFileOp.Type;
/** One line of Activity: "Finance moved Brief.md to Clients › Harbourline · 14:02 · Undo". */
export const AvalonFileChange = Schema.Struct({
  /** This line's handle, and the cursor for the page after it; it carries no count. */
  id: AvalonTrimmedText,
  batchId: AvalonTrimmedText,
  at: IsoDateTime,
  by: AvalonFileBy,
  op: AvalonFileOp,
  item: Schema.Struct({ id: AvalonFileId, name: AvalonText, kind: AvalonFileKind }),
  /** The folders it left and went to, where this viewer may open them. */
  from: Schema.optional(AvalonFileStep),
  to: Schema.optional(AvalonFileStep),
  /** The batch was undone, by the batch named. */
  undoneBy: Schema.optional(AvalonTrimmedText),
  /** This viewer may undo the batch now. */
  undoable: Schema.optional(Schema.Literal(true)),
  /** A version whose bytes the file doesn't hold now: whether Files still keeps their copy. */
  copy: Schema.optional(Schema.Literals(["kept", "gone"])),
  /** This version brought an earlier one back. */
  broughtBack: Schema.optional(Schema.Literal(true)),
});
export type AvalonFileChange = typeof AvalonFileChange.Type;
export const AvalonFilesActivityInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** Only changes to this folder's own items. */
  folderId: Schema.optional(AvalonFileId),
  /**
   * Only this file's own lines: its versions are its `make` and `write` lines, newest first, each
   * with who made it (`by`: the person, or the agent and the person it worked for) and when.
   */
  fileId: Schema.optional(AvalonFileId),
  who: Schema.optional(Schema.Literals(["everyone", "agents", "people"])),
  /** Older than the line with this id, for the next page. */
  before: Schema.optional(AvalonTrimmedText),
  limit: Schema.optional(PositiveInt.check(Schema.isLessThanOrEqualTo(200))),
});
export type AvalonFilesActivityInput = typeof AvalonFilesActivityInput.Type;
export const AvalonFilesActivityResult = Schema.Struct({ changes: Schema.Array(AvalonFileChange) });
export type AvalonFilesActivityResult = typeof AvalonFilesActivityResult.Type;

export const AvalonFilesSubscribeInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonFilesSubscribeInput = typeof AvalonFilesSubscribeInput.Type;
/** What this viewer may see changed: read again. No data rides on it. */
export const AvalonFilesEvent = Schema.TaggedStruct("changed", { rev: NonNegativeInt });
export type AvalonFilesEvent = typeof AvalonFilesEvent.Type;

/** Files as a reader sees them: an Avalon link opened, or the composer's chips before sending. */
export const AvalonFilesChipsInput = Schema.Struct({
  orgId: AvalonOrgId,
  ids: Schema.Array(AvalonFileId).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type AvalonFilesChipsInput = typeof AvalonFilesChipsInput.Type;
export const AvalonFilesChipsResult = Schema.Struct({ chips: Schema.Array(AvalonMessageFileChip) });
export type AvalonFilesChipsResult = typeof AvalonFilesChipsResult.Type;

/** Before sending: who in the chat could not open each file, so the sender is warned first. */
export const AvalonFilesReachInput = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  ids: Schema.Array(AvalonFileId).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});
export type AvalonFilesReachInput = typeof AvalonFilesReachInput.Type;
export const AvalonFilesReachResult = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      id: AvalonFileId,
      cannotOpen: Schema.Array(Schema.Struct({ personId: AvalonPersonId, name: AvalonText })),
    }),
  ),
});
export type AvalonFilesReachResult = typeof AvalonFilesReachResult.Type;

/** Where Avalon's index and the disk disagree, found by the sweep or this check. */
export const AvalonFilesProblem = Schema.Struct({
  id: Schema.optional(AvalonFileId),
  /** As a person reads it, from the top of the tree. */
  path: AvalonText,
  problem: Schema.Literals(["missing", "changed", "not_a_folder", "link", "unknown"]),
});
export type AvalonFilesProblem = typeof AvalonFilesProblem.Type;
export const AvalonFilesCheckInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonFilesCheckInput = typeof AvalonFilesCheckInput.Type;
export const AvalonFilesCheckResult = Schema.Struct({
  checkedAt: IsoDateTime,
  problems: Schema.Array(AvalonFilesProblem),
});
export type AvalonFilesCheckResult = typeof AvalonFilesCheckResult.Type;

const AVALON_FILES_WS_METHODS = {
  list: "avalon.files.list",
  get: "avalon.files.get",
  search: "avalon.files.search",
  makeFolder: "avalon.files.makeFolder",
  upload: "avalon.files.upload",
  move: "avalon.files.move",
  copy: "avalon.files.copy",
  rename: "avalon.files.rename",
  trash: "avalon.files.trash",
  restore: "avalon.files.restore",
  emptyTrash: "avalon.files.emptyTrash",
  setAudience: "avalon.files.setAudience",
  label: "avalon.files.label",
  undo: "avalon.files.undo",
  bringBack: "avalon.files.bringBack",
  activity: "avalon.files.activity",
  subscribe: "avalon.files.subscribe",
  chips: "avalon.files.chips",
  reach: "avalon.files.reach",
  check: "avalon.files.check",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
const change = { success: AvalonFilesChangeResult, error } as const;
export const AvalonFilesRpcs = [
  Rpc.make(AVALON_FILES_WS_METHODS.list, {
    payload: AvalonFilesListInput,
    success: AvalonFilesListResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.get, {
    payload: AvalonFilesGetInput,
    success: AvalonFilesGetResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.search, {
    payload: AvalonFilesSearchInput,
    success: AvalonFilesSearchResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.makeFolder, { payload: AvalonFilesMakeFolderInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.upload, {
    payload: AvalonFilesUploadInput,
    success: AvalonFilesUploadResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.move, { payload: AvalonFilesMoveInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.copy, { payload: AvalonFilesMoveInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.rename, { payload: AvalonFilesRenameInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.trash, { payload: AvalonFilesIdsInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.restore, { payload: AvalonFilesIdsInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.emptyTrash, {
    payload: AvalonFilesEmptyTrashInput,
    success: AvalonFilesEmptyTrashResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.setAudience, {
    payload: AvalonFilesSetAudienceInput,
    ...change,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.label, { payload: AvalonFilesLabelInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.undo, { payload: AvalonFilesUndoInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.bringBack, { payload: AvalonFilesBringBackInput, ...change }),
  Rpc.make(AVALON_FILES_WS_METHODS.activity, {
    payload: AvalonFilesActivityInput,
    success: AvalonFilesActivityResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.subscribe, {
    payload: AvalonFilesSubscribeInput,
    success: AvalonFilesEvent,
    error,
    stream: true,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.chips, {
    payload: AvalonFilesChipsInput,
    success: AvalonFilesChipsResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.reach, {
    payload: AvalonFilesReachInput,
    success: AvalonFilesReachResult,
    error,
  }),
  Rpc.make(AVALON_FILES_WS_METHODS.check, {
    payload: AvalonFilesCheckInput,
    success: AvalonFilesCheckResult,
    error,
  }),
] as const;

export const AVALON_FILES_RPC_SCOPES = {
  [AVALON_FILES_WS_METHODS.list]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.get]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.search]: AuthAvalonChatScope,
  // Each change below moves, copies or labels files the person may already open; none starts
  // agent work. Widening is the person's own choice on the move, never a default.
  [AVALON_FILES_WS_METHODS.makeFolder]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.upload]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.move]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.copy]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.rename]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.trash]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.restore]: AuthAvalonChatScope,
  // Deletes for good: the owner level's own tap, as the host checks again.
  [AVALON_FILES_WS_METHODS.emptyTrash]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.setAudience]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.label]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.undo]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.bringBack]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.activity]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.subscribe]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.chips]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.reach]: AuthAvalonChatScope,
  [AVALON_FILES_WS_METHODS.check]: AuthAvalonChatScope,
} as const;
