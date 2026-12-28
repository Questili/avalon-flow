import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonNextPageCursor, AvalonPageInputFields, AvalonRequestId } from "./avalonSchemas.ts";
import { AvalonConnectionId } from "./avalonConnections.ts";
import { AvalonEmbed } from "./avalonEmbed.ts";
import { AvalonFilePlan, AvalonFilesWider } from "./avalonFiles.ts";
import { AvalonMemoryItemId, AvalonWorkerId } from "./avalonLead.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonDocSectionId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordName,
  AvalonText,
  AvalonTrimmedText,
  AvalonWidgetId,
} from "./avalonChat.ts";
import {
  AvalonRecordChangeVia,
  AvalonRecordId,
  AvalonRecordKey,
  AvalonLinkedFromFields,
  AvalonRecordLink,
  AvalonRecordRef,
  AvalonWorkActor,
  AvalonWorkPrincipal,
} from "./avalonWork.ts";

/**
 * Docs: entries in the built-in Docs list whose point is a versioned body. Agents write and edit
 * them; people read, compare and restore. Every version is kept whole. Owner only for now.
 */

/** One heading and the text under it, up to the next heading of any level. */
export const AvalonDocSection = Schema.Struct({
  id: AvalonDocSectionId,
  /** The heading's text; empty for `top`, the text before the first heading. */
  title: AvalonText,
  /** 1 to 6 for a heading, 0 for `top`. */
  level: NonNegativeInt,
  chars: NonNegativeInt,
  /** Of the section's exact text: an agent's edit names the hash it read. */
  hash: TrimmedNonEmptyString,
});
export type AvalonDocSection = typeof AvalonDocSection.Type;

/** Markdown written by agents, or a file a worker made from a recipe (a PDF, sheet, deck, image). */
export const AvalonDocBodyKind = Schema.Literals(["markdown", "file"]);
export type AvalonDocBodyKind = typeof AvalonDocBodyKind.Type;

export const AvalonDocVersionKind = Schema.Literals(["created", "edited", "rewritten", "restored"]);
export type AvalonDocVersionKind = typeof AvalonDocVersionKind.Type;

/** What an edit did, by operation; the text itself is in the version. */
export const AvalonDocOperation = Schema.Struct({
  op: Schema.Literals([
    "create",
    "replace_section",
    "insert_after",
    "append",
    "replace_phrase",
    "retitle",
    "rewrite",
    "restore",
  ]),
  section: Schema.optional(AvalonDocSectionId),
});
export type AvalonDocOperation = typeof AvalonDocOperation.Type;

/**
 * Who made a version and in answer to what, set by the server from stored rows, never from what
 * an agent wrote: the agent's turn, its chat, the message it answered and who wrote that, and
 * whether only the owner could read the turn.
 */
export const AvalonDocProvenance = Schema.Struct({
  by: AvalonWorkActor,
  via: AvalonRecordChangeVia,
  /** The agent's turn. */
  wakeupId: Schema.NullOr(TrimmedNonEmptyString),
  chatId: Schema.NullOr(AvalonChatId),
  answered: Schema.NullOr(
    Schema.Struct({ messageId: AvalonMessageId, author: AvalonWorkPrincipal }),
  ),
  audience: Schema.NullOr(Schema.Literals(["owner_only", "shared"])),
});
export type AvalonDocProvenance = typeof AvalonDocProvenance.Type;

/**
 * A generated file, as Avalon took it back from the worker: open it through the asset route with
 * `attachmentId`, `name` and `mimeType`. Everything here is set by the server from the job's
 * stored row and the file's own bytes, never from what the worker reported.
 */
export const AvalonDocFile = Schema.Struct({
  source: Schema.optional(
    Schema.Struct({
      kind: Schema.Literal("mail"),
      from: Schema.NullOr(Schema.String),
      date: Schema.NullOr(Schema.String),
      untrusted: Schema.Literal(true),
      privateTo: Schema.optional(AvalonPersonId),
      /** Saved for a teammate from a company mailbox handed to them: theirs too while they hold it. */
      heldBy: Schema.optional(
        Schema.Struct({ personId: AvalonPersonId, connectionId: AvalonConnectionId }),
      ),
    }),
  ),
  attachmentId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  mimeType: TrimmedNonEmptyString,
  bytes: NonNegativeInt,
  sha256: TrimmedNonEmptyString,
  /** A PDF's page count when it could be read cheaply. */
  pages: Schema.NullOr(PositiveInt),
  /** The recipe and the workspace commit it ran at; `null` for a one-off file. */
  recipe: Schema.NullOr(
    Schema.Struct({ name: TrimmedNonEmptyString, commit: TrimmedNonEmptyString }),
  ),
  /** Of the exact inputs the server gave the worker. */
  inputsHash: TrimmedNonEmptyString,
  workerId: AvalonWorkerId,
  /** The issued number it carries; `null` with `draft` for a draft. */
  number: Schema.NullOr(TrimmedNonEmptyString),
  draft: Schema.Boolean,
});
export type AvalonDocFile = typeof AvalonDocFile.Type;

