import { Blobatar } from "@blobatar/react";
import { createAvalonFaceMotion } from "@t3tools/client-runtime/avalon/avalonFaceBeats";
import {
  AVALON_FACE_GESTURES,
  AVALON_FACE_REST,
  avalonFaceFrame,
  avalonFaceLayers,
  avalonFaceExpressions,
  avalonFaceSeed,
  type AvalonFaceEase,
  type AvalonFaceFrame,
  type AvalonFaceGestureName,
  type AvalonFaceKey,
  type AvalonFacePose,
  type AvalonFaceTransform,
} from "@t3tools/client-runtime/avalon/avalonFaceMotion";
import {
  avalonAgentToneForTheme,
  type AvalonFaceState,
  type AvalonFaceTurn,
} from "@t3tools/client-runtime/avalon/avalonFaces";
import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import {
  useAvalonFaceDozing,
  useAvalonShownFace,
} from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import { blobatar, traits } from "blobatar";
import { happy, idle, sad, sleepy, smug, surprised, thinking, unsure } from "blobatar/expression";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { useRenderedAppearance } from "../hooks/useTheme";
import "./avalonFace.css";

/** An agent's face on an open chat: what it is doing, and whether it may move. */
export interface AvalonFace {
  readonly state: AvalonFaceState;
  readonly live: boolean;
  /** When the chat last changed; a resting face dozes after a long quiet. */
  readonly quietSince?: string | null;
  /** The turn the face watches and the chat's messages: it celebrates when its reply lands. */
  readonly landing?: {
    readonly turn: AvalonFaceTurn | null;
    readonly messages: ReadonlyArray<AvalonMessage>;
  };
}

const POSE = avalonFaceExpressions({ happy, idle, sad, sleepy, smug, surprised, thinking, unsure });

const NO_MESSAGES: ReadonlyArray<AvalonMessage> = [];

export function useAgentBlobatarTone(seed: string): number | undefined {
  const dark = useRenderedAppearance() === "dark";
  return avalonAgentToneForTheme(traits(seed)("tone"), dark);
}

/**
 * Still, it is one image of its pose, as cheap as any avatar. Live, it is a small creature: its
 * body and its eyes drawn as two images on layers the compositor moves, with one gesture at a time
 * (a glance, a blink, a shift of weight, a hop) and a rest between them. Nothing repaints.
 */
export function AvalonAgentFace(props: {
  readonly seed: string;
  readonly size: number;
  readonly face: AvalonFace;
}) {
  const shown = useAvalonShownFace(
    props.face.state,
    props.face.landing?.turn ?? null,
    props.face.landing?.messages ?? NO_MESSAGES,
  );
  const tone = useAgentBlobatarTone(props.seed);
  return (
    <AvalonFitted seed={props.seed} size={props.size}>
      {(frame) =>
        props.face.live ? (
          <LiveFace
            seed={props.seed}
            frame={frame}
            shown={shown}
            quietSince={props.face.quietSince ?? null}
            tone={tone}
          />
        ) : (
          <Blobatar
            name={props.seed}
            size={frame.drawn}
            expression={POSE[shown]}
            {...(tone === undefined ? {} : { tone })}
            alt=""
          />
        )
      }
    </AvalonFitted>
  );
}

/** A still blobatar whose body, not its square, fills `size`: a header's group or agent. */
export function AvalonFittedBlobatar(props: { readonly seed: string; readonly size: number }) {
  const tone = useAgentBlobatarTone(props.seed);
  return (
    <AvalonFitted seed={props.seed} size={props.size}>
      {(frame) => (
        <Blobatar
          name={props.seed}
          size={frame.drawn}
          {...(tone === undefined ? {} : { tone })}
          alt=""
          draggable={false}
        />
      )}
    </AvalonFitted>
  );
}

function AvalonFitted(props: {
  readonly seed: string;
  readonly size: number;
  readonly children: (frame: AvalonFaceFrame) => ReactNode;
}) {
  const frame = avalonFaceFrame(blobatar(props.seed, { size: 100 }), props.size);
  return (
    <span
      className="relative inline-flex flex-none"
      style={{ width: props.size, height: props.size }}
    >
      <span
        className="absolute"
        style={{ left: frame.left, top: frame.top, width: frame.drawn, height: frame.drawn }}
      >
        {props.children(frame)}
      </span>
    </span>
  );
}

const svgUrl = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

