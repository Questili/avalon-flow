// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- A face's gesture timer runs in the client, outside an Effect runtime.
import { AVALON_FACE_DOZE_AFTER_MS } from "./avalonFaces.ts";
import {
  AVALON_FACE_GESTURES,
  avalonFaceEntryGesture,
  avalonFaceNextGesture,
  type AvalonFaceGestureName,
  type AvalonFacePose,
} from "./avalonFaceMotion.ts";

/** A gesture as it plays: something the face can stop mid-way. */
interface AvalonFacePlaying {
  readonly cancel: () => void;
}

/** The first gesture after the face starts moving waits about this long. */
const FIRST_REST_MS = 500;

/**
 * A face's gestures: one at a time with a rest after each, and one timer while it can move, none
 * while it can't (hidden, off screen, reduced motion, not live). A change of pose while moving
 * plays its entry gesture at once; a gesture in flight is cancelled the moment the face stops.
 */
export function createAvalonFaceMotion(
  seed: number,
  play: (gesture: AvalonFaceGestureName) => AvalonFacePlaying | null,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let playing: AvalonFacePlaying | null = null;
  let moving = false;
  let pose: AvalonFacePose | null = null;
  let previous: AvalonFaceGestureName | null = null;
  let step = 0;

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const cancel = () => {
    playing?.cancel();
    playing = null;
  };
  const run = (gesture: AvalonFaceGestureName) => {
    cancel();
    playing = play(gesture);
    previous = gesture;
    return AVALON_FACE_GESTURES[gesture].ms;
  };
  const schedule = (delayMs: number) => {
    timer = setTimeout(() => {
      if (pose === null) return;
      const next = avalonFaceNextGesture(pose, step++, seed, previous);
      schedule(run(next.gesture) + next.restMs);
    }, delayMs);
  };

  return {
    update(input: { readonly moving: boolean; readonly pose: AvalonFacePose }) {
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
      const entry = moving || from === null ? avalonFaceEntryGesture(from, input.pose) : null;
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
export function createAvalonFaceDoze(onDoze: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    update(input: {
      readonly resting: boolean;
      readonly moving: boolean;
      readonly quietSince: number;
    }) {
      stop();
      if (!input.resting) return;
      const waitMs = input.quietSince + AVALON_FACE_DOZE_AFTER_MS - Date.now();
      if (input.moving) timer = setTimeout(onDoze, Math.max(0, waitMs));
      else if (waitMs <= 0) onDoze();
    },
    dispose: stop,
  };
}