/** One line of a doc's history: "Updated 14:02 by Growth lead · Moved the launch to 14 Dec". */
export const AvalonDocVersion = Schema.Struct({
  version: PositiveInt,
  at: IsoDateTime,
  kind: AvalonDocVersionKind,
  title: AvalonTrimmedText,
  summary: AvalonText,
  /** The version this one was made from; `null` for the first. */
  baseVersion: Schema.NullOr(PositiveInt),
  /** For a restore, the version brought back. */
  restoredFrom: Schema.NullOr(PositiveInt),
  operations: Schema.Array(AvalonDocOperation),
  chars: NonNegativeInt,
  provenance: AvalonDocProvenance,
  /** The version's file, for a `file` doc. */
  file: Schema.optional(AvalonDocFile),
  /** Set when this version was saved in a turn that had read outside text; rendered for the viewer. */
  afterReading: Schema.optional(Schema.String),
  /** False when the version before this one is hidden from the viewer. */
  hasPrevious: Schema.optional(Schema.Boolean),
});
export type AvalonDocVersion = typeof AvalonDocVersion.Type;

/** What a doc is, set by the agent that writes it and changed by the owner. */
export const AVALON_DOC_KINDS = [
  "prd",
  "proposal",
  "quote",
  "spec",
  "notes",
  "report",
  "playbook",
  "policy",
  "other",
] as const;
export const AvalonDocKind = Schema.Literals(AVALON_DOC_KINDS);
export type AvalonDocKind = typeof AvalonDocKind.Type;

/** One row of the Docs screen. Group by `party`, `project` or `owner` on the client. */
export const AvalonDocRow = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  /** The agent or person who keeps it current. */
  owner: AvalonWorkPrincipal,
  party: Schema.optional(AvalonRecordRef),
  project: Schema.optional(AvalonRecordRef),
  /** Absent from hosts before kinds; a doc nobody gave a kind is `other`. */
  kind: Schema.optional(AvalonDocKind),
  /** Filed as the company's own, not a client's: playbooks, policies. Never with a client or project. */
  company: Schema.optional(Schema.Literal(true)),
  sensitive: Schema.Boolean,
  /** True when its client or project is labelled sensitive, whatever its own label says. */
  sensitiveInherited: Schema.optional(Schema.Literal(true)),
  /** The owner shared it with the team: members who can see Docs read it. */
  shared: Schema.optional(Schema.Literal(true)),
  archived: Schema.Boolean,
  /** For a deleted (archived) doc: who deleted it and when. Absent from older hosts. */
  deleted: Schema.optional(Schema.Struct({ at: IsoDateTime, by: AvalonWorkActor })),
  /** This viewer may delete it, or bring it back (Trash and Restore in Files); the host decides again. */
  deletable: Schema.optional(Schema.Literal(true)),
  fileable: Schema.optional(Schema.Literal(true)),
  /** The company's What we sell, pinned first in Docs. */
  whatWeSell: Schema.optional(Schema.Literal(true)),
  /** An agent's character, which its page changes; the phone's Docs leaves it out. */
  character: Schema.optional(Schema.Literal(true)),
  bodyKind: AvalonDocBodyKind,
  /** The latest version, with its "what changed" line. */
  latest: AvalonDocVersion,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  rev: NonNegativeInt,
});
export type AvalonDocRow = typeof AvalonDocRow.Type;

/** A list row's latest version as `acceptSlimLatest` sends it: what the row's line says. */
export const AvalonDocLatestSlim = Schema.Struct({
  version: PositiveInt,
  at: IsoDateTime,
  kind: AvalonDocVersionKind,
  summary: AvalonText,
  provenance: Schema.Struct({ by: AvalonWorkActor }),
  askedBy: Schema.optional(AvalonPersonId),
  afterReading: Schema.optional(Schema.String),
});
export type AvalonDocLatestSlim = typeof AvalonDocLatestSlim.Type;

