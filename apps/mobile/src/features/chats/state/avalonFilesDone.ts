import type { AvalonFilesOutcome } from "@t3tools/client-runtime/avalon/avalonFiles";
import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../state/atom-registry";

/**
 * The last change made from a Files sheet, so the list under it shows its Undo once the sheet
 * closes. `at` tells two equal sentences apart.
 */
export const avalonFilesDoneAtom = Atom.make<{
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly text: string;
  readonly batchId: string | null;
  readonly at: number;
} | null>(null).pipe(Atom.keepAlive);

/** The change whose Undo is on its way, so a folder opened meanwhile doesn't offer it again. */
export const avalonFilesUndoingAtom = Atom.make<object | null>(null).pipe(Atom.keepAlive);

// The toast times itself only while it is on screen. This runs wherever the person went, so a
// change never offers its Undo again long after; an Undo they were asked about starts it over.
let timed: object | null = null;
let stop = () => {};
const time = () => {
  const done = appAtomRegistry.get(avalonFilesDoneAtom);
  const next = appAtomRegistry.get(avalonFilesUndoingAtom) === done ? null : done;
  if (next === timed) return;
  stop();
  timed = next;
  if (next === null) return;
  stop = scheduleAvalonBounded({ delayMs: AVALON_UNDO_MS, maxRuns: 1 }, () =>
    appAtomRegistry.set(avalonFilesDoneAtom, null),
  );
};
appAtomRegistry.subscribe(avalonFilesDoneAtom, time);
appAtomRegistry.subscribe(avalonFilesUndoingAtom, time);

// The next person on this phone never sees, or takes back, the last one's change.
avalonSessionEnds.onEnd(({ orgId: environmentId }) => {
  if (appAtomRegistry.get(avalonFilesDoneAtom)?.environmentId === environmentId)
    appAtomRegistry.set(avalonFilesDoneAtom, null);
});

/** Holds a change's text and Undo for the list; null when it was a refusal, which it returns. */
export function avalonFilesReportDone(
  target: { readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId },
  outcome: AvalonFilesOutcome,
): string | null {
  if (outcome._tag !== "done") return outcome.text;
  appAtomRegistry.set(avalonFilesDoneAtom, {
    ...target,
    text: outcome.text,
    batchId: outcome.batchId,
    at: Date.now(),
  });
  return null;
}
