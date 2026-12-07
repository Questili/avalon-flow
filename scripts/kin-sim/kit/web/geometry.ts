import type { Screen } from "./dom.ts";
import type { HitSample } from "./hit.ts";
import { area, bottom, right, round } from "./space.ts";
import type { ElementRef, Finding, Rect } from "../../types.ts";

export type ScreenNode = Screen["nodes"][number];
export const ref = (n: ScreenNode, rect = n.visibleRect ?? n.rect): ElementRef => ({
  selector: n.selector,
  text: n.text,
  rect,
});

const edges = (r: Rect) => [r.x, r.y, right(r), bottom(r)] as const;
const distance = (a: Rect, b: Rect) =>
  Math.hypot(
    Math.max(0, a.x - right(b), b.x - right(a)),
    Math.max(0, a.y - bottom(b), b.y - bottom(a)),
  );
const fullRect = (entries: ReadonlyArray<Rect>): Rect => {
  const x = Math.min(...entries.map((r) => r.x));
  const y = Math.min(...entries.map((r) => r.y));
  return {
    x,
    y,
    width: Math.max(...entries.map(right)) - x,
    height: Math.max(...entries.map(bottom)) - y,
  };
};
const cluster = (items: ReadonlyArray<{ value: number; elements: ReadonlyArray<ElementRef> }>) => {
  const buckets = new Map<number, Array<ReadonlyArray<ElementRef>>>();
  for (const item of items) {
    const key = Math.round(item.value * 2) / 2;
    const list = buckets.get(key) ?? [];
    list.push(item.elements);
    buckets.set(key, list);
  }
  return [...buckets]
    .map(([px, pairs]) => ({ px, occurrences: pairs.length, pairs }))
    .sort((a, b) => a.px - b.px);
};
const closelyMissed = (buckets: ReturnType<typeof cluster>, min: number, max: number) =>
  buckets
    .filter((b) => b.occurrences <= 2)
    .flatMap((b) => {
      const near = buckets
        .filter(
          (c) => c.occurrences >= 3 && Math.abs(c.px - b.px) >= min && Math.abs(c.px - b.px) <= max,
        )
        .sort(
          (a, c) => Math.abs(a.px - b.px) - Math.abs(c.px - b.px) || c.occurrences - a.occurrences,
        )[0];
      return near === undefined ? [] : [{ ...b, common: near.px }];
    });
const summarize = (buckets: ReturnType<typeof cluster>) =>
  buckets.map(({ px, occurrences }) => ({ px, occurrences }));

const siblingMap = (screen: Screen) => {
  const byParent = new Map<number, Array<ScreenNode>>();
  for (const n of screen.nodes) {
    if (n.visibleRect === null || n.parent === -1) continue;
    const list = byParent.get(n.parent) ?? [];
    list.push(n);
    byParent.set(n.parent, list);
  }
  return byParent;
};