/** A row of a doc list (a coding agent's `find`): the full latest version unless the client asked for the slim one. */
export const AvalonDocListRow = Schema.Struct({
  ...AvalonDocRow.fields,
  latest: Schema.Union([AvalonDocVersion, AvalonDocLatestSlim]),
  /** To owner-level readers: the teammate whose draft it is, while it reads "Me and owners". */
  draftOf: Schema.optional(Schema.Struct({ name: Schema.String })),
});
export type AvalonDocListRow = typeof AvalonDocListRow.Type;

/** A doc at one version, for the reader and its contents sheet. */
/**
 * What one `avalon_chart` or `avalon_visual` block of a doc's body draws, in the order the blocks
 * appear. `broken` says why a block can't be drawn, so the rest still line up.
 */
export const AvalonDocEmbed = AvalonEmbed;
export type AvalonDocEmbed = AvalonEmbed;

const DocReaders = Schema.Literals(["draft", "owners", "team"]);

export const AvalonDocDetail = Schema.Struct({
  ...AvalonDocRow.fields,
  /** The version shown: the latest unless one was asked for. */
  version: AvalonDocVersion,
  lookedAt: Schema.optional(Schema.NullOr(IsoDateTime)),
  sinceLooked: Schema.optional(
    Schema.Struct({
      total: NonNegativeInt,
      from: PositiveInt,
      versions: Schema.Array(AvalonDocLatestSlim).check(Schema.isMaxLength(3)),
    }),
  ),
  body: AvalonText,
  outline: Schema.Array(AvalonDocSection),
  links: Schema.Array(AvalonRecordLink),
  ...AvalonLinkedFromFields,
  /** This doc's latest change number: compare with a `changed` event's. */
  seq: NonNegativeInt,
  /** Absent from servers that draw no blocks. */
  embeds: Schema.optional(Schema.Array(AvalonDocEmbed)),
  /** This reader may change a section by hand (`avalon.docs.editSection`); the host decides again. */
  editable: Schema.optional(Schema.Literal(true)),
  /**
   * Private by its kind alone, no person's label. `reader`: the teammate whose priced draft it is,
   * while they still read it; `you` when that is this reader. Absent from older hosts.
   */
  kindLabel: Schema.optional(
    Schema.Struct({
      reader: Schema.optional(
        Schema.Struct({ name: Schema.String, you: Schema.optional(Schema.Literal(true)) }),
      ),
    }),
  ),
  /**
   * To owner-level readers: the teammate it was drafted for, who reads it again once it is not
   * private and loses it once an owner labels it, unless the label is their own. Absent from older hosts.
   */
  draftOf: Schema.optional(Schema.Struct({ name: Schema.String })),
  readers: Schema.optional(DocReaders),
  readersCan: Schema.optional(Schema.Array(DocReaders)),
  /** It holds prices: opened to the team, only people with Money can open it. */
  priced: Schema.optional(Schema.Literal(true)),
});
export type AvalonDocDetail = typeof AvalonDocDetail.Type;

/**
 * Sent with a change of who can open a doc, which asks before it lets anyone in: `asks` says this
 * client can show that. The host refuses to open a doc for an old client, which omits it, with an
 * update message.
 */
const opening = {
  asks: Schema.optional(Schema.Literal(true)),
  plan: AvalonFilePlan,
};
/**
 * The doc after a change of who can open it. With `wider` nothing changed yet: these people would
 * gain it, and the same change with its plan goes through. `batchId` is what `avalon.files.undo` takes.
 */
export const AvalonDocSight = Schema.Struct({
  ...AvalonDocDetail.fields,
  wider: Schema.optional(AvalonFilesWider),
  batchId: Schema.optional(AvalonTrimmedText),
});
export type AvalonDocSight = typeof AvalonDocSight.Type;

/** Most recently changed first. Archived docs only with `archived: true`. */
export const AvalonDocsListInput = Schema.Struct({
  orgId: AvalonOrgId,
  owner: Schema.optional(AvalonWorkPrincipal),
  /** The record it is filed under, by its id. */
  party: Schema.optional(AvalonRecordName),
  project: Schema.optional(AvalonRecordName),
  archived: Schema.optional(Schema.Boolean),
  /** Case-insensitive match on the title and the latest version's text. */
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  kind: Schema.optional(AvalonDocKind),
  /** `company`: the company's own docs. `unfiled`: no client, project or company. */
  home: Schema.optional(Schema.Literals(["company", "unfiled"])),
  /** `false` leaves out files made from a recipe, `true` lists only them; absent lists both. */
  files: Schema.optional(Schema.Boolean),
  /** Only docs changed at or after this time; `total` then counts those. */
  changedSince: Schema.optional(IsoDateTime),
  /** Only the company's What we sell, unarchived and seen by this viewer; none when there is none. */
  whatWeSell: Schema.optional(Schema.Boolean),
  /** Rows carry `AvalonDocLatestSlim`; the full version stays on `avalon.docs.get`. */
  acceptSlimLatest: Schema.optional(Schema.Boolean),
  ...AvalonPageInputFields,
});
export type AvalonDocsListInput = typeof AvalonDocsListInput.Type;
export const AvalonDocsListResult = Schema.Struct({
  docs: Schema.Array(AvalonDocListRow),
  total: NonNegativeInt,
  nextCursor: AvalonNextPageCursor,
  seq: NonNegativeInt,
  asOf: IsoDateTime,
});
export type AvalonDocsListResult = typeof AvalonDocsListResult.Type;

