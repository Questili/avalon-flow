import {
  androidAxInPoints,
  androidPhoneType,
  androidViewport,
  requireAndroidForeground,
} from "../phone/android-ax.ts";
import type { AxNode, AxSnapshot } from "../phone/connection.ts";
import type { PhonePlatform } from "../phone/platform.ts";
import type { Rect, Target } from "./journal.ts";
import type { Point } from "./protocol.ts";

type Size = Pick<Rect, "width" | "height">;

export function phoneGeometry(platform: PhonePlatform, tree: AxSnapshot, screen: Size) {
  const density = platform === "android" ? tree.androidSnapshot?.pixelDensity : 1;
  if (!density || !Number.isFinite(density) || density < 1)
    throw new Error("Device coordinates have no known pixel density");
  const viewport = tree.viewport ?? tree.nodes.find(({ type }) => type === "Application")?.rect;
  if (viewport && (viewport.width !== screen.width || viewport.height !== screen.height))
    throw new Error("Phone screenshot and accessibility viewport disagree");
  const view = {
    width: Math.round(screen.width / density),
    height: Math.round(screen.height / density),
  };
  const pointArgs = ({ x, y }: Point) => {
    if (x < 0 || y < 0 || x >= view.width || y >= view.height)
      throw new Error("Pointer coordinates are outside the picture");
    return [
      String(Math.min(screen.width - 1, Math.round(x * density))),
      String(Math.min(screen.height - 1, Math.round(y * density))),
    ];
  };
  const scrollBounds = (snapshot: AxSnapshot | undefined) => {
    const bounds =
      platform === "android" &&
      snapshot &&
      // The bottom inset keeps a long scroll out of the gesture bar's home swipe,
      // which edge-to-edge apps do not report as a navigation node.
      androidViewport(snapshot, { top: 24, left: 24, right: 24, bottom: 48 });
    return bounds
      ? {
          top: Math.ceil(bounds.top / density),
          bottom: Math.floor(bounds.bottom / density) - 1,
          left: Math.ceil(bounds.left / density),
          right: Math.floor(bounds.right / density) - 1,
        }
      : { top: 44, bottom: view.height - 34, left: 16, right: view.width - 17 };
  };
  return { view, density, pointArgs, scrollBounds };
}

export type PhoneGeometry = ReturnType<typeof phoneGeometry>;

const role = (node: AxNode, android: boolean) => {
  const has = (type: string) => (android ? androidPhoneType(node, type) : node.type === type);
  if (has("Button") || node.type === "Key") return "button";
  if (has("TextField") || has("TextView") || node.type === "SecureTextField") return "textbox";
  if (has("Switch")) return "switch";
  if (has("StaticText")) return "text";
  return (node.kind ?? node.type).toLowerCase();
};

const hit = (box: Rect, { x, y }: Point) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

export function phoneTarget(
  snapshot: AxSnapshot,
  platform: PhonePlatform,
  view: Size,
  point: Point,
): Target | null {
  const android = platform === "android";
  if (android) {
    if (!snapshot.appBundleId || !snapshot.androidSnapshot?.pixelDensity || !snapshot.viewport)
      return null;
    try {
      requireAndroidForeground(snapshot);
    } catch {
      return null;
    }
  }
  const bounds = android ? androidViewport(snapshot) : undefined;
  const density = android ? snapshot.androidSnapshot!.pixelDensity : 1;
  const tree = android ? androidAxInPoints(snapshot, view) : snapshot;
  const keyboard = tree.nodes.find(
    (node) => node.type === "Keyboard" || node.kind === "keyboard",
  )?.rect;
  if (keyboard && hit(keyboard, point)) return null;
  const candidates = tree.nodes.flatMap((node) => {
    const { rect } = node;
    if (
      !rect ||
      node.type === "Application" ||
      node.hittable === false ||
      node.systemBar ||
      (android && (node.visibleToUser === false || node.bundleId !== tree.appBundleId))
    )
      return [];
    const x = Math.max(0, rect.x);
    const y = Math.max(0, rect.y, (bounds?.top ?? 0) / density);
    const width = Math.min(view.width, rect.x + rect.width) - x;
    const height =
      Math.min(
        view.height,
        keyboard?.y ?? Infinity,
        (bounds?.bottom ?? Infinity) / density,
        rect.y + rect.height,
      ) - y;
    const clipped = { x, y, width, height };
    if (!hit(clipped, point)) return [];
    const kind = role(node, android);
    return [
      {
        node,
        box: rect,
        clipped,
        kind,
        priority: /^(button|textbox|link|switch|checkbox|radio|slider|menuitem|tab)$/.test(kind)
          ? 0
          : 1,
        area: width * height,
      },
    ];
  });
  const match = candidates.toSorted((a, b) => a.priority - b.priority || a.area - b.area)[0];
  if (!match) return null;
  const { node, box, clipped, kind, area } = match;
  const child =
    android && node.index !== undefined && !node.label && !node.text
      ? tree.nodes.find(
          (child) =>
            child.parentIndex === node.index &&
            child.bundleId === node.bundleId &&
            child.visibleToUser !== false &&
            (child.label || child.text),
        )
      : undefined;
  return {
    role: kind,
    name: node.label || node.text || child?.label || child?.text || null,
    tag: node.type,
    testId: node.identifier ?? null,
    ...(node.enabled === undefined ? {} : { enabled: node.enabled }),
    state: JSON.stringify({ enabled: node.enabled, selected: node.selected, value: node.value }),
    box,
    visibleSize: { width: clipped.width, height: clipped.height },
    hitRect: clipped,
    hitArea: area,
    sampleStep: 0,
    below44: clipped.width < 44 || clipped.height < 44,
  };
}
