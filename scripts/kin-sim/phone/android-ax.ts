import type { AxNode, AxSnapshot } from "./connection.ts";

type Rect = NonNullable<AxNode["rect"]>;
export type AndroidInsets = Readonly<Record<"top" | "bottom" | "left" | "right", number>>;

const dockNames = new Set(["Chats", "Tasks", "Money", "Clients", "Docs"]);
const roles: Readonly<Record<string, readonly string[]>> = {
  Button: ["button"],
  StaticText: ["text"],
  TextField: ["text-field"],
  TextView: ["text-field"],
  Image: ["image"],
  Switch: ["switch"],
  ActivityIndicator: ["progress-indicator", "progress-bar"],
  ProgressIndicator: ["progress-indicator", "progress-bar"],
  Other: ["group"],
};

export function androidPhoneType(node: AxNode, expected: string) {
  return (
    node.type === expected ||
    (node.kind !== undefined && roles[expected]?.includes(node.kind)) ||
    ((expected === "TextField" || expected === "TextView") && node.editable === true)
  );
}

export function androidDock(snapshot: AxSnapshot) {
  const viewport = snapshot.viewport;
  if (!viewport) return undefined;
  const byIndex = new Map(snapshot.nodes.map((node) => [node.index, node]));
  const byDock = new Map<AxNode, Set<string>>();
  for (const node of snapshot.nodes) {
    if (
      !node.label ||
      !dockNames.has(node.label) ||
      !node.rect ||
      node.rect.y < viewport.height / 2
    )
      continue;
    let parent = node.parentIndex === undefined ? undefined : byIndex.get(node.parentIndex);
    while (parent) {
      const rect = parent.rect;
      if (rect && rect.width >= viewport.width - 1 && rect.height < viewport.height / 4) {
        const items = byDock.get(parent) ?? new Set<string>();
        items.add(node.label);
        byDock.set(parent, items);
        break;
      }
      parent = parent.parentIndex === undefined ? undefined : byIndex.get(parent.parentIndex);
    }
  }
  return [...byDock].find(([, items]) => items.has("Chats") && items.has("Tasks"))?.[0].rect;
}

export function androidViewport(snapshot: AxSnapshot, insets?: AndroidInsets) {
  const density = snapshot.androidSnapshot?.pixelDensity;
  const viewport = snapshot.viewport;
  if (!density || !viewport) return undefined;
  const status = snapshot.nodes.flatMap(({ systemBar, rect }) =>
    systemBar === "status" && rect ? [rect.y + rect.height] : [],
  );
  const bottomChrome = snapshot.nodes.flatMap(({ systemBar, rect, kind }) =>
    (systemBar === "navigation" || kind === "keyboard") && rect ? [rect.y] : [],
  );
  return {
    left: (insets?.left ?? 0) * density,
    right: viewport.width - (insets?.right ?? 0) * density,
    top: Math.max((insets?.top ?? 0) * density, ...status),
    bottom: Math.min(viewport.height - (insets?.bottom ?? 0) * density, ...bottomChrome),
  };
}

export function requireAndroidForeground(snapshot: AxSnapshot) {
  const foreground = snapshot.androidSnapshot?.foregroundWindowPackage;
  const permission = snapshot.nodes.some(
    (node) =>
      node.visibleToUser !== false &&
      (node.bundleId === "com.android.permissioncontroller" ||
        node.bundleId === "com.google.android.permissioncontroller"),
  );
  if (permission || (foreground && foreground !== snapshot.appBundleId))
    throw new Error("Android system UI covers the capture target");
}

export function androidAxInPoints<T extends AxSnapshot>(
  snapshot: T,
  frame?: { readonly width: number; readonly height: number },
) {
  const density = snapshot.androidSnapshot?.pixelDensity;
  const viewport = snapshot.viewport;
  if (!density || !viewport) throw new Error("Android screenshot has no matching AX pixel density");
  const toPoints = ({ x, y, width, height }: Rect) => ({
    x: x / density,
    y: y / density,
    width: width / density,
    height: height / density,
  });
  return {
    ...snapshot,
    viewport: frame ?? { width: viewport.width / density, height: viewport.height / density },
    nodes: snapshot.nodes.map((node) =>
      node.rect ? { ...node, rect: toPoints(node.rect) } : node,
    ),
  };
}