export const AvalonDocGetInput = Schema.Union([
  Schema.Struct({
    orgId: AvalonOrgId,
    key: AvalonRecordKey,
    version: Schema.optional(PositiveInt),
    /**
     * A long draft's chat card this read comes from: its viewer reads the version it holds
     * without the Docs place, if they still see the doc.
     */
    card: Schema.optional(AvalonWidgetId),
  }),
  Schema.Struct({
    orgId: AvalonOrgId,
    recordId: AvalonRecordId,
    version: Schema.optional(PositiveInt),
  }),
]);
export type AvalonDocGetInput = typeof AvalonDocGetInput.Type;

export const AvalonDocHistoryInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  ...AvalonPageInputFields,
});
export type AvalonDocHistoryInput = typeof AvalonDocHistoryInput.Type;
/** Newest first. */
export const AvalonDocHistory = Schema.Struct({
  versions: Schema.Array(AvalonDocVersion),
  nextCursor: AvalonNextPageCursor,
  seq: NonNegativeInt,
});
export type AvalonDocHistory = typeof AvalonDocHistory.Type;

/** `from` defaults to the version before `to`; `to` to the latest. */
export const AvalonDocDiffInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  from: Schema.optional(PositiveInt),
  to: Schema.optional(PositiveInt),
});
export type AvalonDocDiffInput = typeof AvalonDocDiffInput.Type;
/**
 * `patch` is a unified git patch of one file (`diff --git a/<key>.md b/<key>.md`, `---`/`+++`
 * and `@@` hunks), the format T3's diff viewers parse; empty when nothing differs.
 */
export const AvalonDocDiff = Schema.Struct({
  key: AvalonRecordKey,
  from: AvalonDocVersion,
  to: AvalonDocVersion,
  patch: AvalonText,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
  /** Ids in `to`'s outline whose text differs from `from`, or that are new. */
  changedSections: Schema.Array(AvalonDocSectionId),
  /** Ids in `from` that `to` no longer has. */
  removedSections: Schema.Array(AvalonDocSectionId),
});
export type AvalonDocDiff = typeof AvalonDocDiff.Type;

/** Brings back a version as a new one, so history is never rewritten and a restore is undoable. */
export const AvalonDocRestoreInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  version: PositiveInt,
  /** The latest version the owner saw; a newer one is refused as a conflict. */
  latest: PositiveInt,
});
export type AvalonDocRestoreInput = typeof AvalonDocRestoreInput.Type;

/**
 * One section changed by hand, as a new version: by the owner level, or anyone on the project
 * the doc is filed under. A section whose hash is no longer `hash` is refused, and nothing changes.
 */
export const AvalonDocEditSectionInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  section: AvalonDocSectionId,
  /** The section's hash in the outline that was read. */
  hash: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  /** Its new markdown; without a heading line the heading stays. */
  text: Schema.String.check(Schema.isMaxLength(200_000)),
  /** The same id and text again returns what that request made. */
  clientRequestId: AvalonRequestId,
});
export type AvalonDocEditSectionInput = typeof AvalonDocEditSectionInput.Type;

export const AvalonDocReadersInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  to: DocReaders,
  rev: Schema.optional(NonNegativeInt),
  ...opening,
});
export type AvalonDocReadersInput = typeof AvalonDocReadersInput.Type;

/** The owner level starts What we sell: Avalon writes its outline once, or brings an archived one back. */
export const AvalonDocStartWhatWeSellInput = Schema.Struct({
  orgId: AvalonOrgId,
});
export type AvalonDocStartWhatWeSellInput = typeof AvalonDocStartWhatWeSellInput.Type;