export function spacingAndButtons(screen: Screen, findings: Array<Finding>) {
  const siblings = siblingMap(screen);
  const gapObservations = (axis: "horizontal" | "vertical") => {
    const across = axis === "horizontal" ? 1 : 0;
    const along = across === 0 ? 1 : 0;
    const all: Array<{ value: number; elements: ReadonlyArray<ElementRef> }> = [];
    for (const children of siblings.values()) {
      const views = children
        .filter((n) => n.position !== "absolute" && n.position !== "fixed")
        .map((n) => ({ n, edges: edges(n.rect) }))
        .sort((a, b) => a.edges[along] - b.edges[along]);
      for (const [i, a] of views.entries()) {
        let next: (typeof views)[number] | undefined;
        for (let j = i + 1; j < views.length; j++) {
          const b = views[j]!;
          const overlap =
            Math.min(a.edges[across + 2]!, b.edges[across + 2]!) -
            Math.max(a.edges[across], b.edges[across]);
          if (overlap < 1) continue;
          next = b;
          break;
        }
        if (next === undefined) continue;
        const gap = next.edges[along] - a.edges[along + 2]!;
        if (gap < -0.25) continue;
        all.push({ value: Math.max(0, gap), elements: [ref(a.n), ref(next.n)] });
      }
    }
    return cluster(all);
  };
  const horizontal = gapObservations("horizontal");
  const vertical = gapObservations("vertical");
  for (const [axis, buckets] of [
    ["Horizontal", horizontal],
    ["Vertical", vertical],
  ] as const)
    for (const b of closelyMissed(buckets, 0.5, 2))
      findings.push({
        code: "off-rhythm-gap",
        elements: b.pairs.flat(),
        detail: axis + " gap: " + b.px + " px near common " + b.common + " px",
      });

  const blocks = new Map<number, Array<ElementRef>>();
  for (const run of screen.runs) {
    let anchor = screen.nodes[run.element]!;
    if (anchor.avatar) continue;
    while (anchor.display === "inline" || anchor.display === "contents") {
      const parent = screen.nodes[anchor.parent];
      if (parent === undefined) break;
      anchor = parent;
    }
    const list = blocks.get(anchor.i) ?? [];
    list.push(run.ref);
    blocks.set(anchor.i, list);
  }
  const textBlocks = [...blocks].map(([id, els]) => ({
    ...ref(screen.nodes[id]!, fullRect(els.map((el) => el.rect))),
    text: els
      .map((el) => el.text)
      .join(" ")
      .slice(0, 100),
  }));
  const left = cluster(textBlocks.map((el) => ({ value: el.rect.x, elements: [el] })));
  const rightEdges = cluster(textBlocks.map((el) => ({ value: right(el.rect), elements: [el] })));
  for (const b of closelyMissed(left, 1, 3))
    findings.push({
      code: "misaligned-left-edge",
      elements: b.pairs.flat(),
      detail: b.px + " px vs common left edge " + b.common + " px",
    });

  const buttonGroups = [];
  const soleChildButton = (n: ScreenNode): ScreenNode | null => {
    if (n.button) return n;
    const kids = siblings.get(n.i);
    return kids?.length === 1 ? soleChildButton(kids[0]!) : null;
  };
  for (const children of siblings.values()) {
    const groups: Array<Array<ScreenNode>> = [];
    let group: Array<ScreenNode> = [];
    for (const node of children) {
      const button = soleChildButton(node);
      if (button === null || (group.length > 0 && distance(group.at(-1)!.rect, button.rect) > 32)) {
        if (group.length > 1) groups.push(group);
        group = [];
      }
      if (button !== null) group.push(button);
    }
    if (group.length > 1) groups.push(group);
    for (const group of groups) {
      const region = fullRect(group.map((n) => n.rect));
      const extentX = region.width - Math.max(...group.map((n) => n.rect.width));
      const extentY = region.height - Math.max(...group.map((n) => n.rect.height));
      const axis = extentX >= extentY ? "horizontal" : "vertical";
      const along = axis === "horizontal" ? "x" : "y";
      const cross = axis === "horizontal" ? "y" : "x";
      const size = axis === "horizontal" ? "width" : "height";
      const crossSize = axis === "horizontal" ? "height" : "width";
      const visual = group.toSorted((a, b) => a.rect[along] - b.rect[along]);
      const elements = visual.map((n) => ref(n, n.rect));
      const spread = (ns: ReadonlyArray<number>) => round(Math.max(...ns) - Math.min(...ns));
      const alignments = [0, 0.5, 1].map((offset) =>
        spread(visual.map((n) => n.rect[cross] + n.rect[crossSize] * offset)),
      );
      const aligned = ["start", "center", "end"].filter((_, i) => alignments[i]! <= 1);
      const spacing = visual
        .slice(1)
        .map((n, i) => round(n.rect[along] - visual[i]!.rect[along] - visual[i]!.rect[size]));
      const primaries = visual.filter((n) => n.primary).map((n) => ref(n));
      const heightSpread = spread(visual.map((n) => n.rect.height));
      if (heightSpread > 1)
        findings.push({
          code: "button-heights",
          elements,
          detail: heightSpread + " px spread in button heights",
        });
      if (aligned.length === 0)
        findings.push({
          code: "button-alignment",
          elements,
          detail: "No shared start, centre or end alignment",
        });
      if (primaries.length > 1)
        findings.push({
          code: "multiple-primary-buttons",
          elements: primaries,
          detail: primaries.length + " primary buttons in one group",
        });
      buttonGroups.push({
        axis,
        visualOrder: visual.map((n, i) => ({ element: elements[i]!, primary: n.primary })),
        domOrder: group.map((n) => n.selector),
        spacing,
        aligned,
        heightSpread,
      });
    }
  }

  return {
    spacing: {
      horizontal: summarize(horizontal),
      vertical: summarize(vertical),
      leftEdges: summarize(left),
      rightEdges: summarize(rightEdges),
    },
    buttonGroups,
  };
}

export function targetMeasures(
  screen: Screen,
  elements: ReadonlyArray<ElementRef>,
  samples: ReadonlyArray<HitSample>,
  findings: Array<Finding>,
) {
  const min = screen.viewport.width <= 390 ? 44 : 24;
  const targets = samples.map((hit, i) => {
    const el = elements[i]!;
    const h = hit.hitRect;
    const small = h === null || h.width < min || h.height < min;
    const smaller =
      h === null ||
      h.width < el.rect.width - hit.step ||
      h.height < el.rect.height - hit.step ||
      (hit.interiorHitShare !== null && hit.interiorHitShare < 0.85);
    if (small)
      findings.push({
        code: "small-target",
        elements: [el],
        detail:
          (h === null ? "0×0" : h.width + "×" + h.height) +
          " px measured; minimum " +
          min +
          "×" +
          min,
      });
    if (smaller)
      findings.push({
        code: "smaller-hit-area",
        elements: [el],
        detail: "The sampled hit area does not cover the visible body of the target",
      });
    return { element: el, visibleArea: area(el.rect), ...hit, small, smaller };
  });
  const owners = new Map(screen.nodes.map((n) => [n.selector, n]));
  for (const [i, a] of targets.entries()) {
    for (const b of targets.slice(i + 1)) {
      if (!a.small && !b.small) continue;
      const ar = a.hitRect ?? a.element.rect;
      const br = b.hitRect ?? b.element.rect;
      const gap = round(distance(ar, br));
      if (gap >= 8) continue;
      const na = owners.get(a.element.selector)!;
      const nb = owners.get(b.element.selector)!;
      if (na.tag === "label" || nb.tag === "label") continue;
      if (
        a.element.selector.startsWith(b.element.selector + " > ") ||
        b.element.selector.startsWith(a.element.selector + " > ")
      )
        continue;
      // IDs can reset selectors: ancestry still comes from the source tree.
      const contains = (child: ScreenNode, ancestor: ScreenNode) => {
        for (let n = child; n.parent !== -1; n = screen.nodes[n.parent]!)
          if (n.parent === ancestor.i) return true;
        return false;
      };
      if (contains(na, nb) || contains(nb, na)) continue;
      findings.push({
        code: "close-targets",
        elements: [a.element, b.element],
        detail: gap + " px apart, with at least one small hit area; minimum 8 px",
      });
    }
  }
  return { minimum: min, targets };
}
