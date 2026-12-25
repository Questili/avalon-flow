import { Blobatar } from "@blobatar/react-native";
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
import type { AvalonFaceState, AvalonFaceTurn } from "@t3tools/client-runtime/avalon/avalonFaces";
import type { AvalonMessage } from "@t3tools/contracts";
import {
  useAvalonFaceDozing,
  useAvalonShownFace,
} from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import { blobatar } from "blobatar";
import { happy, idle, sad, sleepy, smug, surprised, thinking, unsure } from "blobatar/expression";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { View } from "react-native";
import { SvgXml } from "react-native-svg";

import { useAppActive, useReduceMotionEnabled } from "../../../lib/appState";

/** An agent's face on an open chat: what it is doing, and whether it may move. */
export interface AvalonFace {
  readonly state: AvalonFaceState;
  /** The chat is on screen and this face is one of the two allowed to move. */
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

/** What lifts a near-black body off a dark screen; empty for any other. */
export type AvalonFaceTone = { readonly tone?: number };

const NO_MESSAGES: ReadonlyArray<AvalonMessage> = [];

/**
 * Moving, its body and eyes are two still layers whose transforms Reanimated drives, one gesture
 * at a time. It moves only while the agent works; at rest, dozing, in the background, under Reduce
 * Motion or off its screen it is its pose's still picture.
 */
export function AvalonAgentFace(props: {
  readonly seed: string;
  readonly size: number;
  readonly face: AvalonFace;
  readonly tone: AvalonFaceTone;
}) {
  const shown = useAvalonShownFace(
    props.face.state,
    props.face.landing?.turn ?? null,
    props.face.landing?.messages ?? NO_MESSAGES,
  );
  const resting = shown === "idle";
  const active = useAppActive();
  const reduceMotion = useReduceMotionEnabled();
  const awake = props.face.live && active;
  // Motion only while it says something: a resting face gesturing every few seconds kept an idle
  // chat repainting about twenty times a second. At rest it is its pose's still picture.
  // A failed or waiting face lasts until someone acts, so it is still too.
  const settled = resting || shown === "failed" || shown === "waiting";
  const canMove = awake && !reduceMotion && !settled;
  const dozing = useAvalonFaceDozing(
    resting && props.face.live,
    props.face.quietSince ?? null,
    awake,
  );
  const pose: AvalonFacePose = resting && dozing ? "dozing" : shown;
  return (
    <AvalonFitted seed={props.seed} size={props.size}>
      {(frame) =>
        canMove ? (
          <LiveFace seed={props.seed} frame={frame} pose={pose} tone={props.tone} />
        ) : (
          <Blobatar name={props.seed} size={frame.drawn} expression={POSE[pose]} {...props.tone} />
        )
      }
    </AvalonFitted>
  );
}

/** An agent's still picture, its square filling `size`. */
export function AvalonStillBlobatar(props: {
  readonly seed: string;
  readonly size: number;
  readonly tone: AvalonFaceTone;
}) {
  return <Blobatar name={props.seed} size={props.size} {...props.tone} />;
}

/** A still blobatar whose body, not its square, fills `size`: a header's group or agent. */
export function AvalonFittedBlobatar(props: {
  readonly seed: string;
  readonly size: number;
  readonly tone: AvalonFaceTone;
}) {
  return (
    <AvalonFitted seed={props.seed} size={props.size}>
      {(frame) => <AvalonStillBlobatar {...props} size={frame.drawn} />}
    </AvalonFitted>
  );
}

function AvalonFitted(props: {
  readonly seed: string;
  readonly size: number;
  readonly children: (frame: AvalonFaceFrame) => ReactNode;
}) {
  const frame = useMemo(
    () => avalonFaceFrame(blobatar(props.seed, { size: 100 }), props.size),
    [props.seed, props.size],
  );
  return (
    <View style={{ width: props.size, height: props.size }}>
      <View
        style={{
          position: "absolute",
          left: frame.left,
          top: frame.top,
          width: frame.drawn,
          height: frame.drawn,
        }}
      >
        {props.children(frame)}
      </View>
    </View>
  );
}

const EASE: Record<AvalonFaceEase, ReturnType<typeof Easing.bezier>> = {
  linear: Easing.bezier(0, 0, 1, 1),
  in: Easing.bezier(0.5, 0, 0.75, 0),
  out: Easing.bezier(0.25, 1, 0.5, 1),
  inOut: Easing.bezier(0.45, 0, 0.55, 1),
  back: Easing.bezier(0.34, 1.56, 0.64, 1),
};
const SETTLE = Easing.bezier(0.34, 1.4, 0.64, 1);

const CHANNELS = ["x", "y", "r", "sx", "sy"] as const;
type Channel = (typeof CHANNELS)[number];
const AT_REST: Record<Channel, number> = { x: 0, y: 0, r: 0, sx: 1, sy: 1 };

/** One layer's transform as five shared values, so a gesture moves only what it names. */
function useLayer() {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const r = useSharedValue(0);
  const sx = useSharedValue(1);
  const sy = useSharedValue(1);
  return useMemo(() => ({ x, y, r, sx, sy }), [x, y, r, sx, sy]);
}
type Layer = ReturnType<typeof useLayer>;

/** A layer's transform about its centre, its steps in the frame's stage units. */
function useLayerStyle(layer: Layer, frame: AvalonFaceFrame) {
  const unit = frame.unit;
  return useAnimatedStyle(() => ({
    transform: [
      { translateX: layer.x.get() * unit },
      { translateY: layer.y.get() * unit },
      { rotate: `${layer.r.get()}deg` },
      { scaleX: layer.sx.get() },
      { scaleY: layer.sy.get() },
    ],
  }));
}

function LiveFace(props: {
  readonly seed: string;
  readonly frame: AvalonFaceFrame;
  readonly pose: AvalonFacePose;
  readonly tone: AvalonFaceTone;
}) {
  const { pose, frame } = props;
  const { tone } = props.tone;
  const size = frame.drawn;
  const art = useMemo(
    () =>
      avalonFaceLayers(
        blobatar(props.seed, {
          size,
          expression: POSE[pose],
          ...(tone === undefined ? {} : { tone }),
        }),
      ),
    [props.seed, size, pose, tone],
  );
  const restBody = useLayer();
  const restEyes = useLayer();
  const body = useLayer();
  const eyes = useLayer();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles the layers into the new pose's resting tilt or slump; Reanimated lives outside React
  useEffect(() => {
    const rest = AVALON_FACE_REST[pose];
    settle(restBody, rest.body);
    settle(restEyes, rest.eyes);
  }, [pose, restBody, restEyes]);

  const [seed] = useState(() => avalonFaceSeed(props.seed));
  const [motion] = useState(() =>
    createAvalonFaceMotion(seed, (gesture) => playGesture(gesture, body, eyes)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gestures while mounted (mounted only while the face can move); its timer goes with it
  useEffect(() => {
    motion.update({ moving: true, pose });
  }, [motion, pose]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the gesture timer and any gesture in flight when the face goes
  useEffect(() => () => motion.dispose(), [motion]);

  const restBodyStyle = useLayerStyle(restBody, frame);
  const bodyStyle = useLayerStyle(body, frame);
  const restEyesStyle = useLayerStyle(restEyes, frame);
  const eyesStyle = useLayerStyle(eyes, frame);
  const fill = { position: "absolute", top: 0, left: 0, width: size, height: size } as const;

  return (
    <Animated.View style={[{ width: size, height: size }, restBodyStyle]}>
      <Animated.View style={[fill, bodyStyle]}>
        <SvgXml xml={art.body} width={size} height={size} />
        {art.eyes === null ? null : (
          <Animated.View style={[fill, restEyesStyle]}>
            <Animated.View style={[fill, eyesStyle]}>
              <SvgXml xml={art.eyes} width={size} height={size} />
            </Animated.View>
          </Animated.View>
        )}
      </Animated.View>
    </Animated.View>
  );
}

function settle(layer: Layer, to: AvalonFaceTransform) {
  for (const channel of CHANNELS)
    layer[channel].set(
      withTiming(to[channel] ?? AT_REST[channel], { duration: 480, easing: SETTLE }),
    );
}

/** One channel of a gesture as a sequence of timed segments, or null when it never moves. */
function sequenceOf(
  keys: ReadonlyArray<AvalonFaceKey>,
  layer: "body" | "eyes",
  channel: Channel,
  ms: number,
) {
  const values = keys.map((key) => key[layer]?.[channel] ?? AT_REST[channel]);
  if (values.every((value) => value === AT_REST[channel])) return null;
  const steps = keys.slice(1).map((key, index) =>
    withTiming(values[index + 1]!, {
      duration: (key.t - keys[index]!.t) * ms,
      easing: EASE[key.ease ?? "inOut"],
    }),
  );
  return withSequence(...steps);
}

/** One gesture on the body and the eyes, transform only; a cancel lands on the resting pose. */
function playGesture(name: AvalonFaceGestureName, body: Layer, eyes: Layer) {
  const { ms, keys } = AVALON_FACE_GESTURES[name];
  const moved: SharedValue<number>[] = [];
  for (const [layer, values] of [
    ["body", body],
    ["eyes", eyes],
  ] as const)
    for (const channel of CHANNELS) {
      const sequence = sequenceOf(keys, layer, channel, ms);
      if (sequence === null) continue;
      values[channel].set(AT_REST[channel]);
      values[channel].set(sequence);
      moved.push(values[channel]);
    }
  return {
    cancel: () => {
      for (const value of moved) cancelAnimation(value);
      for (const [values] of [[body], [eyes]] as const)
        for (const channel of CHANNELS) values[channel].set(AT_REST[channel]);
    },
  };
}
