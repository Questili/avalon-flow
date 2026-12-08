import { describe, expect, it } from "vite-plus/test";
import { measurePhone } from "./measure.ts";
import { motionAction } from "./record.ts";

describe("phone measuring kit", () => {
  it("requires a bound agent-device launcher and local Metro port", async () => {
    await expect(
      measurePhone(["--out", "/private/tmp/invalid", "--agent-device", "agent-device"]),
    ).rejects.toThrow("absolute bound launcher");
  });

  it("passes a tokenized action to the device, not a shell command", () => {
    expect(motionAction("press @e4", "keyboard-open")).toEqual({
      args: ["press", "@e4"],
      kind: "keyboard-open",
    });
    expect(() => motionAction("record start elsewhere")).toThrow("one device action");
  });
});

it("classifies pressed style, opacity, ripple, native unknowns and long press without invoking callbacks", async () => {
  const { phoneReviewExpression, phoneSourceCapabilities } = await import("./measure.ts");
  const vm = await import("node:vm");
  const fs = await import("node:fs/promises");
  const mobile = new URL("../../../../apps/mobile/src/", import.meta.url);
  const data = phoneSourceCapabilities(
    await fs.readFile(new URL("features/chats/components/KinMessageBubble.tsx", mobile), "utf8"),
    await fs.readFile(new URL("components/ui/RowPressable.tsx", mobile), "utf8"),
  );
  expect(data).toEqual({ bubbleHaptic: true, rowHover: true });
  const Typeless = () => undefined;
  function Pressable() {}
  function KinMessageBubbleRow() {}
  const host = (tag: number, props: object, parent?: { type: unknown }) => ({
    type: "RCTView",
    stateNode: { _nativeTag: tag },
    return: { type: Pressable, memoizedProps: props, return: parent },
  });
  const controls = [
    host(
      1,
      {
        className: "rounded active:opacity-60",
        onLongPress: () => {
          throw Error("unreachable");
        },
      },
      { type: KinMessageBubbleRow },
    ),
    host(2, { android_ripple: { color: "gray" } }),
    host(3, {
      style: ({ pressed }: { pressed: boolean }) => ({
        backgroundColor: pressed ? "black" : "white",
      }),
    }),
    host(4, {}),
    { type: "NativeView", stateNode: { _nativeTag: 5 }, return: { type: Typeless } },
  ];
  const root = {
    type: null,
    child: controls.reduceRight<object | undefined>(
      (sibling, row) => ({ ...row, sibling }),
      undefined,
    ),
  };
  const metro = Object.assign(() => ({ Platform: { OS: "android" } }), {
    getModules: () => [[1, { isInitialized: true, verboseName: "/react-native/index.js" }]],
  });
  const { reviewSource } = vm.runInNewContext(phoneReviewExpression(data), {
    __DEV__: true,
    __r: metro,
    __REACT_DEVTOOLS_GLOBAL_HOOK__: {
      renderers: new Map([[1, true]]),
      getFiberRoots: () => [{ current: root }],
    },
  });
  expect(reviewSource).toMatchObject({
    1: { pressed: "scale or motion", longPress: "haptic" },
    2: { pressed: "colour only", longPress: null },
    3: { pressed: "colour only", longPress: null },
    4: { pressed: "none", longPress: null },
    5: { pressed: "unknown" },
  });
});

it("publishes native review findings and severity counts in the shared wire shape", async () => {
  const { phoneReviewKit } = await import("./measure.ts");
  const quiet = { name: "Silent toggle", role: "switch", box: [12, 24, 26, 26] } as const;
  const result = phoneReviewKit({
    viewportPoints: [390, 844],
    typeCensus: [],
    findings: [],
    targets: [],
    bars: [],
    barsHeightPct: 0,
    layersPaintOrder: [],
    emptyRectangles: [],
    spacing: { leftEdges: {}, horizontalGaps: {}, verticalGaps: {} },
    reviewInput: {
      siblingSets: [],
      text: [],
      fills: [],
      icons: [],
      controls: [quiet],
      feedback: [
        {
          element: quiet,
          pressed: "none",
          hover: "not applicable",
          focusVisible: "not applicable",
          longPress: "none",
          evidence: "Static fixture Pressable",
        },
      ],
    },
  });
  expect(result.surface).toBe("phone");
  expect(result.review?.feedback[0]?.evidence).toMatch(/^Inferred from source/);
  expect(result.findings).toContainEqual({
    check: "feedback",
    kind: "no-interaction-feedback",
    severity: "medium",
    message:
      "“Silent toggle” switch: no visible feedback indicated; Inferred from source (not observed): Static fixture Pressable",
    boxes: [[12, 24, 26, 26]],
  });
  expect(result.scorecard?.feedback).toEqual({ high: 0, medium: 1, low: 1 });
  expect(result.scorecard?.size.medium).toBe(1);
  expect(result.review?.typeScale.declared).toEqual([11, 12, 13, 14, 16, 18, 21, 26, 30]);
});
