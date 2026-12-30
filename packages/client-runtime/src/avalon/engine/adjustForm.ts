import type { AvalonEngineDraftView } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useEffect, useEffectEvent, useRef, useState } from "react";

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

/**
 * A Space's settings while an owner edits them: what they typed, what that changes, and what the
 * host says it would do. Key the screen by the version, so a new one starts from what is live.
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
  const [edits, setEdits] = useState<AvalonAdjustEdits>(() => avalonAdjustEdits(view));
  /** Saved, so it no longer counts as a change while the new version is read. */
  const [sent, setSent] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly value: AvalonEngineAdjustPreview | AvalonAdjustUnknown;
  } | null>(null);
  const [tries, setTries] = useState(0);

  // By what they change: closing the keyboard writes the same change another way.
  const changes = avalonAdjustPatch(view, edits);
  const written = JSON.stringify(changes);
  const patch = sent === written ? null : changes;
  const key = patch === null ? null : JSON.stringify([tries, patch]);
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
    saved: () => setSent(written),
    reset: () => setEdits(avalonAdjustEdits(view)),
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
