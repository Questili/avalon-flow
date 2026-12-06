// @effect-diagnostics nodeBuiltinImport:off - the standalone CLI drives local executables and artifact files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { DesignFrame } from "../web/design.ts";
import { androidAxInPoints, requireAndroidForeground } from "../../phone/android-ax.ts";
import type { AxSnapshot } from "../../phone/connection.ts";
import { phonePlatform, type PhonePlatform } from "../../phone/platform.ts";
import { collectExpression } from "./collect.ts";
import { device, safePort } from "./device.ts";
import { inspect } from "./inspector.ts";
import { phoneKitFile, type PhoneMeasurement } from "./wire.ts";
import { record } from "./record.ts";
import {
  elementName,
  reviewScreen,
  scorecard,
  type ReviewInput,
  type ReviewedKit,
} from "../web/review.ts";

const sourceRoot = "../../../../apps/mobile/src/";
const bubblePath = "features/chats/components/KinMessageBubble.tsx";
const hoverPath = "components/ui/RowPressable.tsx";
const mobileScale = [
  ...NodeFS.readFileSync(new URL(sourceRoot + "lib/typography.ts", import.meta.url), "utf8")
    .split("} as const;")[0]!
    .matchAll(/fontSize:\s*(\d+)/g),
].map((match) => Number(match[1]));

