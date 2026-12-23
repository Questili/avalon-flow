import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import {
  AvalonAgentId,
  AvalonAttachment,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "./avalonChat.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";

/**
 * Comments, attachments and "Talk it through" on any Space record. Whoever can open the record
 * can read and comment; losing sight of the record hides its comments and files too.
 */
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const NoteId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

export const AVALON_ENGINE_NOTE_BODY_MAX = 4_000;
export const AVALON_ENGINE_NOTE_FILES_MAX = 10;

export const AvalonEngineNoteAuthor = Schema.Struct({
  kind: Schema.Literals(["person", "agent"]),
  id: Schema.String,
  name: AvalonTrimmedText,
});
export type AvalonEngineNoteAuthor = typeof AvalonEngineNoteAuthor.Type;

export const AvalonEngineNoteMention = Schema.Struct({
  personId: AvalonPersonId,
  name: AvalonTrimmedText,
  handle: Schema.optional(AvalonTrimmedText),
});
export type AvalonEngineNoteMention = typeof AvalonEngineNoteMention.Type;

export const AvalonEngineRecordNote = Schema.Struct({
  noteId: NoteId,
  recordId: RecordId,
  seq: NonNegativeInt,
  author: AvalonEngineNoteAuthor,
  /** Blank once removed; the tombstone keeps the thread's order without leaking removed text. */
  body: Schema.String,
  mentions: Schema.Array(AvalonEngineNoteMention),
  files: Schema.Array(AvalonAttachment),
  createdAt: NonNegativeInt,
  removed: Schema.Boolean,
  removedAt: Schema.optional(NonNegativeInt),
  removedBy: Schema.optional(AvalonEngineNoteAuthor),
  /** True when this viewer may remove the comment (its author or an owner). */
  canRemove: Schema.Boolean,
});
export type AvalonEngineRecordNote = typeof AvalonEngineRecordNote.Type;

export const AvalonEngineNotesListInput = Schema.Struct({
  orgId: AvalonOrgId,
  recordId: RecordId,
  /** Load comments older than this sequence number. */
  before: Schema.optional(NonNegativeInt),
});
export type AvalonEngineNotesListInput = typeof AvalonEngineNotesListInput.Type;

export const AvalonEngineNotesListResult = Schema.Struct({
  recordId: RecordId,
  notes: Schema.Array(AvalonEngineRecordNote),
  /** Count of standing (non-removed) comments on this record. */
  count: NonNegativeInt,
  /** Send as `before` to load earlier comments. */
  next: Schema.optional(NonNegativeInt),
  /** Active teammates who can open this record and may be named with `@`. */
  mentionable: Schema.Array(AvalonEngineNoteMention),
  /** False while the record's Space is paused. */
  canPost: Schema.Boolean,
});
export type AvalonEngineNotesListResult = typeof AvalonEngineNotesListResult.Type;

export const AvalonEngineNoteAddInput = Schema.Struct({
  orgId: AvalonOrgId,
  recordId: RecordId,
  requestId: AvalonRequestId,
  body: Schema.String.check(Schema.isMaxLength(AVALON_ENGINE_NOTE_BODY_MAX)),
  files: Schema.optional(
    Schema.Array(AvalonAttachment).check(Schema.isMaxLength(AVALON_ENGINE_NOTE_FILES_MAX)),
  ),
});
export type AvalonEngineNoteAddInput = typeof AvalonEngineNoteAddInput.Type;

export const AvalonEngineNoteRemoveInput = Schema.Struct({
  orgId: AvalonOrgId,
  recordId: RecordId,
  noteId: NoteId,
});
export type AvalonEngineNoteRemoveInput = typeof AvalonEngineNoteRemoveInput.Type;

export const AvalonEngineNoteTalkInput = Schema.Struct({
  orgId: AvalonOrgId,
  recordId: RecordId,
  agentId: AvalonAgentId,
  /** What they want to say first. The record is named above it either way. */
  message: Schema.optional(Schema.String.check(Schema.isMaxLength(AVALON_ENGINE_NOTE_BODY_MAX))),
  requestId: AvalonRequestId,
});
export type AvalonEngineNoteTalkInput = typeof AvalonEngineNoteTalkInput.Type;

export const AvalonEngineNoteTalkResult = Schema.Struct({
  chatId: AvalonChatId,
  space: Schema.String,
  kind: Schema.String,
  recordId: RecordId,
  title: Schema.String,
});
export type AvalonEngineNoteTalkResult = typeof AvalonEngineNoteTalkResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineNotesRpcs = [
  Rpc.make("avalon.engine.notes.list", {
    payload: AvalonEngineNotesListInput,
    success: AvalonEngineNotesListResult,
    error,
  }),
  Rpc.make("avalon.engine.notes.add", {
    payload: AvalonEngineNoteAddInput,
    success: AvalonEngineRecordNote,
    error,
  }),
  Rpc.make("avalon.engine.notes.remove", {
    payload: AvalonEngineNoteRemoveInput,
    success: AvalonEngineRecordNote,
    error,
  }),
  Rpc.make("avalon.engine.notes.talk", {
    payload: AvalonEngineNoteTalkInput,
    success: AvalonEngineNoteTalkResult,
    error,
  }),
] as const;

export const AVALON_ENGINE_NOTES_RPC_SCOPES = {
  "avalon.engine.notes.list": AuthAvalonChatScope,
  "avalon.engine.notes.add": AuthAvalonChatScope,
  "avalon.engine.notes.remove": AuthAvalonChatScope,
  "avalon.engine.notes.talk": AuthAvalonChatScope,
} as const;

export const AVALON_ENGINE_NOTES_RPC_ACCESS = {
  "avalon.engine.notes.list": "person",
  "avalon.engine.notes.add": "person",
  "avalon.engine.notes.remove": "person",
  "avalon.engine.notes.talk": "person",
} as const;

export const AVALON_ENGINE_NOTES_RPC_SURFACES = {
  "avalon.engine.notes.list": "avalon-spaces",
  "avalon.engine.notes.add": "avalon-spaces",
  "avalon.engine.notes.remove": "avalon-spaces",
  "avalon.engine.notes.talk": "avalon-spaces",
} as const;