/** One input a recipe asks for, as its RECIPE.md declares it. */
export const AvalonRecipeInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  type: TrimmedNonEmptyString,
  required: Schema.Boolean,
  /** `agent` when the agent gives it; otherwise where Avalon reads the exact value. */
  from: TrimmedNonEmptyString,
  description: Schema.optional(AvalonText),
});
export type AvalonRecipeInput = typeof AvalonRecipeInput.Type;
/** A recipe in the company's workspace, read from its default branch. */
export const AvalonRecipe = Schema.Struct({
  name: TrimmedNonEmptyString,
  title: AvalonTrimmedText,
  description: AvalonText,
  inputs: Schema.Array(AvalonRecipeInput),
  outputs: Schema.Array(TrimmedNonEmptyString),
  /** The list whose entry it is made for, such as `invoices`. */
  list: Schema.NullOr(TrimmedNonEmptyString),
  numbered: Schema.Boolean,
  sensitive: Schema.Boolean,
  /** The one made for its list unless another is picked: the owner's choice, else its own. */
  default: Schema.optional(Schema.Literal(true)),
  /** Written in a turn that read something sensitive: its documents are labelled until cleared. */
  labelled: Schema.optional(Schema.Literal(true)),
  /** With a label: the recipe's images and PDFs, for the owner to look at before clearing it. */
  files: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  changedAt: Schema.NullOr(IsoDateTime),
  /** Avalon's starter, the agent whose worker changed it last, or the owner who undid a change. */
  changedBy: Schema.Union([
    Schema.TaggedStruct("starter", {}),
    Schema.TaggedStruct("agent", {
      agentId: AvalonAgentId,
      workerId: Schema.NullOr(AvalonWorkerId),
    }),
    Schema.TaggedStruct("owner", { personId: AvalonPersonId }),
  ]),
  commit: TrimmedNonEmptyString,
});
export type AvalonRecipe = typeof AvalonRecipe.Type;
export const AvalonRecipesInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonRecipesInput = typeof AvalonRecipesInput.Type;
export const AvalonRecipesResult = Schema.Struct({ recipes: Schema.Array(AvalonRecipe) });
export type AvalonRecipesResult = typeof AvalonRecipesResult.Type;

/**
 * The owner makes a recipe's document from a client, with no agent turn: "Make invoice" on an
 * entry, "Export month" on Money. Avalon gathers the inputs and renders it in the call. `preview`
 * renders without filing and returns the file itself, at most 5 MB.
 */
export const AvalonDocRenderInput = Schema.Struct({
  orgId: AvalonOrgId,
  recipe: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/)),
  /** The entry it is for, when the recipe reads one. */
  entry: Schema.optional(AvalonRecordName),
  /** Only the recipe's inputs that aren't read from stored rows, such as `month`. */
  inputs: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  /** A doc whose text the recipe lays out, such as a PRD as a PDF with `report`. */
  doc: Schema.optional(AvalonRecordKey),
  title: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(120))),
  preview: Schema.optional(Schema.Boolean),
  /** The same id again returns what that request made. */
  clientRequestId: AvalonRequestId,
});
export type AvalonDocRenderInput = typeof AvalonDocRenderInput.Type;
export const AvalonDocRenderResult = Schema.Struct({
  /** Each file filed as a version of its doc; empty for a preview. */
  documents: Schema.Array(
    Schema.Struct({
      recordId: AvalonRecordId,
      key: AvalonRecordKey,
      title: AvalonTrimmedText,
      version: PositiveInt,
    }),
  ),
  number: Schema.NullOr(TrimmedNonEmptyString),
  draft: Schema.Boolean,
  sensitive: Schema.Boolean,
  preview: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        name: TrimmedNonEmptyString,
        mimeType: TrimmedNonEmptyString,
        base64: Schema.String,
      }),
    ),
  ),
});
export type AvalonDocRenderResult = typeof AvalonDocRenderResult.Type;

/** Puts a recipe back as it was before its last change, as a new change: undo it to redo. */
export const AvalonRecipeUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  recipe: TrimmedNonEmptyString.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,39}$/)),
});
export type AvalonRecipeUndoInput = typeof AvalonRecipeUndoInput.Type;
export const AvalonRecipeUndoResult = Schema.Struct({
  recipe: TrimmedNonEmptyString,
  commit: TrimmedNonEmptyString,
  /** True when the change undone made the recipe, so it is gone until undone again. */
  removed: Schema.Boolean,
});
export type AvalonRecipeUndoResult = typeof AvalonRecipeUndoResult.Type;

