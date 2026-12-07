import type { Screen } from "./dom.ts";
import { ref, type ScreenNode } from "./geometry.ts";
import { area, bottom, emptySpace, right, round } from "./space.ts";
import { solidBackground } from "./type.ts";
import type { ElementRef, Finding, Rect } from "../../types.ts";

type Paint = ReadonlyMap<number, { readonly paint: number; readonly context: boolean }>;
const effect = (value: string) => value !== "none" && value !== "";
const contains = (outer: Rect, inner: Rect) =>
  outer.x <= inner.x + 0.5 &&
  outer.y <= inner.y + 0.5 &&
  right(outer) >= right(inner) - 0.5 &&
  bottom(outer) >= bottom(inner) - 0.5;

function layersOf(screen: Screen, paint: Paint | null) {
  type Rank = ReadonlyArray<readonly [phase: number, z: number, dom: number]>;
  const ranks = new Map<number, Rank>();
  const rank = (n: ScreenNode): Rank => {
    const known = ranks.get(n.i);
    if (known !== undefined) return known;
    if (n.parent === -1) return [];
    const stack = n.stackReasons.length > 0 || paint?.get(n.i)?.context === true;
    const z = stack ? (n.zIndex ?? 0) : 0;
    let host = screen.nodes[n.parent]!;
    let positioned = n.position !== "static";
    while (
      host.parent !== -1 &&
      host.stackReasons.length === 0 &&
      paint?.get(host.i)?.context !== true
    ) {
      positioned ||= host.position !== "static";
      host = screen.nodes[host.parent]!;
    }
    const phase = n.topLayer
      ? 8
      : z < 0
        ? 1
        : z > 0
          ? 7
          : stack || positioned
            ? 6
            : n.float !== "none"
              ? 4
              : n.display.startsWith("inline")
                ? 5
                : 3;
    const next: Rank = [...(n.topLayer ? [] : rank(host)), [phase, z, n.i]];
    ranks.set(n.i, next);
    return next;
  };
  const compareCss = (a: ScreenNode, b: ScreenNode) => {
    const x = rank(a);
    const y = rank(b);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const [p, z, d] = x[i]!;
      const [q, w, e] = y[i]!;
      if (p !== q || z !== w || d !== e) return p - q || z - w || d - e;
    }
    return x.length - y.length;
  };
  const ordered = screen.nodes
    .filter(
      (n) =>
        n.clippedRect !== null &&
        (n.stackReasons.length > 0 ||
          paint?.get(n.i)?.context === true ||
          n.zIndex !== null ||
          effect(n.shadow) ||
          effect(n.backdrop) ||
          n.opacity < 1),
    )
    .sort((a, b) => {
      const ap = paint?.get(a.i)?.paint;
      const bp = paint?.get(b.i)?.paint;
      return ap !== undefined && bp !== undefined ? ap - bp || compareCss(a, b) : compareCss(a, b);
    });
  return ordered.map((n, i) => ({
    order: i + 1,
    element: ref(n, n.clippedRect!),
    occluded: n.visibleRect === null,
    compositorOrder: paint?.get(n.i)?.paint ?? null,
    stackingContext: n.stackReasons.length > 0 || paint?.get(n.i)?.context === true,
    reasons: n.stackReasons,
    zIndex: n.zIndex,
    opacity: n.opacity,
    fill: n.fill,
    backgroundImage: n.image,
    shadow: n.shadow,
    backdropFilter: n.backdrop,
  }));
}

