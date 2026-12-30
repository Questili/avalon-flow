// oxlint-disable effecttsgo/global-date -- A face reads the clock in React, outside an Effect runtime.
import type { AvalonMessage, AvalonPresence } from "@t3tools/contracts/avalonChat";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useEffect, useState, useSyncExternalStore } from "react";

import { createAvalonFaceDoze } from "../avalonFaceBeats.ts";
import { createAvalonLabelHold, type AvalonLabelHoldSnapshot } from "../avalonLive.ts";
import {
  AVALON_FACE_DONE_MS,
  AVALON_FACE_NOTICE_MS,
  AVALON_FACE_REST,
  avalonEndedTurns,
  avalonFaceStep,
  avalonLastPersonMessage,
  avalonLineSlots,
  avalonTurnLanded,
  type AvalonFaceState,
  type AvalonFaceTurn,
} from "../avalonFaces.ts";

/** How long a finished line waits for its reply to land before it gives up on the hop. */
const LANDING_GRACE_MS = 3_000;

const sameTurn = (a: AvalonFaceTurn | null, b: AvalonFaceTurn | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.agentId === b.agentId &&
    a.wakeupId === b.wakeupId &&
    a.startedAt === b.startedAt);

/**
 * The state a face shows: its own, with a short celebration once a turn it watched has landed a
 * reply, and a start when the person writes. `turn` is its working line's turn while there is
 * one; a stop or a failure just rests.
 */
export function useAvalonShownFace(
  state: AvalonFaceState,
  turn: AvalonFaceTurn | null,
  messages: ReadonlyArray<AvalonMessage>,
  animate = true,
): AvalonFaceState {
  const [memory, setMemory] = useState(AVALON_FACE_REST);
  const [hopping, setHopping] = useState(false);
  const step = avalonFaceStep(memory, { state, turn, messages });
  if (!sameTurn(step.memory.turn, memory.turn) || step.memory.celebrated !== memory.celebrated) {
    setMemory(step.memory);
    if (step.done && animate) setHopping(true);
  }
  if (!animate && hopping) setHopping(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the done moment on a timer
  useEffect(() => {
    if (!hopping || !animate) return;
    return scheduleAvalonBounded({ delayMs: AVALON_FACE_DONE_MS, maxRuns: 1 }, () =>
      setHopping(false),
    );
  }, [hopping, animate]);
  const person = avalonLastPersonMessage(messages);
  const [seen, setSeen] = useState(person);
  const [noticing, setNoticing] = useState(false);
  if (person !== seen) {
    setSeen(person);
    if (person !== null && animate) setNoticing(true);
  }
  if (!animate && noticing) setNoticing(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the noticed moment on a timer
  useEffect(() => {
    if (!noticing || !animate) return;
    return scheduleAvalonBounded({ delayMs: AVALON_FACE_NOTICE_MS, maxRuns: 1 }, () =>
      setNoticing(false),
    );
  }, [noticing, animate]);
  if (state !== "idle") return state;
  if (!animate) return "idle";
  return hopping ? "done" : noticing ? "noticed" : "idle";
}

/**
 * True once a resting face has been quiet for `AVALON_FACE_DOZE_AFTER_MS`. While it can move, one
 * timer to that moment; paused, no timer: the quiet is read when it pauses, resumes or changes.
 */
export function useAvalonFaceDozing(
  resting: boolean,
  quietSince: string | null,
  moving: boolean,
): boolean {
  const [shownAt] = useState(() => Date.now());
  const since = quietSince === null ? shownAt : Date.parse(quietSince);
  const key = `${resting}:${since}`;
  const [dozingAt, setDozingAt] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms the one doze timer only while the face can move
  useEffect(() => {
    const doze = createAvalonFaceDoze(() => setDozingAt(key));
    doze.update({ resting, moving, quietSince: since });
    return doze.dispose;
  }, [key, resting, moving, since]);
  return resting && dozingAt === key;
}

/** The rows a chat's working lines and done moments sit in; see `avalonLineSlots`. */
export function useAvalonLineSlots(shown: ReadonlyArray<string>): ReadonlyArray<string> {
  const [slots, setSlots] = useState<ReadonlyArray<string>>(shown);
  const next = avalonLineSlots(slots, shown);
  const same = next.length === slots.length && next.every((agentId, i) => agentId === slots[i]);
  if (!same) setSlots(next);
  return same ? slots : next;
}

/**
 * Agents whose working line ended and whose reply has landed, each held for the done moment so
 * its face can take the reply in where the line stood. A line waits briefly for its reply; a
 * turn that was stopped, failed or posted nothing never hops.
 */
export function useAvalonDoneFaces(
  presence: ReadonlyArray<AvalonPresence>,
  messages: ReadonlyArray<AvalonMessage>,
): ReadonlyArray<string> {
  const [last, setLast] = useState(presence);
  const [ended, setEnded] = useState<ReadonlyArray<AvalonFaceTurn>>([]);
  const [done, setDone] = useState<ReadonlyArray<string>>([]);
  let waiting = ended;
  if (last !== presence) {
    setLast(presence);
    const active = new Set<string>(presence.map((one) => one.agentId));
    waiting = [
      ...ended.filter((one) => !active.has(one.agentId)),
      ...avalonEndedTurns(last, presence),
    ];
    setEnded(waiting);
  }
  const landed = waiting.filter((one) => avalonTurnLanded(messages, one));
  if (landed.length > 0) {
    setEnded(waiting.filter((one) => !landed.includes(one)));
    setDone([
      ...done.filter((agentId) => !landed.some((one) => one.agentId === agentId)),
      ...landed.map((one) => one.agentId),
    ]);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives up on a reply that hasn't landed
  useEffect(() => {
    if (ended.length === 0) return;
    return scheduleAvalonBounded({ delayMs: LANDING_GRACE_MS, maxRuns: 1 }, () => setEnded([]));
  }, [ended]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the done moment on a timer
  useEffect(() => {
    if (done.length === 0) return;
    return scheduleAvalonBounded({ delayMs: AVALON_FACE_DONE_MS, maxRuns: 1 }, () => setDone([]));
  }, [done]);
  return done;
}

/**
 * A chat's label hold: brief tool labels stay readable before "Thinking" replaces them. One per
 * chat, so its header face and its working lines read the same words.
 */
export function useAvalonLabelHold(
  presence: ReadonlyArray<AvalonPresence>,
): AvalonLabelHoldSnapshot {
  const [hold] = useState(createAvalonLabelHold);
  const held = useSyncExternalStore(hold.subscribe, hold.snapshot, hold.snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms or cancels a single expiry timer per working line so brief tool labels stay readable
  useEffect(() => {
    hold.sync(presence);
  }, [hold, presence]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any pending label-hold timers on unmount
  useEffect(() => () => hold.dispose(), [hold]);
  return held;
}
