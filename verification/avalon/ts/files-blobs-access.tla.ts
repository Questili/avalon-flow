// One content hash, three independent rows (upload, filed chat copy, filed bill).
// Raw chat attachments need not live in BlobStore: the latter two stand for
// Files imports of the same bytes (files/core.ts:498-550), not extra GC roots.
import { DAY_MS, MINUTE_MS } from "../../../apps/server/src/avalon/durations.ts";

type Source = "file" | "chat" | "invoice";
const SOURCES: readonly Source[] = ["file", "chat", "invoice"];
let putting = { file: false, chat: false, invoice: false };
let rows = { file: false, chat: false, invoice: false };
let blob = false;
let blobAge = 0;
let copy = false;
let collecting = false;
let marked = false;

// storage/BlobRefs.ts:11-37,50-66. Writers can overlap each other, but
// collection needs ALL permits until after unlink. A failed put can orphan bytes.
export function put(source: Source) {
  if (collecting || putting[source] || rows[source]) return;
  putting[source] = true;
  if (!blob) blobAge = 0;
  blob = true;
}

export function finishPut(source: Source, commit: boolean) {
  if (!putting[source]) return;
  putting[source] = false;
  if (commit) {
    copy = true;
    rows[source] = true;
  }
}

export function ageBytes() {
  if (!blob || blobAge !== 0) return;
  blobAge = 5 * MINUTE_MS;
}

export function release(source: "chat" | "invoice") {
  if (!rows[source]) return;
  rows[source] = false;
}

// files/core.ts:2648-2656,2804-2812,3027-3051. One authorized restorer,
// no explicit Empty Trash or retention pin. Time is observed age, not wall skew.
let trashed = false;
let purgedEarly = false;
let age = 0;
const retention = 30 * DAY_MS;

export function trash() {
  if (!rows.file || trashed) return;
  trashed = true;
  age = 0;
}

export function restore() {
  if (!rows.file || !trashed || !copy || !blob) return;
  trashed = false;
  age = 0;
}

export function expire() {
  if (!trashed || age >= retention) return;
  age = retention;
}

// files/upkeep.ts:525-546. Purge, drop unused copies, then host-wide
// mark and sweep. No revisions left once the last row goes in this bound.
export function purgeExpired() {
  if (!trashed || age < retention) return;
  purgedEarly = purgedEarly || age < retention;
  rows.file = false;
  trashed = false;
  age = 0;
}

export function dropUnusedCopy() {
  if (!copy || rows.file || rows.chat || rows.invoice) return;
  copy = false;
}

export function collectBlobGarbage() {
  if (collecting || SOURCES.some((source) => putting[source])) return;
  collecting = true;
  marked = copy;
}

// storage/BlobStore.ts:577-590. Check age at deletion, not at mark.
export function sweep() {
  if (!collecting) return;
  if (!marked && blobAge >= 5 * MINUTE_MS) blob = false;
  collecting = false;
  marked = false;
}

export const gcNeverDeletesReferencedBlob = () =>
  blob || (!copy && !rows.file && !rows.chat && !rows.invoice);

export const trashedFileRestorableBeforeExpiry = () =>
  !purgedEarly && (!trashed || age >= retention || (rows.file && copy && blob));

// chat/attachmentAccess.ts:46-82,96-121. The reader is the session
// authenticated by the signed URL, NOT whoever happens to hold a copy.
// Unfiling and reposting the same hash does not grant chat membership.
type Reader = "member" | "outsider";
let member = true;
let active = true;
let signed = { member: false, outsider: false };
let outsiderRead = false;
let served = false;
let removedRead = false;
let revokedRead = false;
let unsignedRead = false;
let detachedRead = false;

const currentReader = (reader: Reader): boolean => reader === "member" && member;

export function mint(reader: Reader) {
  if (!rows.chat || !currentReader(reader) || !active) return;
  signed[reader] = true;
}

export function removeMember() {
  member = false;
}

export function revokeSession() {
  active = false;
}

export function fetchAttachment(reader: Reader, validSignature: boolean) {
  if (!validSignature || !signed[reader] || !active || !rows.chat || !currentReader(reader)) return;
  served = true;
  outsiderRead = outsiderRead || reader === "outsider";
  removedRead = removedRead || !member;
  revokedRead = revokedRead || !active;
  unsignedRead = unsignedRead || !validSignature || !signed[reader];
  detachedRead = detachedRead || !rows.chat;
}

export const outsiderNeverReadsPrivateAttachment = () => !signed.outsider && !outsiderRead;
export const removedMemberLosesAttachmentAccess = () => !removedRead;
export const revokedSessionCannotRead = () => !revokedRead;
export const signedAndStillAttached = () =>
  !unsignedRead && !detachedRead && (!served || signed.member);
