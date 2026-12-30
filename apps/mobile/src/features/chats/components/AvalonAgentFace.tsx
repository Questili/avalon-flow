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
import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import {
  useAvalonFaceDozing,
  useAvalonShownFace,
} from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import { blobatar } from "blobatar";
import { happy, idle, sad, sleepy, smug, surprised, thinking, unsure } from "blobatar/expression";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, View } from "react-native";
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
 * Moving, its body and eyes are two still layers whose transforms React Native's native Animated
 * driver runs, one gesture at a time — avoiding Reanimated ShadowTree commits beside streaming
 * chat. It moves only while the agent works; at rest, dozing, in the background, under Reduce
 * Motion or off its screen it is its pose's still picture.
 */
export function AvalonAgentFace(props: {
  readonly seed: string;
  readonly size: number;
  readonly face: AvalonFace;
  readonly tone: AvalonFaceTone;
}) {
  const active = useAppActive();
  const reduceMotion = useReduceMotionEnabled();
  const awake = props.face.live && active;
  const mayReact =
    awake && !reduceMotion && props.face.state !== "failed" && props.face.state !== "waiting";
  const shown = useAvalonShownFace(
    props.face.state,
    props.face.landing?.turn ?? null,
    props.face.landing?.messages ?? NO_MESSAGES,
    mayReact,
  );
  const resting = shown === "idle";
  // Motion only while it says something: a resting face gesturing every few seconds kept an idle
  // chat repainting about twenty times a second. At rest it is its pose's still picture.
  // A failed or waiting face lasts until someone acts, so it is still too.
  const settled = resting || shown === "failed" || shown === "waiting";
  const canMove = awake && !reduceMotion && !settled;
  // Pass `canMove` so idle and Reduce Motion faces never arm a doze timer (they still render
  // `"dozing"` immediately when `quietSince` is already past the threshold).
  const dozing = useAvalonFaceDozing(
    resting && props.face.live,
    props.face.quietSince ?? null,
    canMove,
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

const EASE: Record<AvalonFaceEase, (t: number) => number> = {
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

type NativeLayer = {
  readonly x: Animated.Value;
  readonly y: Animated.Value;
  readonly r: Animated.Value;
  readonly sx: Animated.Value;
  readonly sy: Animated.Value;
  readonly rotate: Animated.AnimatedInterpolation<string>;
};

function makeNativeLayer(initial: AvalonFaceTransform, unit: number): NativeLayer {
  const x = new Animated.Value((initial.x ?? 0) * unit);
  const y = new Animated.Value((initial.y ?? 0) * unit);
  const r = new Animated.Value(initial.r ?? 0);
  const sx = new Animated.Value(initial.sx ?? 1);
  const sy = new Animated.Value(initial.sy ?? 1);
  const rotate = r.interpolate({
    inputRange: [-360, 360],
    outputRange: ["-360deg", "360deg"],
  });
  return { x, y, r, sx, sy, rotate };
}

function channelValue(
  rest: AvalonFaceTransform,
  gesture: AvalonFaceTransform | undefined,
  channel: Channel,
  unit: number,
): number {
  if (channel === "sx" || channel === "sy") {
    return (rest[channel] ?? 1) * (gesture?.[channel] ?? 1);
  }
  const base = (rest[channel] ?? 0) + (gesture?.[channel] ?? 0);
  return channel === "x" || channel === "y" ? base * unit : base;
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
  const unit = frame.unit;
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

  // Two native-driven layers (body + eyes) compose both resting pose and gestures without
  // Reanimated SharedValues or ShadowTree commits.
  const [layers] = useState(() => {
    const initial = AVALON_FACE_REST[pose];
    return {
      body: makeNativeLayer(initial.body, unit),
      eyes: makeNativeLayer(initial.eyes, unit),
    };
  });
  const [seed] = useState(() => avalonFaceSeed(props.seed));
  const targetRef = useRef({ pose, unit });
  const motionRef = useRef<ReturnType<typeof createAvalonFaceMotion> | null>(null);
  const entryChannelsRef = useRef<ReadonlySet<string> | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any prior gesture before settling into the new pose so old-pose cancellation never clobbers the settle animation
  useEffect(() => {
    targetRef.current = { pose, unit };
    if (motionRef.current === null) {
      motionRef.current = createAvalonFaceMotion(seed, (gesture) => {
        const played = playGestureNative(
          gesture,
          targetRef.current.pose,
          targetRef.current.unit,
          layers.body,
          layers.eyes,
        );
        entryChannelsRef.current = played.channels;
        return played;
      });
    }
    entryChannelsRef.current = undefined;
    motionRef.current.update({ moving: true, pose });
    const rest = AVALON_FACE_REST[pose];
    const anim = settleNative(
      layers.body,
      rest.body,
      unit,
      layers.eyes,
      rest.eyes,
      entryChannelsRef.current,
    );
    anim?.start();
    return () => anim?.stop();
  }, [pose, unit, layers, seed]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the gesture timer and any gesture in flight when the face goes
  useEffect(
    () => () => {
      motionRef.current?.dispose();
      motionRef.current = null;
    },
    [],
  );

  const bodyTransform = useMemo(
    () => ({
      transform: [
        { translateX: layers.body.x },
        { translateY: layers.body.y },
        { rotate: layers.body.rotate },
        { scaleX: layers.body.sx },
        { scaleY: layers.body.sy },
      ],
    }),
    [layers],
  );
  const eyesTransform = useMemo(
    () => ({
      transform: [
        { translateX: layers.eyes.x },
        { translateY: layers.eyes.y },
        { rotate: layers.eyes.rotate },
        { scaleX: layers.eyes.sx },
        { scaleY: layers.eyes.sy },
      ],
    }),
    [layers],
  );
  const fill = { position: "absolute", top: 0, left: 0, width: size, height: size } as const;

  return (
    <Animated.View style={[{ width: size, height: size }, bodyTransform]}>
      <SvgXml xml={art.body} width={size} height={size} />
      {art.eyes === null ? null : (
        <Animated.View style={[fill, eyesTransform]}>
          <SvgXml xml={art.eyes} width={size} height={size} />
        </Animated.View>
      )}
    </Animated.View>
  );
}

function settleNative(
  body: NativeLayer,
  bodyRest: AvalonFaceTransform,
  unit: number,
  eyes: NativeLayer,
  eyesRest: AvalonFaceTransform,
  skipChannels?: ReadonlySet<string>,
) {
  const animations: Array<Animated.CompositeAnimation> = [];
  for (const [layerName, layer, to] of [
    ["body", body, bodyRest],
    ["eyes", eyes, eyesRest],
  ] as const) {
    for (const channel of CHANNELS) {
      if (skipChannels?.has(`${layerName}.${channel}`)) continue;
      animations.push(
        Animated.timing(layer[channel], {
          toValue: channelValue(to, undefined, channel, unit),
          duration: 480,
          easing: SETTLE,
          useNativeDriver: true,
        }),
      );
    }
  }
  return animations.length > 0 ? Animated.parallel(animations) : null;
}

/** One channel of a gesture as a native-driven sequence, or null when it never moves. */
function sequenceOf(
  keys: ReadonlyArray<AvalonFaceKey>,
  layerName: "body" | "eyes",
  layer: NativeLayer,
  rest: AvalonFaceTransform,
  channel: Channel,
  ms: number,
  unit: number,
) {
  const values = keys.map((key) => key[layerName]?.[channel] ?? AT_REST[channel]);
  if (values.every((value) => value === AT_REST[channel])) return null;
  const steps = keys.slice(1).map((key, index) =>
    Animated.timing(layer[channel], {
      toValue: channelValue(rest, key[layerName], channel, unit),
      duration: (key.t - keys[index]!.t) * ms,
      easing: EASE[key.ease ?? "inOut"],
      useNativeDriver: true,
    }),
  );
  return Animated.sequence(steps);
}

/** One gesture on the body and the eyes, native-driven transform only; cancel snaps to rest. */
function playGestureNative(
  name: AvalonFaceGestureName,
  pose: AvalonFacePose,
  unit: number,
  body: NativeLayer,
  eyes: NativeLayer,
) {
  const { ms, keys } = AVALON_FACE_GESTURES[name];
  const rest = AVALON_FACE_REST[pose];
  const animations: Array<Animated.CompositeAnimation> = [];
  const moved: Array<readonly [Animated.Value, number]> = [];
  const channels = new Set<string>();
  for (const [layerName, layer, layerRest] of [
    ["body", body, rest.body],
    ["eyes", eyes, rest.eyes],
  ] as const) {
    for (const channel of CHANNELS) {
      const sequence = sequenceOf(keys, layerName, layer, layerRest, channel, ms, unit);
      if (sequence === null) continue;
      const base = channelValue(layerRest, undefined, channel, unit);
      layer[channel].setValue(base);
      animations.push(sequence);
      moved.push([layer[channel], base]);
      channels.add(`${layerName}.${channel}`);
    }
  }
  const running = animations.length > 0 ? Animated.parallel(animations) : null;
  running?.start();
  return {
    channels,
    cancel: () => {
      running?.stop();
      for (const [value, base] of moved) value.setValue(base);
    },
  };
}
