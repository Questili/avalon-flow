import type { AvalonEngineDraftView } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import {
  avalonAdjustCarried,
  avalonAdjustReplaces,
  type AvalonAdjustMoved,
} from "./adjustCarry.ts";
import {
  avalonAdjustBlockKey,
  avalonAdjustEdits,
  avalonAdjustPatch,
  type AvalonAdjustBlockEdits,
  type AvalonAdjustEdits,
  type AvalonAdjustKindEdits,
} from "./adjustEdit.ts";

const TYPING_MS = 220;

/** The host couldn't say what the edits would do, in its words. */
export interface AvalonAdjustUnknown {
  readonly kind: "unknown";
  readonly problem: string;
}

interface Form {
  /** The version the edits were typed on. */
  readonly view: AvalonEngineAdjustView;
  readonly edits: AvalonAdjustEdits;
  readonly moved: AvalonAdjustMoved | null;
  /** Saved, so it no longer counts as a change while the new version is read. */
  readonly sent: { readonly written: string; readonly edits: AvalonAdjustEdits } | null;
}

const asLive = (view: AvalonEngineAdjustView): Form => ({
  view,
  edits: avalonAdjustEdits(view),
  moved: null,
  sent: null,
});

/** What they typed, on the version that is live now. With nothing typed it just shows that one. */
function onNewVersion({ view: was, edits, moved, sent }: Form, view: AvalonEngineAdjustView): Form {
  const typed = avalonAdjustPatch(was, edits);
  if (typed === null || JSON.stringify(typed) === sent?.written) return asLive(view);
  const carried = avalonAdjustCarried(was, edits, view, sent?.edits);
  const { theirs, gone } = carried.moved;
  // Their own save coming back, with more typed since.
  if (sent !== null && gone.length === 0 && Object.keys(theirs).length === 0)
    return { view, edits: carried.edits, moved, sent: null };
  return {
    view,
    edits: carried.edits,
    sent: null,
    moved: {
      theirs: { ...moved?.theirs, ...theirs },
      gone: [...new Set([...(moved?.gone ?? []), ...gone])],
    },
  };
}

/**
 * A Space's settings while an owner edits them: what they typed, what that changes, and what the
 * host says it would do. When someone else puts a version live, what they typed moves onto it.
 */
export function useAvalonAdjustForm(input: {
  readonly view: AvalonEngineAdjustView;
  readonly online: boolean;
  readonly preview: (
    version: number,
    patch: AvalonEngineAdjustPatch,
  ) => Promise<AvalonEngineAdjustPreview | AvalonAdjustUnknown>;
}) {
  const { view, online } = input;
  const [held, setForm] = useState<Form>(() => asLive(view));
  const setEdits = (next: (was: AvalonAdjustEdits) => AvalonAdjustEdits) =>
    setForm((was) => ({ ...was, edits: next(was.edits) }));
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly value: AvalonEngineAdjustPreview | AvalonAdjustUnknown;
  } | null>(null);
  const [tries, setTries] = useState(0);
  let form = held;
  if (form.view.version !== view.version) {
    form = onNewVersion(form, view);
    setForm(form);
  }
  const { edits, sent } = form;

  // By what they change: closing the keyboard writes the same change another way.
  const changes = avalonAdjustPatch(view, edits);
  const written = JSON.stringify(changes);
  const patch = sent?.written === written ? null : changes;
  const moved = form.moved && {
    ...form.moved,
    theirs: avalonAdjustReplaces(form.moved.theirs, edits, view),
  };
  const key = patch === null ? null : JSON.stringify([view.version, tries, patch]);
  const said = key !== null && answer?.key === key ? answer.value : null;

  const ask = useEffectEvent(async (asked: string) => {
    if (patch === null) return;
    const value = await input.preview(view.version, patch);
    setAnswer({ key: asked, value });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host what the edits would do, once typing pauses
  useEffect(() => {
    if (key === null || !online) return;
    return scheduleAvalonBounded({ delayMs: TYPING_MS, maxRuns: 1 }, () => void ask(key));
  }, [key, online]);

  return {
    edits,
    patch,
    /** Someone else changed the Space while they typed, until they have read it, saved or discarded. */
    moved: patch === null && moved?.gone.length === 0 ? null : moved,
    /** The version that notice is about, whatever is typed meanwhile: a page brings it into view once. */
    movedAt: moved === null ? null : view.version,
    /** What a save would put the owner's over. It is asked about first. */
    replaces:
      patch === null || moved === null || Object.keys(moved.theirs).length === 0
        ? null
        : moved.theirs,
    readMoved: () => setForm((was) => ({ ...was, moved: null })),
    preview: said?.kind === "unknown" ? null : said,
    asking: key !== null && online && said === null,
    /** Why the host couldn't say what the edits would do; `again` asks it once more. */
    unknown: said?.kind === "unknown" ? said.problem : null,
    again: () => setTries((count) => count + 1),
    set: (next: Partial<Pick<AvalonAdjustEdits, "name" | "icon">>) =>
      setEdits((was) => ({ ...was, ...next })),
    setKind: (kind: string, next: (was: AvalonAdjustKindEdits) => AvalonAdjustKindEdits) =>
      setEdits((was) => {
        const mine = was.kinds[kind];
        return mine === undefined ? was : { ...was, kinds: { ...was.kinds, [kind]: next(mine) } };
      }),
    setBlock: (screen: string, block: string, next: Partial<AvalonAdjustBlockEdits>) =>
      setEdits((was) => {
        const at = avalonAdjustBlockKey(screen, block);
        const mine = was.blocks[at];
        return mine === undefined
          ? was
          : { ...was, blocks: { ...was.blocks, [at]: { ...mine, ...next } } };
      }),
    /** They are live now, or wait in a draft. */
    saved: () =>
      setForm((was) =>
        // The version it made can be here before the answer, and nothing could be typed since.
        was.view.version === view.version
          ? { ...was, moved: null, sent: { written, edits } }
          : asLive(was.view),
      ),
    reset: () => setForm(asLive(view)),
  };
}

export type AvalonAdjustForm = ReturnType<typeof useAvalonAdjustForm>;

/** Checks what an owner opens to put live, once, unless it has an answer or is under way. */
export function useAvalonCheckOnArrival(input: {
  /** When Settings saved the change it just made, 0 when it was opened some other way, null not to check. */
  readonly made: number | null;
  readonly draft: Pick<
    AvalonEngineDraftView,
    "savedAt" | "live" | "problems" | "report" | "card" | "checking"
  > | null;
  readonly online: boolean;
  readonly refresh: () => void;
  readonly check: () => void;
}) {
  const { made, draft, online, refresh, check } = input;
  const did = useRef({ arrived: false, read: false, checked: null as number | null });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's check starts once the draft that was just made arrives here
  useEffect(() => {
    if (made === null || !online) return;
    const now = did.current;
    const isKept = draft !== null && !now.arrived;
    now.arrived = true;
    if (draft === null) return;
    // It was read before this page or the change: one discarded since may still be what is here.
    const isOld = (draft.savedAt ?? 0) < made;
    if ((isKept || isOld) && !now.read) {
      now.read = true;
      refresh();
    }
    const settled =
      draft.live === true ||
      draft.problems.length > 0 ||
      // One that passed after whoever started it left has no card yet, and asking again brings it.
      draft.report?.result === "failed" ||
      draft.card !== null ||
      draft.checking === true;
    const saved = draft.savedAt ?? 0;
    if (isOld || settled || now.checked === saved) return;
    now.checked = saved;
    check();
  }, [made, draft, online, refresh, check]);
}
