import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import {
  KinAgentId,
  KinAttachment,
  KinChatError,
  KinChatId,
  KinOrgId,
  KinPersonId,
} from "./kinChat.ts";
import { KinRequestId } from "./kinSchemas.ts";

/**
 * Comments, attachments and "Talk it through" on any Space record. Whoever can open the record
 * can read and comment; losing sight of the record hides its comments and files too.
 */
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const NoteId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));

export const KIN_ENGINE_NOTE_BODY_MAX = 4_000;
export const KIN_ENGINE_NOTE_FILES_MAX = 10;

export const KinEngineNoteAuthor = Schema.Struct({
  kind: Schema.Literals(["person", "agent"]),
  id: Schema.String,
  name: KinTrimmedText,
});
export type KinEngineNoteAuthor = typeof KinEngineNoteAuthor.Type;

export const KinEngineNoteMention = Schema.Struct({
  personId: KinPersonId,
  name: KinTrimmedText,
  handle: Schema.optional(KinTrimmedText),
});
export type KinEngineNoteMention = typeof KinEngineNoteMention.Type;

export const KinEngineRecordNote = Schema.Struct({
  noteId: NoteId,
  recordId: RecordId,
  seq: NonNegativeInt,
  author: KinEngineNoteAuthor,
  /** Blank once removed; the tombstone keeps the thread's order without leaking removed text. */
  body: Schema.String,
  mentions: Schema.Array(KinEngineNoteMention),
  files: Schema.Array(KinAttachment),
  createdAt: NonNegativeInt,
  removed: Schema.Boolean,
  removedAt: Schema.optional(NonNegativeInt),
  removedBy: Schema.optional(KinEngineNoteAuthor),
  /** True when this viewer may remove the comment (its author or an owner). */
  canRemove: Schema.Boolean,
});
export type KinEngineRecordNote = typeof KinEngineRecordNote.Type;

export const KinEngineNotesListInput = Schema.Struct({
  orgId: KinOrgId,
  recordId: RecordId,
  /** Load comments older than this sequence number. */
  before: Schema.optional(NonNegativeInt),
});
export type KinEngineNotesListInput = typeof KinEngineNotesListInput.Type;

export const KinEngineNotesListResult = Schema.Struct({
  recordId: RecordId,
  notes: Schema.Array(KinEngineRecordNote),
  /** Count of standing (non-removed) comments on this record. */
  count: NonNegativeInt,
  /** Send as `before` to load earlier comments. */
  next: Schema.optional(NonNegativeInt),
  /** Active teammates who can open this record and may be named with `@`. */
  mentionable: Schema.Array(KinEngineNoteMention),
  /** False while the record's Space is paused. */
  canPost: Schema.Boolean,
});
export type KinEngineNotesListResult = typeof KinEngineNotesListResult.Type;

export const KinEngineNoteAddInput = Schema.Struct({
  orgId: KinOrgId,
  recordId: RecordId,
  requestId: KinRequestId,
  body: Schema.String.check(Schema.isMaxLength(KIN_ENGINE_NOTE_BODY_MAX)),
  files: Schema.optional(
    Schema.Array(KinAttachment).check(Schema.isMaxLength(KIN_ENGINE_NOTE_FILES_MAX)),
  ),
});
export type KinEngineNoteAddInput = typeof KinEngineNoteAddInput.Type;

export const KinEngineNoteRemoveInput = Schema.Struct({
  orgId: KinOrgId,
  recordId: RecordId,
  noteId: NoteId,
});
export type KinEngineNoteRemoveInput = typeof KinEngineNoteRemoveInput.Type;

export const KinEngineNoteTalkInput = Schema.Struct({
  orgId: KinOrgId,
  recordId: RecordId,
  agentId: KinAgentId,
  /** Optional opening message; when given, posted with the record context so the agent knows which record. */
  message: Schema.optional(Schema.String.check(Schema.isMaxLength(KIN_ENGINE_NOTE_BODY_MAX))),
  requestId: Schema.optional(KinRequestId),
});
export type KinEngineNoteTalkInput = typeof KinEngineNoteTalkInput.Type;

export const KinEngineNoteTalkResult = Schema.Struct({
  chatId: KinChatId,
  space: Schema.String,
  kind: Schema.String,
  recordId: RecordId,
  title: Schema.String,
  sent: Schema.Boolean,
});
export type KinEngineNoteTalkResult = typeof KinEngineNoteTalkResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineNotesRpcs = [
  Rpc.make("kin.engine.notes.list", {
    payload: KinEngineNotesListInput,
    success: KinEngineNotesListResult,
    error,
  }),
  Rpc.make("kin.engine.notes.add", {
    payload: KinEngineNoteAddInput,
    success: KinEngineRecordNote,
    error,
  }),
  Rpc.make("kin.engine.notes.remove", {
    payload: KinEngineNoteRemoveInput,
    success: KinEngineRecordNote,
    error,
  }),
  Rpc.make("kin.engine.notes.talk", {
    payload: KinEngineNoteTalkInput,
    success: KinEngineNoteTalkResult,
    error,
  }),
] as const;

export const KIN_ENGINE_NOTES_RPC_SCOPES = {
  "kin.engine.notes.list": AuthKinChatScope,
  "kin.engine.notes.add": AuthKinChatScope,
  "kin.engine.notes.remove": AuthKinChatScope,
  "kin.engine.notes.talk": AuthKinChatScope,
} as const;

export const KIN_ENGINE_NOTES_RPC_ACCESS = {
  "kin.engine.notes.list": "person",
  "kin.engine.notes.add": "person",
  "kin.engine.notes.remove": "person",
  "kin.engine.notes.talk": "person",
} as const;

export const KIN_ENGINE_NOTES_RPC_SURFACES = {
  "kin.engine.notes.list": "kin-spaces",
  "kin.engine.notes.add": "kin-spaces",
  "kin.engine.notes.remove": "kin-spaces",
  "kin.engine.notes.talk": "kin-spaces",
} as const;