/** The owner's label on a doc; only a person lowers one, so this is how a doc stops being sensitive. */
export const AvalonDocLabelInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  sensitive: Schema.Boolean,
  ...opening,
});
export type AvalonDocLabelInput = typeof AvalonDocLabelInput.Type;

/** Clears the label a recipe got from being written after a sensitive read, as the owner saw it. */
export const AvalonRecipeClearLabelInput = Schema.Struct({
  ...AvalonRecipeUndoInput.fields,
  commit: TrimmedNonEmptyString,
});
export type AvalonRecipeClearLabelInput = typeof AvalonRecipeClearLabelInput.Type;
export const AvalonRecipeClearLabelResult = Schema.Struct({
  recipe: TrimmedNonEmptyString,
  commit: TrimmedNonEmptyString,
});
export type AvalonRecipeClearLabelResult = typeof AvalonRecipeClearLabelResult.Type;
/** The owner raises or lowers a recipe's label as they saw it, as a doc's label is. */
export const AvalonRecipeLabelInput = Schema.Struct({
  ...AvalonRecipeClearLabelInput.fields,
  sensitive: Schema.Boolean,
});
export type AvalonRecipeLabelInput = typeof AvalonRecipeLabelInput.Type;

/** The money lists one search box looks through, by the rules the Money place reads them. */
const AVALON_MONEY_SEARCH_KINDS = ["invoices", "quotes", "expenses", "receipts"] as const;
/**
 * What one search box looks through: Work and the light CRM's entries, and docs; with
 * `everything`, money entries and, for the owner level, what the agents remember (`memory`).
 */
export const AvalonSearchKind = Schema.Literals([
  "work",
  "clients",
  "contacts",
  "projects",
  "docs",
  ...AVALON_MONEY_SEARCH_KINDS,
  "memory",
]);
export type AvalonSearchKind = typeof AvalonSearchKind.Type;
export const AvalonSearchInput = Schema.Struct({
  orgId: AvalonOrgId,
  text: AvalonTrimmedText.check(Schema.isMaxLength(200)),
  kinds: Schema.optional(Schema.Array(AvalonSearchKind).check(Schema.isMaxLength(10))),
  /** Closed entries and archived docs too. */
  closed: Schema.optional(Schema.Boolean),
  /** Money entries and memory too: a client that can open them asks, so an older one never gets them. */
  everything: Schema.optional(Schema.Literal(true)),
  /** Deals too, by their words and their key, when `kinds` leaves out `work`. */
  deals: Schema.optional(Schema.Literal(true)),
  /** Chat messages too, in `messages`: a client that draws them asks, so an older one never gets them. */
  messages: Schema.optional(Schema.Literal(true)),
  messageCursor: Schema.optional(Schema.Struct({ at: IsoDateTime, id: AvalonMessageId })),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(50)),
  ),
});
export type AvalonSearchInput = typeof AvalonSearchInput.Type;
/** A chat message the reader could open now, named and cut as their chat shows it. */
export const AvalonSearchMessageHit = Schema.Struct({
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  /** The chat's name on the reader's list. */
  chat: AvalonTrimmedText,
  author: AvalonTrimmedText,
  /** The reader wrote it. */
  mine: Schema.optional(Schema.Literal(true)),
  at: IsoDateTime,
  /** About 140 characters of the shown text around the first match, cut at words. */
  excerpt: AvalonText,
});
export type AvalonSearchMessageHit = typeof AvalonSearchMessageHit.Type;
export const AvalonSearchHit = Schema.Struct({
  /** A memory item's is `memory:<item id>`; it opens in Settings → Memory, not as a record. */
  recordId: AvalonRecordId,
  key: Schema.Union([AvalonRecordKey, AvalonMemoryItemId]),
  kind: AvalonSearchKind,
  bankTransaction: Schema.optional(Schema.Literal(true)),
  title: AvalonTrimmedText,
  /** A few plain words around the match; never markup. */
  snippet: AvalonText,
  /** For a doc, the section the match is in, to open it there. */
  section: Schema.optional(Schema.Struct({ id: AvalonDocSectionId, title: AvalonText })),
  /** For a contact, which has no page of its own, its client's key, to open that client's page. */
  client: Schema.optional(AvalonRecordKey),
  sensitive: Schema.Boolean,
  closed: Schema.Boolean,
  updatedAt: IsoDateTime,
});
export type AvalonSearchHit = typeof AvalonSearchHit.Type;
/** Best match first. `indexed` is false when this host's SQLite has no FTS5 and search scans. */
export const AvalonSearchResult = Schema.Struct({
  hits: Schema.Array(AvalonSearchHit),
  indexed: Schema.Boolean,
  asOf: IsoDateTime,
  /** True when what Avalon remembers could not be read for this search, so no memory hit is among `hits`: say so; it is not "nothing found". */
  memoryUnavailable: Schema.optional(Schema.Boolean),
  /** Asked for with `messages`: newest first, at most 20. */
  messages: Schema.optional(Schema.Array(AvalonSearchMessageHit)),
  messageCursor: AvalonSearchInput.fields.messageCursor,
});
export type AvalonSearchResult = typeof AvalonSearchResult.Type;