export function phoneSourceCapabilities(bubble: string, row: string) {
  return {
    bubbleHaptic: /onLongPress=\{[\s\S]{0,300}Haptics\.impactAsync/.test(bubble),
    rowHover: /hoverGesture[\s\S]+!hovered/.test(row),
  };
}

export function phoneReviewExpression(capabilities: ReturnType<typeof phoneSourceCapabilities>) {
  return `(() => {
    const tree = ${collectExpression};
    const { bubbleHaptic, rowHover } = ${JSON.stringify(capabilities)};
    const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    const metro = globalThis.__r;
    const rnEntry = [...(metro?.getModules?.() ?? [])].find(([, entry]) =>
      entry.isInitialized && entry.verboseName?.endsWith("/react-native/index.js"));
    const platform = rnEntry ? metro(rnEntry[0]).Platform.OS : null;
    const source = {};
    const nameOf = (fiber) => fiber.type?.displayName ?? fiber.type?.name ??
      fiber.type?.render?.displayName ?? fiber.type?.render?.name ?? "";
    const callbackResponse = (fn) => {
      if (typeof fn !== "function") return "none";
      const body = Function.prototype.toString.call(fn);
      if (/Haptics|impactAsync|selectionAsync|notificationAsync/.test(body)) return "haptic";
      if (/withTiming|withSpring|Animated\\.|scale.*(?:value|set)/.test(body)) return "scale or motion";
      return "unknown";
    };
    for (const renderer of hook.renderers.keys()) {
      const queue = [...hook.getFiberRoots(renderer)].map(root => root.current);
      while (queue.length) {
        const f = queue.pop();
        if (f.child) queue.push(f.child);
        if (f.sibling) queue.push(f.sibling);
        if (typeof f.type !== "string") continue;
        const tag = f.stateNode?.canonical?.nativeTag ?? f.stateNode?._nativeTag;
        if (!tag) continue;
        let pressedProps, textRole, row = false, isBubble = false, className = "";
        for (let p = f.return; p && typeof p.type !== "string"; p = p.return) {
          const name = nameOf(p);
          const props = p.memoizedProps ?? {};
          if (name === "Pressable") pressedProps ??= props;
          if (name === "RowPressable") row = true;
          if (name === "KinMessageBubbleRow" || nameOf(p._debugOwner ?? {}) === "KinMessageBubbleRow")
            isBubble = true;
          if (typeof props.className === "string") className += " " + props.className;
          textRole ??= props.textRole;
        }
        const props = pressedProps ?? f.memoizedProps ?? {};
        const host = f.memoizedProps ?? {};
        const style = rnEntry ? metro(rnEntry[0]).StyleSheet?.flatten?.(host.style) ?? {} : {};
        const owner = nameOf(f._debugOwner ?? {});
        const selected = host.accessibilityState?.selected === true || host.accessibilityState?.checked === true;
        const strokeWidth = Number(host.strokeWidth);
        const svgWidth = Number(host.vbWidth ?? String(host.viewBox ?? "").split(/\\s+/)[2]);
        const modal = host.accessibilityViewIsModal === true || host["aria-modal"] === true;
        const skeleton = /Skeleton/.test(owner) && !/Skeletons$/.test(owner) ||
          /^skeleton(?:[-_]|$)/i.test(host.testID ?? "");
        const describedBy = host.accessibilityDescribedBy ?? host["aria-describedby"];
        const fields = Object.fromEntries(["gap", "rowGap", "columnGap", "borderTopLeftRadius",
          "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius"].flatMap((key) =>
            typeof style[key] === "number" ? [[key, style[key]]] : []));

        const modifiers = className.trim().split(/\\s+/);
        const active = modifiers.filter(c => c.includes("active:"));
        const applied = (classes) => classes.some(c => /opacity|scale|translate|rotate|animate/.test(c)) ? "scale or motion" :
          classes.some(c => /bg-|text-|border-|shadow|ring|color/.test(c)) ? "colour only" : "none";
        let pressed = applied(active);
        if (pressed === "none" && platform === "android" && props.android_ripple) pressed = "colour only";
        if (pressed === "none") pressed = callbackResponse(props.onPressIn);
        if (pressed === "none" && typeof props.style === "function") {
          const style = Function.prototype.toString.call(props.style);
          pressed = /pressed/.test(style) && /opacity|scale|transform/.test(style) ? "scale or motion" :
            /pressed/.test(style) && /backgroundColor|color|borderColor/.test(style) ? "colour only" : "unknown";
        }
        if (pressed === "none" && typeof props.children === "function" && !row) {
          const child = Function.prototype.toString.call(props.children);
          pressed = /pressed/.test(child) ? "unknown" : pressed;
        }
        if (pressed === "none" && !pressedProps) pressed = "unknown";
        const longPress = typeof props.onLongPress === "function";
        source[tag] = {
          selected, modal, skeleton, describedBy, fields, svgWidth,
          strokeWidth: Number.isFinite(strokeWidth) ? strokeWidth : undefined,
          pressed, hover: row && rowHover ? "colour only" : applied(modifiers.filter(c => c.includes("hover:"))),
          focusVisible: applied(modifiers.filter(c => c.includes("focus-visible:"))),
          longPress: longPress ? (isBubble && bubbleHaptic ? "haptic" : callbackResponse(props.onLongPress)) : null,
          evidence: "Inferred from source (not observed): " + (isBubble && longPress && bubbleHaptic ? "${bubblePath}" :
            row && rowHover ? "${hoverPath}; Android ripple only on Android" :
            pressedProps ? "React Pressable props and callback source (not executed)" : "Native host feedback not exposed"),
          textRole, primary: modifiers.includes("bg-primary"),
          destructive: modifiers.some(c => c === "bg-danger" || c === "bg-destructive"),
        };
      }
    }
    const application = globalThis.expo?.modules?.ExpoApplication;
    const nativeApp = {
      id: application?.applicationId,
      name: application?.applicationName,
      buildNumber: application?.nativeBuildVersion,
    };
    return { ...tree, nativeApp, reviewSource: source };
  })()`;
}

export function phoneReviewKit(
  report: PhoneMeasurement & {
    readonly design?: DesignFrame;
    readonly reviewInput?: Omit<ReviewInput, "unit" | "scale">;
  },
): ReviewedKit {
  const kit = phoneKitFile(report);
  const raw = report.reviewInput;
  const { findings: newFindings, ...review } = reviewScreen({
    siblingSets: [],
    controls: [],
    icons: [],
    fills: [],
    text: [],
    ...raw,
    feedback: (raw?.feedback ?? []).map((item) => ({
      ...item,
      inferred: true,
      evidence: item.evidence.startsWith("Inferred from source")
        ? item.evidence
        : "Inferred from source (not observed): " + item.evidence,
    })),
    unit: "pt",
    scale: mobileScale,
  });
  const findings = [
    ...newFindings,
    ...(kit.findings ?? []).map((f, i) => {
      const entry = report.findings[i]!;
      const label = (
        entry as typeof entry & { readonly reviewElement?: ReviewInput["controls"][number] }
      ).reviewElement;
      return {
        ...f,
        kind:
          f.kind === "identical-ancestor-fill"
            ? "redundant-fill"
            : f.kind === "opaque-over-translucent-fill-candidate"
              ? "concealed-effect"
              : f.kind,
        ...(label ? { message: elementName(label) + ": " + f.message } : {}),
      };
    }),
  ];
  return {
    ...kit,
    ...(report.design ? { design: report.design } : {}),
    findings,
    review,
    scorecard: scorecard(findings),
  };
}

export async function measurePhone(args: readonly string[] = process.argv.slice(2)) {
  const { values, positionals } = NodeUtil.parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      "agent-device": { type: "string", default: process.env.KIN_SIM_AGENT_DEVICE },
      "metro-port": { type: "string", default: process.env.KIN_SIM_METRO_PORT ?? "8081" },
      target: { type: "string" },
      do: { type: "string" },
      kind: { type: "string" },
      "tail-ms": { type: "string", default: "1200" },
      "hide-touches": { type: "boolean" },
    },
  });
  const [mode, ...extra] = positionals;
  if (
    extra.length ||
    (mode !== undefined && mode !== "motion") ||
    !values.out ||
    !values["agent-device"]
  ) {
    throw new Error(
      'Usage: measure.ts [motion --do "<agent-device action>" [--kind keyboard-open|keyboard-close|scroll] [--hide-touches]] --out <dir> [--agent-device <bound launcher>] [--metro-port 8081] [--target <Metro target id>]',
    );
  }
  const out = NodePath.resolve(values.out);
  const run = device(values["agent-device"]);
  await NodeFSP.mkdir(out, { recursive: true });
  const port = safePort(values["metro-port"]);
  if (mode === "motion") {
    const readViewport = async () => {
      const result = await inspect(
        port,
        "(() => { const {screen,window,keyboard} = " +
          collectExpression +
          "; return {screen,window,keyboard}; })()",
        values.target,
      );
      return typeof result === "object" && result !== null ? result : {};
    };
    await record(
      out,
      run,
      readViewport,
      values.do,
      values.kind,
      Number(values["tail-ms"]),
      values["hide-touches"],
    );
  } else {
    await measurePhoneFrame(out, run, port, values.target);
  }
}

