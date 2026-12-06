/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import type { ElementRef, Rect, Rgba, Typeface } from "./types.local.ts";

export function readScreen() {
  const { clientWidth, clientHeight } = document.documentElement;
  const viewport = { x: 0, y: 0, width: innerWidth, height: innerHeight };
  const elements = [...document.querySelectorAll("*")];
  const indexes = new Map(elements.map((el, i) => [el, i]));
  const selectors = new Map<Element, string>();
  const style = elements.map((el) => getComputedStyle(el));
  const colors = new Map<string, Rgba>();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const color = (value: string): Rgba => {
    const seen = colors.get(value);
    if (seen !== undefined) return seen;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "transparent";
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const p = ctx.getImageData(0, 0, 1, 1).data;
    const result: Rgba = [p[0]!, p[1]!, p[2]!, p[3]! / 255];
    colors.set(value, result);
    return result;
  };
  const selector = (el: Element): string => {
    const seen = selectors.get(el);
    if (seen !== undefined) return seen;
    const tag = CSS.escape(el.localName);
    const id = el.id === "" ? null : "#" + CSS.escape(el.id);
    let result = tag;
    if (id !== null && document.querySelectorAll(id).length === 1) result = id;
    else if (el.parentElement !== null) {
      const siblings = [...el.parentElement.children].filter((e) => e.localName === el.localName);
      const segment =
        siblings.length === 1 ? tag : tag + ":nth-of-type(" + (siblings.indexOf(el) + 1) + ")";
      result = selector(el.parentElement) + " > " + segment;
    }
    selectors.set(el, result);
    return result;
  };
  const asRect = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });
  const bounds = (rects: ReadonlyArray<Rect>): Rect => {
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    return {
      x,
      y,
      width: Math.max(...rects.map((r) => r.x + r.width)) - x,
      height: Math.max(...rects.map((r) => r.y + r.height)) - y,
    };
  };
  const intersection = (a: Rect, b: Rect, clipX = true, clipY = true): Rect => {
    const x = clipX ? Math.max(a.x, b.x) : a.x;
    const y = clipY ? Math.max(a.y, b.y) : a.y;
    const right = clipX ? Math.min(a.x + a.width, b.x + b.width) : a.x + a.width;
    const bottom = clipY ? Math.min(a.y + a.height, b.y + b.height) : a.y + a.height;
    return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
  };
  const visible = (r: Rect) => r.width > 1 && r.height > 1;
  const labels = (el: Element) =>
    (
      el.getAttribute("aria-label") ||
      el.textContent ||
      el.getAttribute("alt") ||
      el.getAttribute("title") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 100);
  const clips = (css: string) => /^(hidden|clip|auto|scroll|overlay)$/.test(css);
  const facts = elements.map((el, i) => {
    const css = style[i]!;
    const parent = el.parentElement === null ? -1 : indexes.get(el.parentElement)!;
    const position = css.position;
    const topLayer = el.matches(":modal, :popover-open, :fullscreen");
    const zIndex = css.zIndex === "auto" ? null : Number(css.zIndex);
    const opacity = Number(css.opacity);
    const parentDisplay = style[parent]?.display ?? "";
    const stackReasons = [
      ...(i === 0 ? ["root"] : []),
      ...(topLayer ? ["top layer"] : []),
      ...(position === "fixed" || position === "sticky" ? [position] : []),
      ...(zIndex !== null && (position !== "static" || /flex|grid/.test(parentDisplay))
        ? ["z-index"]
        : []),
      ...(opacity < 1 ? ["opacity"] : []),
      ...(css.mixBlendMode !== "normal" ? ["blend"] : []),
      ...(css.isolation === "isolate" ? ["isolation"] : []),
      ...(css.containerType !== "normal" ? ["container"] : []),
      ...(["paint", "layout", "strict", "content"].some((part) =>
        css.contain.split(" ").includes(part),
      )
        ? ["contain"]
        : []),
      ...[
        "transform",
        "scale",
        "rotate",
        "translate",
        "filter",
        "backdrop-filter",
        "perspective",
        "clip-path",
        "mask-image",
        "mask-border-source",
      ].filter((prop) => !["none", ""].includes(css.getPropertyValue(prop))),
      ...(css.willChange
        .split(/,\s*/)
        .some((prop) =>
          /^(opacity|transform|scale|rotate|translate|filter|backdrop-filter|perspective|clip-path|mask|mask-image|mix-blend-mode)$/.test(
            prop,
          ),
        )
        ? ["will-change"]
        : []),
    ];
    const rect = asRect(el.getBoundingClientRect());
    const clipRect = {
      x: rect.x + el.clientLeft,
      y: rect.y + el.clientTop,
      width: el.clientWidth,
      height: el.clientHeight,
    };
    const control =
      ((el instanceof HTMLElement && el.onclick !== null) ||
        el.matches(
          'button, a[href], area[href], input:not([type="hidden"]), select, textarea, summary, label, [contenteditable]:not([contenteditable="false"]), [tabindex], [onclick], [role~="button"], [role~="link"], [role~="checkbox"], [role~="radio"], [role~="tab"], [role~="switch"], [role^="menuitem"], [role~="combobox"], [role~="option"], [role~="slider"], [role~="textbox"]',
        )) &&
      !el.matches(":disabled, [aria-disabled=true]") &&
      el.closest("[inert]") === null;
    const button = el.matches(
      'button, [role~="button"], [data-slot="button"], input:is([type="button"],[type="submit"],[type="reset"])',
    );
    const primaryHint = el.getAttribute("data-variant") ?? el.getAttribute("data-kind") ?? "";
    const bg = color(css.backgroundColor);
    return {
      i,
      tag: el.localName,
      parent,
      rect,
      clipRect,
      position,
      zIndex,
      opacity,
      stackReasons,
      topLayer,
      hidden: css.display === "none" || css.contentVisibility === "hidden" || opacity === 0,
      invisible:
        css.visibility !== "visible" ||
        css.clipPath === "inset(50%)" ||
        (css.clip !== "auto" && rect.width <= 1 && rect.height <= 1),
      shadow: css.boxShadow,
      backdrop: css.getPropertyValue("backdrop-filter"),
      image: css.backgroundImage,
      complex:
        css.backgroundImage !== "none" ||
        css.mixBlendMode !== "normal" ||
        css.filter !== "none" ||
        !["none", ""].includes(css.getPropertyValue("backdrop-filter")),
      bg,
      fill: css.backgroundColor,
      control,
      button,
      primary:
        /^(primary|default|solid)$/.test(primaryHint) ||
        el.matches("[data-primary=true], .bg-primary"),
      replaced: el.matches("img, svg, video, canvas, object, embed, iframe, picture"),
      display: css.display,
      float: css.cssFloat,
      overflowX: css.overflowX,
      overflowY: css.overflowY,
      ellipsis: css.textOverflow.includes("ellipsis"),
      lineClamp: css.getPropertyValue("-webkit-line-clamp"),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      top: css.top,
      bottom: css.bottom,
      text: labels(el),
      selector: selector(el),
    };
  });
  const ancestors = (i: number) => {
    const chain: Array<(typeof facts)[number]> = [];
    for (let item = facts[i]; item !== undefined; item = facts[item.parent]) chain.push(item);
    return chain;
  };
  const clipped = (r: Rect, chain: ReturnType<typeof ancestors>, clipViewport: boolean): Rect => {
    let result = clipViewport ? intersection(r, viewport) : r;
    for (const item of chain) {
      if (item.i === 0 || elements[item.i] === document.body) continue;
      if (clips(item.overflowX) || clips(item.overflowY))
        result = intersection(result, item.clipRect, clips(item.overflowX), clips(item.overflowY));
    }
    return result;
  };
  const occluded = (r: Rect, el: Element) =>
    [0.18, 0.5, 0.82].every((fx) =>
      document
        .elementsFromPoint(r.x + r.width * fx, r.y + r.height / 2)
        .some((hit, index, hits) => {
          if (hit.contains(el) || el.contains(hit)) return false;
          if (hits.slice(0, index).some((above) => above.contains(el) || el.contains(above)))
            return false;
          const i = indexes.get(hit);
          if (i === undefined) return false;
          const h = facts[i]!;
          return h.bg[3] === 1 && ancestors(i).every((a) => a.opacity === 1) && h.image === "none";
        }),
    );
  const nodes = facts.map((f) => {
    const chain = ancestors(f.i);
    const layout = !chain.some((p) => p.hidden) && !f.invisible && visible(f.rect);
    const positionedOutsideClip = f.position === "fixed" || f.topLayer;
    const rect = clipped(f.rect, positionedOutsideClip ? [] : chain.slice(1), true);
    return {
      ...f,
      clippedRect: layout && visible(rect) ? rect : null,
      visibleRect: layout && visible(rect) && !occluded(rect, elements[f.i]!) ? rect : null,
      layout,
    };
  });
  const runs: Array<{
    readonly element: number;
    readonly ref: ElementRef;
    readonly lines: ReadonlyArray<Rect>;
    readonly face: Typeface;
    readonly rgba: Rgba;
    readonly chars: number;
    readonly body: boolean;
    readonly complex: boolean;
    readonly clip: { readonly kind: "clipped" | "ellipsised"; readonly at: number } | null;
  }> = [];
  const addRun = (
    el: Element,
    input: string,
    rects: ReadonlyArray<Rect>,
    css: CSSStyleDeclaration,
  ) => {
    const text = input.replace(/\s+/g, " ").trim();
    const i = indexes.get(el)!;
    const node = nodes[i]!;
    const chain = ancestors(i);
    if (text === "" || node.invisible || chain.some((f) => f.hidden) || rects.length === 0) return;
    const fixed = chain.findIndex((f) => f.position === "fixed" || f.topLayer);
    const clipChain = fixed < 0 ? chain : chain.slice(0, fixed + 1);
    const lines = rects
      .map((r) => clipped(r, clipChain, true))
      .filter(visible)
      .filter((r) => !occluded(r, el));
    if (lines.length === 0) return;
    const clippedAt = clipChain.find((f) => {
      if (f.i === 0 || elements[f.i] === document.body) return false;
      const hides = (overflow: string) => /^(hidden|clip)$/.test(overflow);
      if (hides(f.overflowY) && Number(f.lineClamp) > 0 && f.scrollHeight > f.clientHeight + 1)
        return true;
      return rects.some(
        (r) =>
          (hides(f.overflowX) &&
            f.scrollWidth > f.clientWidth + 1 &&
            (r.x < f.clipRect.x - 1 || r.x + r.width > f.clipRect.x + f.clipRect.width + 1)) ||
          (hides(f.overflowY) &&
            f.scrollHeight > f.clientHeight + 1 &&
            (r.y < f.clipRect.y - 1 || r.y + r.height > f.clipRect.y + f.clipRect.height + 1)),
      );
    });
    const foreground = css.getPropertyValue("-webkit-text-fill-color") || css.color;
    runs.push({
      element: i,
      ref: { selector: node.selector, text: text.slice(0, 100), rect: bounds(lines) },
      lines,
      face: {
        family: css.fontFamily,
        size: Number.parseFloat(css.fontSize),
        weight: Number(css.fontWeight),
        lineHeight: css.lineHeight,
        color: foreground,
      },
      rgba: color(foreground),
      chars: [...text].length,
      body:
        el.closest('p, li, blockquote, dd, dt, td, [role="paragraph"]') !== null &&
        el.closest('button, a, label, [role="button"], [role="menuitem"]') === null,
      complex: chain.some((f) => f.complex),
      clip:
        clippedAt === undefined
          ? null
          : {
              at: clippedAt.i,
              kind:
                clippedAt.ellipsis || Number(clippedAt.lineClamp) > 0 ? "ellipsised" : "clipped",
            },
    });
  };
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) {
    const el = n.parentElement;
    if (
      el === null ||
      n.textContent?.trim() === "" ||
      el.matches("style, script, noscript, title, textarea, select, option, svg title")
    )
      continue;
    range.selectNodeContents(n);
    addRun(
      el,
      n.textContent ?? "",
      [...range.getClientRects()].map(asRect),
      style[indexes.get(el)!]!,
    );
  }
  for (const [i, el] of elements.entries()) {
    const css = style[i]!;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (
        el instanceof HTMLInputElement &&
        !/^(text|search|url|tel|email|number|password|button|submit|reset)$/.test(el.type)
      )
        continue;
      const text = el.type === "password" ? "•".repeat(el.value.length) : el.value;
      addRun(
        el,
        text || el.placeholder,
        [nodes[i]!.clipRect],
        text === "" ? getComputedStyle(el, "::placeholder") : css,
      );
    } else if (el instanceof HTMLSelectElement) {
      addRun(el, el.selectedOptions[0]?.text ?? "", [nodes[i]!.clipRect], css);
    }
  }

  return {
    viewport,
    clientWidth,
    clientHeight,
    pageScrollWidth: document.scrollingElement?.scrollWidth ?? document.documentElement.scrollWidth,
    nodes,
    runs,
  };
}

export type Screen = ReturnType<typeof readScreen>;