/** What an agent's draft is of; the owner's Approve on it makes that one thing. */
const AVALON_DRAFT_KINDS = ["proposal", "quote", "invoice", "terms", "mail", "post"] as const;
export const AvalonDraftKind = Schema.Literals(AVALON_DRAFT_KINDS);
export type AvalonDraftKind = typeof AvalonDraftKind.Type;

const AvalonNamedPerson = Schema.Struct({ personId: AvalonPersonId, name: AvalonTrimmedText });

/** A doc card that is one draft: its text to copy, and where it goes up to be approved. */
export const AvalonDocCardDraft = Schema.Struct({
  kind: AvalonDraftKind,
  /** The draft as filed, in markdown; Copy text takes it without the marks. */
  text: AvalonText,
  /** For a post: where it goes. */
  on: Schema.optional(AvalonTrimmedText),
  /** The client it was filed for; Send to sends it for this client only. */
  client: Schema.optional(
    Schema.Struct({ recordId: AvalonRecordId, key: AvalonRecordName, title: AvalonTrimmedText }),
  ),
  /** Who "Send to" sends it up to: set only in a teammate's own chat with the agent. */
  sendTo: Schema.optional(AvalonNamedPerson),
  /** Sent up: to whom, and when; `held` while it waits for them to be back. */
  sent: Schema.optional(
    Schema.Struct({
      name: AvalonTrimmedText,
      at: IsoDateTime,
      held: Schema.optional(Schema.Literal(true)),
    }),
  ),
  /** Its owner answered Changes first on what went up, and when: it may go up again. */
  changesFirst: Schema.optional(Schema.Struct({ name: AvalonTrimmedText, at: IsoDateTime })),
  /** Avalon can't post it: no account on this service is connected, and who can connect one. */
  noAccount: Schema.optional(Schema.Struct({ service: AvalonTrimmedText, by: AvalonNamedPerson })),
  /**
   * Set when `text` is only the draft's opening (and `avalonDraftOpeningLine`): the whole is this
   * version of the doc, this many characters long. Copy text fetches that version.
   */
  whole: Schema.optional(Schema.Struct({ version: PositiveInt, chars: PositiveInt })),
  /** What went up changed before its owner approved it, so nothing was: it may go up again. */
  changed: Schema.optional(Schema.Struct({ at: IsoDateTime })),
});
export type AvalonDocCardDraft = typeof AvalonDocCardDraft.Type;

/**
 * The line a long draft's card `text` ends with after its opening, for clients that read `text`
 * as the whole draft; one that reads `whole` leaves it out (`avalonDraftOpeningOf`).
 */
export const avalonDraftOpeningLine = (key: string) =>
  `This is only the opening. Open ${key} to read the whole draft.`;

/** A long draft card's opening without the line `avalonDraftOpeningLine` adds for older clients. */
export const avalonDraftOpeningOf = (text: string, key: string) => {
  const line = `\n\n${avalonDraftOpeningLine(key)}`;
  return text.endsWith(line) ? text.slice(0, -line.length) : text;
};

export const AVALON_DOC_CARD = "doc";
/** The chat card an agent shows a doc with. Filled by the server from stored rows. */
export const AvalonDocCardState = Schema.Struct({
  recordId: AvalonRecordId,
  key: AvalonRecordKey,
  title: AvalonTrimmedText,
  version: PositiveInt,
  /** The what-changed line: when, by whom and its summary. */
  change: Schema.Struct({
    at: IsoDateTime,
    by: AvalonWorkActor,
    kind: AvalonDocVersionKind,
    summary: AvalonText,
  }),
  /** The version before, to open "See changes"; `null` for a new doc. */
  previousVersion: Schema.NullOr(PositiveInt),
  draft: Schema.optional(AvalonDocCardDraft),
  /** Present when this version is a generated/attached file (e.g. an invoice PDF). */
  file: Schema.optional(AvalonDocFile),
});
export type AvalonDocCardState = typeof AvalonDocCardState.Type;

