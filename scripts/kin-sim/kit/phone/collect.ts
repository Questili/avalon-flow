const measuredFacePoses = [
  "idle",
  "dozing",
  "thinking",
  "reading",
  "writing",
  "tool",
  "waiting",
  "failed",
  "done",
  "noticed",
] as const;
export type MeasuredFacePose = (typeof measuredFacePoses)[number];

export const collectExpression = String.raw`(() => {
  if (typeof __DEV__ === "undefined" || !__DEV__) throw Error("Development app required");
  const hook = globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (!hook?.getFiberRoots) throw Error("React DevTools hook has no fiber roots");
  const metro = globalThis.__r;
  const modules = [...(metro?.getModules?.() ?? [])];
  function moduleNamed(name) {
    const match = modules.find(([, entry]) => entry.isInitialized && entry.verboseName?.endsWith(name));
    return match ? metro(match[0]) : null;
  }
  const rn = moduleNamed("/react-native/index.js");
  const fabric = moduleNamed("/implementations/ReactFabric-dev.js");
  const safe = moduleNamed("/InitialWindow.native.ts")?.initialWindowMetrics;
  const nodes = [];
  const roots = [...hook.renderers.keys()].flatMap((id) => [...hook.getFiberRoots(id)]);
  const handlers = /^on(?:Press(?:In|Out)?|LongPress|Click|Touch(?:Start|End)|StartShouldSetResponder|Responder(?:Grant|Release))$/;
  const textKeys = ["fontSize", "fontWeight", "fontFamily", "color", "lineHeight", "letterSpacing",
    "fontStyle", "textTransform", "textAlign"];
  const styleKeys = [...textKeys, "backgroundColor", "opacity", "borderRadius", "borderColor",
    "borderWidth", "shadowColor", "shadowOpacity", "shadowOffset", "shadowRadius", "boxShadow",
    "elevation", "zIndex", "pointerEvents", "overflow", "display", "position", "padding",
    "paddingHorizontal", "paddingVertical", "paddingLeft", "paddingRight", "paddingTop", "paddingBottom"];
  const flat = (value) => rn?.StyleSheet?.flatten(value) ??
    (Array.isArray(value) ? Object.assign({}, ...value.map(flat)) : value || {});
  function color(value) {
    if (value == null) return undefined;
    const packed = rn?.processColor?.(value);
    if (typeof packed === "number") {
      const argb = (packed >>> 0).toString(16).padStart(8, "0");
      return "#" + argb.slice(2) + argb.slice(0, 2);
    }
    return typeof value === "string" ? value : { unresolvedNativeColor: true };
  }
  function textOf(fiber) {
    const parts = [];
    for (let child = fiber.child; child; child = child.sibling) {
      if (child.tag === 6) parts.push(String(child.memoizedProps ?? ""));
      else parts.push(textOf(child));
    }
    return parts.join("");
  }
  function rectFor(fiber) {
    const state = fiber.stateNode;
    if (!state) return null;
    try {
      const ref = state.canonical?.publicInstance ?? fabric?.getPublicInstanceFromInternalInstanceHandle?.(fiber);
      const r = ref?.getBoundingClientRect?.();
      if (r?.width > 0 && r?.height > 0) return { x: r.x, y: r.y, width: r.width, height: r.height };
    } catch {
      // Virtual text and flattened hosts have no independent native frame.
    }
    return null;
  }
  const facePoses = new Set(${JSON.stringify(measuredFacePoses)});
  function renderedFacePose(fiber) {
    for (let f = fiber.return; f; f = f.return) {
      if (f.type?.name !== "LiveFace") continue;
      const pose = f.memoizedProps?.pose;
      return facePoses.has(pose) ? pose : undefined;
    }
  }
  function walk(fiber, parent, hidden, inText) {
    for (let f = fiber; f; f = f.sibling) {
      let nextParent = parent, nextText = inText;
      let nextHidden = hidden || ((f.tag === 22 || f.tag === 31) && f.memoizedState != null);
      if (typeof f.type === "string" && f.stateNode != null) {
        const p = f.memoizedProps ?? {};
        const raw = flat(p.style);
        const style = Object.fromEntries(styleKeys.filter((key) => raw[key] !== undefined || p[key] !== undefined)
          .map((key) => [key, /Color$|^color$/.test(key) ? color(p[key] ?? raw[key]) : p[key] ?? raw[key]]));
        nextHidden ||= style.display === "none";
        const virtualText = /VirtualText/.test(f.type);
        const text = virtualText || /(?:Text|TextInput|TextView)$/.test(f.type);
        const input = /TextInput|TextField|TextView|T3ComposerEditor/.test(f.type);
        const callbackProps = Object.keys(p).filter((key) => handlers.test(key) && typeof p[key] === "function");
        const action = callbackProps.some((key) => /Press|Click|StartShouldSetResponder|ResponderGrant/.test(key));
        const role = p.role ?? p.accessibilityRole;
        const hitSlop = typeof p.hitSlop === "number"
          ? Object.fromEntries(["left", "right", "top", "bottom"].map((key) => [key, p.hitSlop]))
          : p.hitSlop;
        nextParent = nodes.length;
        nextText = text && !input ? nextParent : inText;
        const component = f._debugOwner?.type;
        const componentName = component?.displayName ?? component?.name;
        nodes.push({
          component: typeof componentName === "string" ? componentName : undefined,
          facePose: /RNSVG(?:Path|SvgView)/.test(f.type) ? renderedFacePose(f) : undefined,
          id: nextParent, parent, host: f.type, rect: rectFor(f), hidden: nextHidden, style,
          nativeTag: f.stateNode.canonical?.nativeTag ?? f.stateNode._nativeTag,
          text: text && !input ? textOf(f) : input ? p.placeholder : undefined,
          activityMode: f.type === "RNSStackScreen" ? p.activityMode : undefined,
          textContainer: virtualText ? inText : undefined,
          numberOfLines: p.numberOfLines, ellipsizeMode: p.ellipsizeMode,
          truncation: text && p.numberOfLines > 0 ? "not-exposed-by-fabric" : undefined,
          allowFontScaling: p.allowFontScaling, maxFontSizeMultiplier: p.maxFontSizeMultiplier,
          onPressLike: callbackProps, hitSlop,
          action: (action && !/ScrollView/.test(f.type)) || input || ["button", "link", "tab", "switch", "checkbox"].includes(role),
          disabled: p.disabled ?? p.accessibilityState?.disabled,
          label: p.accessibilityLabel, testID: p.testID, role, input,
        });
      }
      if (f.child) walk(f.child, nextParent, nextHidden, nextText);
    }
  }
  for (const root of roots) walk(root.current, null, false, null);
  const window = rn?.Dimensions?.get("window");
  const screen = rn?.Dimensions?.get("screen");
  const keyboard = rn?.Keyboard?.metrics?.();
  return { version: 1, roots: roots.length, measurable: nodes.filter((node) => node.rect).length,
    window, screen, theme: rn?.Appearance?.getColorScheme?.(), safeArea: safe?.insets,
    safeAreaFrame: safe?.frame, keyboard, nodes };
})()`;
