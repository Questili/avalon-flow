import type {
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
  AvalonEngineDraftView,
} from "@t3tools/contracts";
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
  const [sent, setSent] = useState<AvalonAdjustEdits | null>(null);
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly value: AvalonEngineAdjustPreview | AvalonAdjustUnknown;
  } | null>(null);
  const [tries, setTries] = useState(0);

  const patch = sent === edits ? null : avalonAdjustPatch(view, edits);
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
    saved: () => setSent(edits),
    reset: () => setEdits(avalonAdjustEdits(view)),
  };
}

export type AvalonAdjustForm = ReturnType<typeof useAvalonAdjustForm>;

/** Starts the check of a draft Settings made once, unless it has an answer or is under way. */
export function useAvalonCheckOnArrival(input: {
  /** The revision Settings just made, or null when the draft was opened some other way. */
  readonly made: number | null;
  readonly draft: Pick<
    AvalonEngineDraftView,
    "rev" | "live" | "problems" | "report" | "card" | "checking"
  > | null;
  readonly online: boolean;
  readonly refresh: () => void;
  readonly check: () => void;
}) {
  const { made, draft, online, refresh, check } = input;
  const did = useRef<"nothing" | "read" | "checked">("nothing");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host's check starts once the draft that was just made arrives here
  useEffect(() => {
    if (made === null || draft === null || !online || did.current === "checked") return;
    if (draft.rev < made) {
      // What is on screen was read before the change was saved.
      if (did.current === "nothing") refresh();
      did.current = "read";
      return;
    }
    did.current = "checked";
    const settled =
      draft.rev !== made ||
      draft.live === true ||
      draft.problems.length > 0 ||
      draft.report !== undefined ||
      draft.card !== null ||
      draft.checking === true;
    if (!settled) check();
  }, [made, draft, online, refresh, check]);
}