function LiveFace(props: {
  readonly seed: string;
  readonly frame: AvalonFaceFrame;
  readonly shown: AvalonFaceState;
  readonly quietSince: string | null;
  readonly tone: number | undefined;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const body = useRef<HTMLSpanElement>(null);
  const eyes = useRef<HTMLSpanElement>(null);
  const resting = props.shown === "idle";
  const running = useFaceRunning(root);
  const dozing = useAvalonFaceDozing(resting, props.quietSince, running);
  const pose: AvalonFacePose = resting && dozing ? "dozing" : props.shown;
  const layers = avalonFaceLayers(
    blobatar(props.seed, {
      size: 96,
      expression: POSE[pose],
      ...(props.tone === undefined ? {} : { tone: props.tone }),
    }),
  );
  const art = {
    body: svgUrl(layers.body),
    eyes: layers.eyes === null ? null : svgUrl(layers.eyes),
  };

  const step = props.frame.unit / props.frame.drawn;
  const motion = useRef<ReturnType<typeof createAvalonFaceMotion> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the face's gesture timer for as long as it is mounted
  useEffect(() => {
    const own = createAvalonFaceMotion(avalonFaceSeed(props.seed), (gesture) =>
      playGesture(gesture, body.current, eyes.current, step),
    );
    motion.current = own;
    return () => {
      own.dispose();
      motion.current = null;
    };
  }, [props.seed, step]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gestures only while the face can move; a gesture in flight stops when it can't
  useEffect(() => {
    motion.current?.update({ moving: running, pose });
  }, [running, pose]);

  const rest = AVALON_FACE_REST[pose];
  return (
    <span
      ref={root}
      data-avalon-face={pose}
      className="relative inline-flex flex-none leading-none"
      style={
        {
          width: props.frame.drawn,
          height: props.frame.drawn,
          "--visible-animation-will-change": running ? "transform" : "auto",
        } as CSSProperties
      }
    >
      <span data-avalon-face-rest="" style={{ transform: transformOf(rest.body, step) }}>
        <span ref={body} data-avalon-face-body="">
          <img src={art.body} alt="" draggable={false} />
          {art.eyes === null ? null : (
            <span data-avalon-face-eyes-rest="" style={{ transform: transformOf(rest.eyes, step) }}>
              <span ref={eyes} data-avalon-face-eyes="">
                <img src={art.eyes} alt="" draggable={false} />
              </span>
            </span>
          )}
        </span>
      </span>
    </span>
  );
}

/**
 * Whether this face may move: on screen, in a visible tab, and without reduced motion. Its
 * gestures follow this at once, so a change lands on the still pose instead of finishing one.
 */
function useFaceRunning(root: RefObject<HTMLElement | null>): boolean {
  const [running, setRunning] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the browser's intersection, tab visibility and reduced-motion signals
  useEffect(() => {
    const element = root.current;
    if (element === null || typeof IntersectionObserver === "undefined") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let intersecting = false;
    const update = () =>
      setRunning(intersecting && document.visibilityState === "visible" && !reduced.matches);
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) intersecting = entry.isIntersecting;
      update();
    });
    observer.observe(element);
    reduced.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      reduced.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [root]);
  return running;
}

const EASE: Record<AvalonFaceEase, string> = {
  linear: "linear",
  in: "cubic-bezier(0.5, 0, 0.75, 0)",
  out: "cubic-bezier(0.25, 1, 0.5, 1)",
  inOut: "cubic-bezier(0.45, 0, 0.55, 1)",
  back: "cubic-bezier(0.34, 1.56, 0.64, 1)",
};

/** `step` turns the transform's stage fractions into fractions of the drawing it moves. */
const transformOf = (t: AvalonFaceTransform | undefined, step: number) =>
  `translate(${(t?.x ?? 0) * step * 100}%, ${(t?.y ?? 0) * step * 100}%) rotate(${t?.r ?? 0}deg) scale(${t?.sx ?? 1}, ${t?.sy ?? 1})`;

/** A gesture's keys as one layer's keyframes; each segment eases as the key it arrives at asks. */
const framesOf = (
  keys: ReadonlyArray<AvalonFaceKey>,
  layer: "body" | "eyes",
  step: number,
): Keyframe[] =>
  keys.map((key, index) => ({
    offset: key.t,
    transform: transformOf(key[layer], step),
    easing: EASE[keys[index + 1]?.ease ?? "inOut"],
  }));

/** One gesture on the body and the eyes, transform only, so the compositor plays every frame. */
function playGesture(
  name: AvalonFaceGestureName,
  body: HTMLElement | null,
  eyes: HTMLElement | null,
  step: number,
) {
  const { ms, keys } = AVALON_FACE_GESTURES[name];
  const moves = [
    body?.animate(framesOf(keys, "body", step), { duration: ms }),
    keys.some((key) => key.eyes !== undefined)
      ? eyes?.animate(framesOf(keys, "eyes", step), { duration: ms })
      : undefined,
  ];
  return {
    cancel: () => {
      for (const move of moves) move?.cancel();
    },
  };
}