export async function measurePhoneFrame(
  out: string,
  run: ReturnType<typeof device>,
  port: number,
  target?: string,
  keepShot = false,
  platform: PhonePlatform = phonePlatform(),
) {
  const capabilities = phoneSourceCapabilities(
    await NodeFSP.readFile(new URL(sourceRoot + bubblePath, import.meta.url), "utf8"),
    await NodeFSP.readFile(new URL(sourceRoot + hoverPath, import.meta.url), "utf8"),
  );
  const tree = await inspect(port, phoneReviewExpression(capabilities), target);
  if (!tree || typeof tree !== "object" || !("measurable" in tree) || !tree.measurable)
    throw new Error("Inspector attached but returned no measurable Fabric React hosts");
  const shot = NodePath.join(out, "shot.png");
  const snapshot = NodePath.join(out, "ax.json");
  const treePath = NodePath.join(out, "tree.json");
  await NodeFSP.writeFile(treePath, JSON.stringify(tree, null, 2) + "\n");
  const native = JSON.parse(run(["snapshot", "-i", "--json"])) as {
    readonly data: AxSnapshot;
  };
  if (platform === "android") requireAndroidForeground(native.data);
  const frame = (tree as { safeAreaFrame?: { width: number; height: number } }).safeAreaFrame;
  const ax =
    platform === "android" ? { ...native, data: androidAxInPoints(native.data, frame) } : native;
  await NodeFSP.writeFile(snapshot, JSON.stringify(ax, null, 2) + "\n");
  if (!keepShot) run(["screenshot", shot, ...(platform === "ios" ? ["--pixel-density", "3"] : [])]);
  NodeChildProcess.execFileSync(
    "python3",
    [NodePath.join(import.meta.dirname, "targets.py"), treePath, snapshot, shot, out],
    { stdio: "inherit" },
  );
  const kit = phoneReviewKit(
    JSON.parse(
      await NodeFSP.readFile(NodePath.join(out, "phone-measurement.json"), "utf8"),
    ) as PhoneMeasurement,
  );
  await NodeFSP.writeFile(NodePath.join(out, "kit.json"), JSON.stringify(kit, null, 2) + "\n");
  return kit;
}

if (import.meta.main) await measurePhone();