function barsOf(screen: Screen, findings: Array<Finding>) {
  const scrollSiblings = new Map<number, Map<number, ScreenNode>>();
  const inputShells = new Set<number>();
  for (const node of screen.nodes) {
    if (!node.visibleRect) continue;
    if (node.textInput) {
      // A bottom control region can be a composer without a footer landmark.
      for (
        let current: ScreenNode | undefined = node;
        current;
        current = screen.nodes[current.parent]
      )
        inputShells.add(current.i);
    }
    if (!/^(auto|scroll|overlay)$/.test(node.overflowY)) continue;
    for (
      let pane = node, parent = screen.nodes[pane.parent];
      parent?.display.endsWith("flex") && /^column/.test(parent.flexDirection);
      pane = parent, parent = screen.nodes[pane.parent]
    ) {
      if (!pane.visibleRect) break;
      const group = scrollSiblings.get(parent.i) ?? new Map<number, ScreenNode>();
      group.set(pane.i, pane);
      scrollSiblings.set(parent.i, group);
    }
  }
  const edgeOf = (n: ScreenNode) => {
    const r = n.visibleRect;
    if (
      r === null ||
      r.height < 12 ||
      r.width < 3 * r.height ||
      r.width < screen.viewport.width * 0.32
    )
      return undefined;
    if (n.position === "sticky" || n.position === "fixed") {
      if (n.top === "auto" && n.bottom === "auto") return undefined;
      const top =
        n.top !== "auto" && (n.bottom === "auto" || r.y < screen.viewport.height - bottom(r));
      const inset = Number.parseFloat(top ? n.top : n.bottom);
      const distance = top ? r.y : screen.viewport.height - bottom(r);
      if (distance < Math.min(0.35 * screen.viewport.height, inset + 140))
        return top ? "top" : "bottom";
      return undefined;
    }
    const parent = screen.nodes[n.parent];
    if (
      !parent?.display.endsWith("flex") ||
      !/^column/.test(parent.flexDirection) ||
      (!["header", "footer", "toolbar", "navigation"].includes(n.role) && !inputShells.has(n.i))
    )
      return undefined;
    for (const pane of scrollSiblings.get(n.parent)?.values() ?? []) {
      if (pane.i === n.i) continue;
      const s = pane.visibleRect!;
      const sharedWidth = Math.min(right(r), right(s)) - Math.max(r.x, s.x);
      if (sharedWidth < Math.min(r.width, s.width) * 0.8) continue;
      if (
        ["header", "toolbar", "navigation"].includes(n.role) &&
        r.y < screen.viewport.height * 0.35 &&
        Math.abs(s.y - bottom(r)) <= 8
      )
        return "top";
      if (bottom(r) > screen.viewport.height * 0.65 && Math.abs(r.y - bottom(s)) <= 8)
        return "bottom";
    }
    return undefined;
  };
  const bars = screen.nodes
    .flatMap((n) => {
      const edge = edgeOf(n);
      if (!edge) return [];
      const element = ref(n);
      return [{ element, edge, height: round(element.rect.height) }];
    })
    .sort((a, b) => a.element.rect.y - b.element.rect.y);
  let end = 0;
  let occupied = 0;
  for (const {
    element: { rect },
  } of bars) {
    occupied += Math.max(0, bottom(rect) - Math.max(end, rect.y));
    end = Math.max(end, bottom(rect));
  }
  for (const edge of ["top", "bottom"] as const) {
    let lastEnd = 0;
    let pile = [];
    for (const { element } of bars.filter((b) => b.edge === edge)) {
      if (element.rect.y < lastEnd - 1) continue;
      if (element.rect.y > lastEnd + 8) {
        if (pile.length > 2)
          findings.push({
            code: "stacked-bars",
            elements: pile,
            detail: pile.length + " stacked " + edge + " bars",
          });
        pile = [];
      }
      pile.push(element);
      lastEnd = bottom(element.rect);
    }
    if (pile.length > 2)
      findings.push({
        code: "stacked-bars",
        elements: pile,
        detail: pile.length + " stacked " + edge + " bars",
      });
  }
  const proportion = occupied / screen.viewport.height;
  if (screen.viewport.width <= 390 && proportion > 0.25)
    findings.push({
      code: "bar-height",
      elements: bars.map((b) => b.element),
      detail: round(proportion * 100) + "% of viewport height; maximum 25%",
    });
  return {
    bars,
    topCount: bars.filter((b) => b.edge === "top").length,
    bottomCount: bars.filter((b) => b.edge === "bottom").length,
    totalHeight: round(bars.reduce((sum, b) => sum + b.height, 0)),
    occupiedHeight: round(occupied),
    viewportHeightShare: round(proportion * 100) / 100,
  };
}

