import type { AvalonEngineHistoryEntry } from "@t3tools/contracts/avalonEngineHistory";
import type { AvalonEngineRecordNote } from "@t3tools/contracts/avalonEngineNotes";
import type { M } from "gt-i18n";
import { useState } from "react";

import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import { makeAvalonEngineHistoryHooks, useAvalonEngineUndoOffer } from "./history.ts";
import { makeAvalonEngineNotesHooks } from "./notes.ts";

/** Lines a record shows of what was said and done, before the rest is asked for. */
const SHOWN = 5;

export type AvalonStreamItem =
  | {
      readonly _tag: "note";
      readonly id: string;
      readonly at: number;
      readonly note: AvalonEngineRecordNote;
    }
  | {
      readonly _tag: "change";
      readonly id: string;
      readonly at: number;
      readonly entry: AvalonEngineHistoryEntry;
    };

const moveKey = ({ changes, record, summary }: AvalonEngineHistoryEntry) =>
  `${record.id}:${changes.find((one) => one.field === "stage")?.to ?? summary}`;

/** A step taken again says where the record stands; the times before it say nothing more. */
function avalonLastMoves(
  entries: ReadonlyArray<AvalonEngineHistoryEntry>,
): ReadonlyArray<AvalonEngineHistoryEntry> {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (entry.op !== "move") return true;
    const key = moveKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * What was said and done on a record, newest first. Each comes a page at a time in the order it was
 * saved, so the stream ends where either has more to read: a line would be missing between two others.
 */
export function avalonRecordStream(input: {
  /** Newest first. */
  readonly entries: ReadonlyArray<AvalonEngineHistoryEntry>;
  /** Oldest first. */
  readonly notes: ReadonlyArray<AvalonEngineRecordNote>;
  readonly moreEntries: boolean;
  readonly moreNotes: boolean;
  /** Every change, each time a step was taken too. */
  readonly all: boolean;
  /** Not only its first lines. */
  readonly open: boolean;
}): {
  readonly items: ReadonlyArray<AvalonStreamItem>;
  /** There is more before these, and what has to be read for it. */
  readonly earlier: { readonly entries: boolean; readonly notes: boolean } | null;
} {
  const entries = input.all ? input.entries : avalonLastMoves(input.entries);
  const notes = [...input.notes].reverse();
  const items: Array<AvalonStreamItem> = [];
  let [entryAt, noteAt] = [0, 0];
  let wants = { entries: false, notes: false };
  for (let line = 0; line <= entries.length + notes.length; line += 1) {
    const entry = entries[entryAt];
    const note = notes[noteAt];
    wants = {
      entries: entry === undefined && input.moreEntries,
      notes: note === undefined && input.moreNotes,
    };
    if (wants.entries || wants.notes) break;
    if (entry !== undefined && (note === undefined || entry.at > note.createdAt)) {
      items.push({
        _tag: "change",
        id: `change:${entry.seq}:${entry.record.id}`,
        at: entry.at,
        entry,
      });
      entryAt += 1;
    } else if (note !== undefined) {
      items.push({ _tag: "note", id: `note:${note.noteId}`, at: note.createdAt, note });
      noteAt += 1;
    } else break;
  }
  // One line more is no longer than the button that would stand for it.
  if (!input.open && items.length > SHOWN + 1)
    return { items: items.slice(0, SHOWN), earlier: { entries: false, notes: false } };
  return { items, earlier: wants.entries || wants.notes ? wants : null };
}

/** A record's comments and changes as one stream, on one app's client. Call once per app. */
export function makeAvalonRecordStreamHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { useAvalonEngineHistory } = makeAvalonEngineHistoryHooks(app);
  const { useAvalonEngineNotes } = makeAvalonEngineNotesHooks(app);

  function useAvalonRecordStream(
    target: AvalonScreenTarget,
    ask: {
      /** Null while there is no record to read of. */
      readonly record: string | null;
      /** The page's own place in the changes, so a change made anywhere shows here by itself. */
      readonly seq: number;
      readonly now: number;
    },
  ) {
    const { now, record, seq } = ask;
    const [all, setAll] = useState(false);
    const [open, setOpen] = useState(false);
    const notes = useAvalonEngineNotes(target, record);
    const history = useAvalonEngineHistory(target, {
      record: record ?? "",
      seq,
      // What was done to what belongs to it shows in its lists.
      under: all,
      enabled: record !== null,
    });
    const { earlier, items } = avalonRecordStream({
      entries: history.entries,
      notes: notes.notes,
      moreEntries: history.next !== undefined,
      moreNotes: notes.hasEarlier,
      all,
      open,
    });
    const offer = useAvalonEngineUndoOffer(
      history.failed === null ? history.undoOffer : undefined,
      now,
    );
    return {
      notes,
      items,
      all,
      setAll,
      /** Read before anything shows, so no line comes in above one already read. */
      loading: history.loading || notes.state._tag === "loading",
      failed: history.failed,
      retry: history.refresh,
      earlier:
        earlier === null
          ? null
          : () => {
              setOpen(true);
              if (earlier.entries) void history.loadEarlier();
              if (earlier.notes) void notes.loadEarlier();
            },
      loadingEarlier: history.loadingMore || notes.loadingEarlier,
      earlierProblem: history.moreProblem,
      undo: {
        offer,
        may: history.mayUndo,
        busy: history.undoBusy,
        problem: history.undoProblem,
        clear: history.clearUndoProblem,
        run: async (m: M, at: number) => {
          const outcome = await history.undo(m, at);
          // Taking back an add leaves no record here to look at.
          const gone = history.entries.find((one) => one.seq === at)?.op === "add";
          return { outcome, gone: outcome._tag === "undone" && gone };
        },
      },
    };
  }

  return { useAvalonRecordStream };
}
export type AvalonRecordStream = ReturnType<
  ReturnType<typeof makeAvalonRecordStreamHooks>["useAvalonRecordStream"]
>;