/** "Send to" on a teammate's draft card: it goes up to the agent's owner as one card to approve. */
export const AvalonDocSendUpInput = Schema.Struct({
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  widgetId: AvalonWidgetId,
});
export type AvalonDocSendUpInput = typeof AvalonDocSendUpInput.Type;
export const AvalonDocSendUpResult = Schema.Struct({
  /** Who it went up to. */
  to: AvalonTrimmedText,
  /** Waiting for their quiet hours to end before it reaches them. */
  held: Schema.Boolean,
});
export type AvalonDocSendUpResult = typeof AvalonDocSendUpResult.Type;

const AVALON_DOCS_WS_METHODS = {
  get: "avalon.docs.get",
  history: "avalon.docs.history",
  diff: "avalon.docs.diff",
  restore: "avalon.docs.restore",
  search: "avalon.search",
  recipes: "avalon.docs.recipes",
  render: "avalon.docs.render",
  undoRecipe: "avalon.docs.undoRecipe",
  label: "avalon.docs.label",
  clearRecipeLabel: "avalon.docs.clearRecipeLabel",
  labelRecipe: "avalon.docs.labelRecipe",
  startWhatWeSell: "avalon.docs.startWhatWeSell",
  editSection: "avalon.docs.editSection",
  readers: "avalon.docs.readers",
  sendUp: "avalon.docs.sendUp",
} as const;

export type { AVALON_DOCS_WS_METHODS };
const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// Owner only, on the server; a chat-only session is refused before any handler runs.
export const AvalonDocsRpcs = [
  Rpc.make(AVALON_DOCS_WS_METHODS.get, {
    payload: AvalonDocGetInput,
    success: AvalonDocDetail,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.history, {
    payload: AvalonDocHistoryInput,
    success: AvalonDocHistory,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.diff, {
    payload: AvalonDocDiffInput,
    success: AvalonDocDiff,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.restore, {
    payload: AvalonDocRestoreInput,
    success: AvalonDocDetail,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.search, {
    payload: AvalonSearchInput,
    success: AvalonSearchResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.recipes, {
    payload: AvalonRecipesInput,
    success: AvalonRecipesResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.render, {
    payload: AvalonDocRenderInput,
    success: AvalonDocRenderResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.undoRecipe, {
    payload: AvalonRecipeUndoInput,
    success: AvalonRecipeUndoResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.label, {
    payload: AvalonDocLabelInput,
    success: AvalonDocSight,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.clearRecipeLabel, {
    payload: AvalonRecipeClearLabelInput,
    success: AvalonRecipeClearLabelResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.labelRecipe, {
    payload: AvalonRecipeLabelInput,
    success: AvalonRecipeClearLabelResult,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.startWhatWeSell, {
    payload: AvalonDocStartWhatWeSellInput,
    success: AvalonDocDetail,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.editSection, {
    payload: AvalonDocEditSectionInput,
    success: AvalonDocDetail,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.readers, {
    payload: AvalonDocReadersInput,
    success: AvalonDocSight,
    error,
  }),
  Rpc.make(AVALON_DOCS_WS_METHODS.sendUp, {
    payload: AvalonDocSendUpInput,
    success: AvalonDocSendUpResult,
    error,
  }),
] as const;

export const AVALON_DOCS_RPC_SCOPES = {
  [AVALON_DOCS_WS_METHODS.get]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.history]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.diff]: AuthAvalonChatScope,
  // Writes a version, as the entry edits beside it do; it starts no agent work.
  [AVALON_DOCS_WS_METHODS.restore]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.search]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.recipes]: AuthAvalonChatScope,
  // Files a version, as restore does; it starts no agent work.
  [AVALON_DOCS_WS_METHODS.render]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.undoRecipe]: AuthAvalonChatScope,
  // Lowers what an agent may show others: the owner's call, as the entry labels beside it are.
  [AVALON_DOCS_WS_METHODS.label]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.clearRecipeLabel]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.labelRecipe]: AuthAvalonChatScope,
  // Writes Avalon's outline once, as restore writes a version; it starts no agent work.
  [AVALON_DOCS_WS_METHODS.startWhatWeSell]: AuthAvalonChatScope,
  // Writes a version, as restore does; it starts no agent work.
  [AVALON_DOCS_WS_METHODS.editSection]: AuthAvalonChatScope,
  [AVALON_DOCS_WS_METHODS.readers]: AuthAvalonChatScope,
  // Asks the agent's owner on a card, as a chat message to the agent would; it starts no turn.
  [AVALON_DOCS_WS_METHODS.sendUp]: AuthAvalonChatScope,
} as const;
