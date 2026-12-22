import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { AVALON_ATTACHMENT_ID_PREFIX } from "./attachmentIds.ts";
import * as AttachmentStore from "./AvalonAttachmentStore.ts";
import { fileMentions, forgetFiles } from "./keptFiles.ts";

/**
 * The file half of `avalon chats clear-all`: every Avalon file in the attachments folder goes unless a
 * row of the database names it; an agent's old conversation does not count (`fileHolder`). It
 * reads the database as it is, so it can run again after a stop at any point and finishes what
 * was left. Thread files and pending uploads are not Avalon's.
 */

export type SweepFile = { readonly path: string; readonly bytes: number };

export type SweepPlan = {
  /** Files no row names, by the id they are stored under. */
  readonly remove: ReadonlyArray<{ readonly id: string; readonly files: ReadonlyArray<SweepFile> }>;
  readonly removeBytes: number;
  /** Of the files going, those an agent's old conversation names and nothing else does. */
  readonly onlyOldConversations: number;
  /** Avalon files a row names, and how many each column names. */
  readonly kept: { readonly files: number; readonly bytes: number };
  readonly namedBy: Readonly<Record<string, number>>;
};

/** The id a stored file belongs to: its name up to the first dot (`<id>.<ext>[.txt|.tile…]`). */
const stemOf = (name: string) => name.split(".")[0]!.toLowerCase();

export const planSweep = Effect.fn("AvalonSweepFiles.plan")(function* (attachmentsDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* AttachmentStore.AvalonAttachmentStore;
  const byStem = new Map<string, Array<SweepFile>>();
  const names = (yield* fs.exists(attachmentsDir)) ? yield* fs.readDirectory(attachmentsDir) : [];
  for (const name of names.toSorted()) {
    if (!name.toLowerCase().startsWith(AVALON_ATTACHMENT_ID_PREFIX)) continue;
    const file = path.join(attachmentsDir, name);
    const info = yield* fs.stat(file).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") continue;
    const stem = stemOf(name);
    byStem.set(stem, [...(byStem.get(stem) ?? []), { path: file, bytes: Number(info.value.size) }]);
  }
  const { named, inOldConversations } = yield* fileMentions([...byStem.keys()]);
  // A named file's page images, tiles, previews and text are its own, under other names.
  const protectedPaths = new Set(
    (yield* store.stored([...named.keys()])).map((file) => path.resolve(file.path)),
  );
  const remove: Array<{ id: string; files: Array<SweepFile> }> = [];
  let keptFiles = 0;
  let keptBytes = 0;
  let onlyOldConversations = 0;
  for (const [stem, files] of byStem) {
    const going = named.has(stem)
      ? []
      : files.filter((file) => !protectedPaths.has(path.resolve(file.path)));
    if (going.length > 0) remove.push({ id: stem, files: going });
    if (inOldConversations.has(stem)) onlyOldConversations += going.length;
    for (const file of files)
      if (!going.includes(file)) {
        keptFiles += 1;
        keptBytes += file.bytes;
      }
  }
  const namedBy: Record<string, number> = {};
  for (const columns of named.values())
    for (const at of columns) namedBy[at] = (namedBy[at] ?? 0) + 1;
  return {
    remove,
    removeBytes: remove.reduce(
      (sum, one) => sum + one.files.reduce((total, file) => total + file.bytes, 0),
      0,
    ),
    onlyOldConversations,
    kept: { files: keptFiles, bytes: keptBytes },
    namedBy,
  } satisfies SweepPlan;
});

/** Whether the backup holds a file: `present` up front, `same` right before it is deleted. */
export type BackupCheck<E, R> = {
  readonly present: (file: SweepFile) => Effect.Effect<boolean, E, R>;
  readonly same: (file: SweepFile) => Effect.Effect<boolean, E, R>;
};

/**
 * Deletes what `plan` lists: nothing unless the backup has every file, and each file only once
 * the backup's copy is confirmed the same at that moment; the first that isn't stops the sweep.
 * What was kept of an attachment goes just before its files, so a stop between the two leaves
 * files the next sweep takes again.
 */
export const applySweep = Effect.fn("AvalonSweepFiles.apply")(function* <E, R>(
  plan: SweepPlan,
  backup: BackupCheck<E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const sql = yield* SqlClient.SqlClient;
  const missing: Array<string> = [];
  for (const one of plan.remove)
    for (const file of one.files) if (!(yield* backup.present(file))) missing.push(file.path);
  if (missing.length > 0) return { removed: 0, missing, differs: undefined };
  let removed = 0;
  for (const one of plan.remove) {
    for (const file of one.files)
      if (!(yield* backup.same(file))) return { removed, missing, differs: file.path };
    yield* forgetFiles(sql, [one.id]);
    for (const file of one.files) {
      yield* fs.remove(file.path, { force: true });
      removed += 1;
    }
  }
  return { removed, missing, differs: undefined };
});
