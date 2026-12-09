// @effect-diagnostics globalDate:off - A face's gesture timer runs in the client, outside an Effect runtime.
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";

import { KIN_FACE_DOZE_AFTER_MS } from "./kinFaces.ts";
import {
  KIN_FACE_GESTURES,
  kinFaceEntryGesture,
  kinFaceNextGesture,
  type KinFaceGestureName,
  type KinFacePose,
} from "./kinFaceMotion.ts";

/** A gesture as it plays: something the face can stop mid-way. */
interface KinFacePlaying {
  readonly cancel: () => void;
}

/** The first gesture after the face starts moving waits about this long. */
const FIRST_REST_MS = 500;

/**
 * A face's gestures: one at a time with a rest after each, and one timer while it can move, none
 * while it can't (hidden, off screen, reduced motion, not live). A change of pose while moving
 * plays its entry gesture at once; a gesture in flight is cancelled the moment the face stops.
 */
export function createKinFaceMotion(
  seed: number,
  play: (gesture: KinFaceGestureName) => KinFacePlaying | null,
) {
  let cancelTimer: (() => void) | undefined;
  let playing: KinFacePlaying | null = null;
  let moving = false;
  let pose: KinFacePose | null = null;
  let previous: KinFaceGestureName | null = null;
  let step = 0;

  const clear = () => {
    cancelTimer?.();
    cancelTimer = undefined;
  };
  const cancel = () => {
    playing?.cancel();
    playing = null;
  };
  const run = (gesture: KinFaceGestureName) => {
    cancel();
    playing = play(gesture);
    previous = gesture;
    return KIN_FACE_GESTURES[gesture].ms;
  };
  const schedule = (delayMs: number) => {
    const waitMs = Math.min(2_147_483_647, Math.max(0, Math.ceil(delayMs)));
    cancelTimer = scheduleKinBounded({ delayMs: waitMs, maxRuns: 1 }, () => {
      if (pose === null) return;
      const next = kinFaceNextGesture(pose, step++, seed, previous);
      schedule(run(next.gesture) + next.restMs);
    });
  };

  return {
    update(input: { readonly moving: boolean; readonly pose: KinFacePose }) {
      const from = pose;
      pose = input.pose;
      if (!input.moving) {
        moving = false;
        clear();
        cancel();
        return;
      }
      if (moving && from === input.pose) return;
      clear();
      const entry = moving || from === null ? kinFaceEntryGesture(from, input.pose) : null;
      moving = true;
      if (entry !== null) schedule(run(entry) + FIRST_REST_MS);
      else {
        cancel();
        schedule(FIRST_REST_MS);
      }
    },
    dispose() {
      moving = false;
      clear();
      cancel();
    },
  };
}

/**
 * A resting face's one doze timer, armed only while the face can move. Paused, it arms nothing
 * and reads the quiet as it stands each time it is asked, so a still face can still doze.
 */
export function createKinFaceDoze(onDoze: () => void) {
  let cancelTimer: (() => void) | undefined;
  const stop = () => {
    cancelTimer?.();
    cancelTimer = undefined;
  };
  return {
    update(input: {
      readonly resting: boolean;
      readonly moving: boolean;
      readonly quietSince: number;
    }) {
      stop();
      if (!input.resting) return;
      const waitMs = input.quietSince + KIN_FACE_DOZE_AFTER_MS - Date.now();
      if (input.moving) {
        const delayMs = Math.min(2_147_483_647, Math.max(0, Math.ceil(waitMs)));
        cancelTimer = scheduleKinBounded({ delayMs, maxRuns: 1 }, onDoze);
      } else if (waitMs <= 0) onDoze();
    },
    dispose: stop,
  };
}