export function surfaceMeasures(screen: Screen, paint: Paint | null, findings: Array<Finding>) {
  const layers = layersOf(screen, paint);
  const redundant = [];
  const concealed = [];
  const outside = [];
  for (const n of screen.nodes) {
    const visible = n.visibleRect;
    if (visible === null || n.i === 0 || n.tag === "body") continue;
    if (!contains(screen.viewport, n.rect)) {
      const element = ref(n, n.rect);
      outside.push(element);
      findings.push({
        code: "partly-outside-viewport",
        elements: [element],
        detail: "Layout box extends past the viewport",
      });
    }
    if (n.bg[3] === 0 || n.image !== "none") continue;
    let parent = screen.nodes[n.parent];
    while (parent !== undefined && parent.bg[3] === 0 && !parent.complex)
      parent = screen.nodes[parent.parent];
    if (n.bg[3] === 1 && parent !== undefined && !parent.complex) {
      const effective = solidBackground(screen, n.parent);
      if (effective.slice(0, 3).every((v, i) => Math.abs(v - n.bg[i]!) <= 0.5)) {
        const result = { element: ref(n), ancestor: ref(parent), fill: n.fill };
        redundant.push(result);
        findings.push({
          code: "redundant-fill",
          elements: [result.element, result.ancestor],
          detail: n.fill + " matches the effective ancestor fill",
        });
      }
    }
    if (n.bg[3] !== 1 || n.opacity !== 1) continue;
    for (let a = screen.nodes[n.parent]; a !== undefined; a = screen.nodes[a.parent]) {
      if (
        a.visibleRect !== null &&
        contains(visible, a.visibleRect) &&
        (effect(a.backdrop) || (a.bg[3] > 0 && a.bg[3] < 1))
      ) {
        const result = { element: ref(n), ancestor: ref(a), fill: n.fill };
        concealed.push(result);
        findings.push({
          code: "concealed-effect",
          elements: [result.element, result.ancestor],
          detail: "Opaque fill covers this ancestor's translucent or blurred surface",
        });
        break;
      }
      if (a.opacity < 1) break;
    }
  }
  type Overflow = {
    element: ElementRef;
    container: ElementRef;
    scrollWidth: number;
    clientWidth: number;
    scrollHeight: number;
    clientHeight: number;
  };
  const clipped: Array<Overflow> = [];
  const ellipsised: Array<Overflow> = [];
  for (const run of screen.runs) {
    if (run.clip === null) continue;
    const container = screen.nodes[run.clip.at]!;
    const result = {
      element: run.ref,
      container: ref(container),
      scrollWidth: container.scrollWidth,
      clientWidth: container.clientWidth,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
    };
    (run.clip.kind === "clipped" ? clipped : ellipsised).push(result);
    findings.push({
      code: run.clip.kind === "clipped" ? "clipped-text" : "ellipsised-text",
      elements: [result.element, result.container],
      detail:
        container.scrollWidth +
        "×" +
        container.scrollHeight +
        " px content in " +
        container.clientWidth +
        "×" +
        container.clientHeight +
        " px",
    });
  }
  const pageOverflow = Math.max(0, screen.pageScrollWidth - screen.clientWidth);
  if (pageOverflow > 0)
    findings.push({
      code: "page-horizontal-overflow",
      elements: outside.length > 0 ? outside : [ref(screen.nodes[0]!)],
      detail: pageOverflow + " px horizontal page overflow",
    });
  const content = screen.runs.flatMap((r) => r.lines);
  for (const n of screen.nodes) {
    if (
      n.visibleRect !== null &&
      (n.replaced || n.control || n.contentBackground) &&
      area(n.visibleRect) > 0
    )
      content.push(n.visibleRect);
  }
  return {
    layers,
    layerOrder: paint === null ? ("css-estimate" as const) : ("chromium-paint-order" as const),
    fills: { redundant, concealed },
    bars: barsOf(screen, findings),
    emptySpace: emptySpace(screen.viewport, content),
    overflow: { clipped, ellipsised, pageOverflow, outside },
  };
}
