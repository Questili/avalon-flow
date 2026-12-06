/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// @effect-diagnostics nodeBuiltinImport:off -- reads the CSS token reference from this checkout.
import * as NodeFS from "node:fs";
import type { Page } from "playwright-core";
import { PNG } from "pngjs";
import type { Box } from "../../types.ts";
import type { Screen } from "./dom.ts";
import { sample, type typography } from "./type.ts";
import type { DesignFrame, ScaleUse, DesignElement, DesignText } from "./design.ts";

const shadowReference = [
  "../../../../apps/web/node_modules/tailwindcss/theme.css",
  "../../../../apps/web/src/index.css",
].flatMap((path) =>
  [
    ...NodeFS.readFileSync(new URL(path, import.meta.url), "utf8").matchAll(
      /^\s*--(?:inset-)?shadow-[\w-]+:\s*([^;\n]+);/gm,
    ),
  ].map((match) => match[1]!),
);

const initialsTones = [
  ...(
    NodeFS.readFileSync(
      new URL("../../../../packages/client-runtime/src/kin/kinFaces.ts", import.meta.url),
      "utf8",
    ).match(/export const KIN_INITIALS_TONES = \[([\s\S]*?)\] as const;/)?.[1] ?? ""
  ).matchAll(/"(#[0-9a-f]{6})"/g),
].map((match) => match[1]!);

type WebSample = {
  nodes: readonly {
    selector: string;
    box: Box;
    name: string;
    role: string;
    control: boolean;
    clip: boolean;
    primary: boolean;
    destructive: boolean;
    icon: boolean;
  }[];
  text: readonly DesignText[];
  shadowReference: readonly string[];
  initialsTones: readonly string[];
};

export function readWebDesign(sample: WebSample): DesignFrame {
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const theme =
    root.classList.contains("dark") || rootStyle.colorScheme === "dark" ? "dark" : "light";
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const normalizeColour = (value: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "transparent";
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return a === 255
      ? "#" + [r, g, b].map((n) => n!.toString(16).padStart(2, "0")).join("")
      : undefined;
  };
  const probe = document.createElement("i");
  probe.style.cssText = "position:fixed;pointer-events:none;visibility:hidden";
  root.append(probe);
  const luminance = (hex: string) =>
    [1, 3, 5].reduce((sum, offset, index) => {
      const channel = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][index]! *
          (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const ratio = (x: string, y: string) => {
    const a = luminance(x),
      b = luminance(y);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const tokenNames: Record<string, string[]> = {};
  for (const tone of sample.initialsTones) tokenNames[tone] = ["avatar-initials"];
  const themes = new Map<string, string>();
  const propertyNames = new Set(
    [...rootStyle].filter((key) =>
      /^--(?:color-|app-theme-|background$|foreground$|primary|secondary|muted|accent|destructive|error|warning|success|card|popover|border|ring|input)/.test(
        key,
      ),
    ),
  );
  // Resolve custom colours through a real CSS property (including color-mix and aliases).
  for (const name of propertyNames) {
    probe.style.color = "var(" + name + ", transparent)";
    const rgb = normalizeColour(getComputedStyle(probe).color);
    if (!rgb) continue;
    (tokenNames[rgb] ??= []).push(name);
    themes.set(name, rgb);
  }
  const pxTokens = (pattern: RegExp, property: "width" | "fontSize") => [
    ...new Set(
      [...rootStyle]
        .filter((key) => pattern.test(key))
        .flatMap((name) => {
          probe.style[property] = "var(" + name + ")";
          const size = Number.parseFloat(getComputedStyle(probe)[property]);
          return size > 0 ? [size] : [];
        }),
    ),
  ];
  const sizes = pxTokens(
    /^--text-.+(?<!--line-height|--font-weight|--letter-spacing)$/,
    "fontSize",
  );
  const radius = pxTokens(/^--(?:radius(?:-.+)?|control-radius)$/, "width");
  const shadowLayers = (value: string) =>
    value
      .split(/,(?![^()]*\))/)
      .map((part) => part.trim())
      .filter((part) => part !== "none" && !/rgba\(0, 0, 0, 0\)|transparent/.test(part));
  const elevations = [
    ...new Set(
      [
        ...[...rootStyle]
          .filter((key) => /^--(?:inset-)?shadow-/.test(key))
          .map((name) => "var(" + name + ")"),
        ...sample.shadowReference,
      ].flatMap((value) => {
        probe.style.boxShadow = "none";
        probe.style.boxShadow = value;
        return shadowLayers(getComputedStyle(probe).boxShadow);
      }),
    ),
  ];
  probe.style.width = "var(--spacing)";
  const spacing = Number.parseFloat(getComputedStyle(probe).width);
  const safeProbe = (["top", "right", "bottom", "left"] as const).map((side) => {
    probe.style.width = `env(safe-area-inset-${side}, 0px)`;
    return Number.parseFloat(getComputedStyle(probe).width) || 0;
  });
  probe.remove();

  const boxOf = (r: DOMRect): Box => [r.x, r.y, r.width, r.height];
  const elements = sample.nodes.flatMap((node) => {
    const el = document.querySelector(node.selector);
    return el ? [{ ...node, el }] : [];
  });
  const scales: ScaleUse[] = [];
  const controls: Array<DesignFrame["controls"][number]> = [];
  const colour: Array<DesignFrame["colour"][number]> = [];
  const regions: DesignElement[] = [];
  const skeleton: DesignElement[] = [];
  const add = (element: DesignElement, scale: ScaleUse["scale"], value: ScaleUse["value"]) =>
    scales.push({ ...element, scale, value });
  const appearance = new Map<string, (typeof elements)[number]>();
  const stableKey = (el: Element, fallback: string) =>
    el.getAttribute("data-design-key") ?? el.getAttribute("data-testid") ?? (el.id || fallback);
  const textKey = (name: string, role: string) => JSON.stringify([role, name]);
  const danger = new Set([themes.get("--destructive"), themes.get("--error")]);
  const accent = themes.get("--primary");
  for (const { el, name, box, selector, role, control, primary, destructive, icon } of elements) {
    const css = getComputedStyle(el);
    const element = { key: stableKey(el, selector), name: name || role, box };
    appearance.set(selector, {
      el,
      name,
      box,
      selector,
      role,
      control,
      primary,
      destructive,
      icon,
      clip: false,
    });
    const occupied = el.matches('[data-slot="skeleton"], [data-design-skeleton]');
    const disabled = el.matches(":disabled, [aria-disabled=true]");
    const buttonish = el.matches(
      "button, [role=button], input, textarea, a[href], [contenteditable]",
    );
    const isRegion =
      el.hasAttribute("data-design-key") ||
      occupied ||
      /heading|dialog|alert/.test(role) ||
      el.matches("[data-slot=card], [data-slot=dialog-popup]") ||
      (el.matches("section") &&
        Number.parseFloat(css.borderTopLeftRadius) > 0 &&
        (css.borderTopStyle !== "none" || css.backgroundColor !== "rgba(0, 0, 0, 0)"));
    if (occupied) skeleton.push(element);
    if (isRegion) {
      const fills = [css.backgroundColor];
      if (css.borderTopStyle !== "none" && Number.parseFloat(css.borderTopWidth) > 0)
        fills.push(css.borderTopColor);
      const surrounding = (function () {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const parent = getComputedStyle(p);
          if (parent.backgroundImage !== "none") return undefined;
          const fill = normalizeColour(parent.backgroundColor);
          if (fill) return fill;
        }
        return undefined;
      })();
      const solid =
        css.backgroundImage === "none" ? fills.flatMap((fill) => normalizeColour(fill) ?? []) : [];
      regions.push({
        ...element,
        key:
          el.hasAttribute("data-design-key") || el.id
            ? element.key
            : "region:" + textKey(name, role),
        ...(surrounding && solid.length
          ? { surfaceRatio: Math.max(...solid.map((fill) => ratio(fill, surrounding))) }
          : {}),
      });
    }
    if (control || (buttonish && disabled)) {
      const rect = el.getBoundingClientRect();
      const fixed = el.closest("footer, [role=toolbar]") ?? el;
      const position = getComputedStyle(fixed).position;
      // Samples the browser's current hit order; does not claim touch dispatch.
      const hit = document.elementFromPoint(box[0] + box[2] / 2, box[1] + box[3] / 2);
      const reachable = hit !== null && (el.contains(hit) || hit === el);
      if (reachable || disabled)
        controls.push({
          ...element,
          key: "control:" + (name ? textKey(name, role) : element.key),
          box: boxOf(rect),
          evidence: "browser-layout",
          enabled: !disabled && reachable,
          focused: el === document.activeElement,
          docked: position === "fixed" || position === "sticky",
        });
    }
    const bg = normalizeColour(css.backgroundColor);
    if (bg) add(element, "palette", bg);
    const meaningful = bg || css.boxShadow !== "none" || control || isRegion;
    if (meaningful) {
      const distinct = new Set([
        css.borderTopLeftRadius,
        css.borderTopRightRadius,
        css.borderBottomLeftRadius,
        css.borderBottomRightRadius,
      ]);
      for (const r of distinct) {
        const n = Number.parseFloat(r);
        // A pill is a shape, not thousands of pixels of corner radius.
        if (n > 0)
          add(element, "radius", r.endsWith("%") || n >= Math.min(box[2], box[3]) / 2 ? "pill" : n);
      }
      for (const value of new Set([
        css.paddingBlockStart,
        css.paddingBlockEnd,
        css.paddingInlineStart,
        css.paddingInlineEnd,
        css.rowGap,
        css.columnGap,
      ])) {
        const n = Number.parseFloat(value);
        if (n >= 2 && value.endsWith("px")) add(element, "spacing", n);
      }
    }
    for (const shadow of shadowLayers(css.boxShadow)) add(element, "elevation", shadow);
    if (icon && el instanceof SVGSVGElement && !el.closest('[data-slot="avatar"], [role=img]')) {
      add(element, "icon-size", Math.round(Math.max(box[2], box[3]) * 10) / 10);
      const viewbox = el.viewBox.baseVal;
      if (viewbox.width > 0) {
        const strokes = new Set(
          [...el.querySelectorAll("path,line,polyline,rect,circle,ellipse,polygon")].flatMap(
            (shape) => {
              const stroke = getComputedStyle(shape);
              const width = Number.parseFloat(stroke.strokeWidth);
              return stroke.stroke !== "none" && width > 0
                ? [Math.round(((24 * width) / viewbox.width) * 100) / 100]
                : [];
            },
          ),
        );
        for (const stroke of strokes) add(element, "icon-stroke", stroke);
      }
    }
    if (control && bg && (danger.has(bg) || bg === accent)) {
      const selected = el.matches(
        "[aria-pressed=true], [aria-selected=true], [aria-current]:not([aria-current=false]), [data-state=active]",
      );
      const destructiveWords =
        /\b(delete|remove|discard|revoke|disconnect|retire|end access)\b/i.test(name);
      colour.push({
        ...element,
        ink: bg,
        family: danger.has(bg) ? "danger" : "accent",
        intent:
          destructive || destructiveWords
            ? "danger"
            : selected
              ? "selected"
              : primary
                ? "primary"
                : role === "link"
                  ? "link"
                  : name
                    ? "neutral"
                    : "unknown",
      });
    }
  }

  const rows = new Map(
    [
      ...document.querySelectorAll(
        "li,tr,[role=row],[role=listitem],[data-design-row],button,a[href],[role=button]",
      ),
    ].map((row, i) => [row, i]),
  );
  const parents = new Map<Element, number>();
  for (const row of rows.keys())
    if (row.parentElement && !parents.has(row.parentElement))
      parents.set(row.parentElement, parents.size);
  const paragraphs = new Set<Element>();
  const range = document.createRange();
  const measuredText: DesignText[] = [];
  for (const text of sample.text) {
    const item = appearance.get(text.key);
    if (!item) continue;
    const el = item.el;
    const css = getComputedStyle(el);
    const fg = normalizeColour(css.getPropertyValue("-webkit-text-fill-color") || css.color);
    if (fg) add(text, "palette", fg);
    if (text.font) add(text, "type", text.font);
    const paragraph = el.closest("p, blockquote, [role=paragraph]");
    if (paragraph && !paragraph.closest("button, label, [role=button], nav, [role=menu]"))
      paragraphs.add(paragraph);
    const disabled =
      el.closest(":disabled, [aria-disabled=true]") ??
      [
        ...document.querySelectorAll(
          ":disabled[aria-describedby], [aria-disabled=true][aria-describedby]",
        ),
      ].find((button) =>
        button
          .getAttribute("aria-describedby")
          ?.split(/\s+/)
          .some((id) => document.getElementById(id)?.contains(el)),
      );
    const disabledExplanation =
      !!disabled &&
      (el.closest("[data-disabled-explanation], small") !== null ||
        !!disabled
          .getAttribute("aria-describedby")
          ?.split(/\s+/)
          .some((id) => document.getElementById(id)?.contains(el)));
    const row =
      el.closest("li, tr, [role=row], [role=listitem], [data-design-row]") ??
      el.closest("button, a[href], [role=button]");
    const clip =
      text.clip === "ellipsised" &&
      row &&
      css.direction === "ltr" &&
      css.writingMode === "horizontal-tb"
        ? [
            ...(function* () {
              for (let p: Element | null = el; p; p = p.parentElement) yield p;
            })(),
          ].find(
            (p) => getComputedStyle(p).textOverflow === "ellipsis" && p.scrollWidth > p.clientWidth,
          )
        : undefined;
    let fragment: string | undefined;
    let full =
      el.children.length === 0 && !el.matches("input,textarea,select")
        ? el.textContent?.replace(/\s+/gu, " ").trim() || text.full
        : text.full;
    if (
      clip &&
      clip.children.length === 0 &&
      clip.firstChild instanceof Text &&
      clip.childNodes.length === 1
    ) {
      const node = clip.firstChild;
      full = node.data.trim();
      const ci = getComputedStyle(clip);
      ctx.font = [ci.fontStyle, ci.fontWeight, ci.fontSize, ci.fontFamily].join(" ");
      const edge =
        clip.getBoundingClientRect().left +
        clip.clientLeft +
        clip.clientWidth -
        (Number.parseFloat(ci.paddingRight) || 0) -
        ctx.measureText("…").width;
      let end = 0;
      for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
        node.data,
      )) {
        range.setStart(node, part.index);
        range.setEnd(node, part.index + part.segment.length);
        if (range.getBoundingClientRect().right > edge + 0.5) break;
        end = part.index + part.segment.length;
      }
      if (end > 0 && end < node.data.length) fragment = node.data.slice(0, end).trimEnd() + "…";
    }
    measuredText.push({
      ...text,
      key: "text:" + textKey(full ?? text.name, item.role),
      full,
      visible: fragment,
      disabledExplanation,
      row: row ? String(rows.get(row)) : undefined,
      siblings: row?.parentElement ? String(parents.get(row.parentElement)) : undefined,
      reveal: Boolean(el.closest("[title], [aria-describedby]")?.getAttribute("title")),
    });
  }

  for (const paragraph of paragraphs) {
    const full = paragraph.textContent?.trim() ?? "";
    if (full.length < 42 || full.length > 4096) continue;
    const refs = elements.filter(({ el }) => paragraph.contains(el));
    const visible = refs.find(({ el }) => el === paragraph);
    if (!visible || paragraph.getBoundingClientRect().height - visible.box[3] > 2) continue;
    const lines: Array<{ top: number; value: string }> = [];
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent ?? "";
      for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
        value,
      )) {
        range.setStart(node, part.index);
        range.setEnd(node, part.index + part.segment.length);
        const r = range.getBoundingClientRect();
        if (r.height === 0) continue;
        let line = lines.find((line) => Math.abs(r.y - line.top) < Math.min(5, r.height / 3));
        if (!line) {
          line = { top: r.y, value: "" };
          lines.push(line);
        }
        line.value += part.segment;
      }
    }
    if (lines.length > 0)
      measuredText.push({
        key: "prose:" + textKey(full, visible.role),
        name: visible.name,
        full,
        box: visible.box,
        evidence: "browser-layout",
        prose: true,
        lines: lines
          .sort((a, b) => a.top - b.top)
          .map((line) => line.value.replace(/\s+/gu, " ").trim()),
      });
  }
  const [top, right, bottom, left] = safeProbe as [number, number, number, number];
  const vk = (navigator as Navigator & { virtualKeyboard?: { boundingRect: DOMRect } })
    .virtualKeyboard?.boundingRect;
  const viewport = window.visualViewport;
  const shrunk =
    viewport?.scale === 1 &&
    innerHeight - viewport.height - viewport.offsetTop > 100 &&
    (document.activeElement?.matches("input,textarea,[contenteditable=true]") ?? false);
  const keyboard: Box | undefined =
    vk && vk.height > 0
      ? boxOf(vk)
      : shrunk && viewport
        ? [
            viewport.offsetLeft,
            viewport.height + viewport.offsetTop,
            viewport.width,
            innerHeight - viewport.height - viewport.offsetTop,
          ]
        : undefined;
  return {
    version: 1,
    surface: "web",
    theme,
    width: innerWidth,
    height: innerHeight,
    fontScale: Number.parseFloat(rootStyle.fontSize) / 16,
    scroll: [scrollX, scrollY],
    contentWidth: document.scrollingElement?.scrollWidth ?? innerWidth,
    scales,
    colour,
    text: measuredText,
    controls,
    regions,
    skeleton,
    tokens: {
      palette: Object.keys(tokenNames),
      type: sizes,
      elevation: elevations,
      radius: [...radius, "pill"],
      spacing: spacing > 0 ? Array.from({ length: 96 }, (_, i) => (spacing * (i + 1)) / 2) : [],
      "icon-size": [12, 14, 16, 18, 20, 24, 28, 32, 40, 48],
      "icon-stroke": [1.5, 2],
    },
    tokenNames,
    safe: [left, top, innerWidth - left - right, innerHeight - top - bottom],
    keyboard,
    unavailable: [
      ...(!keyboard ? ["No virtual keyboard or unzoomed visual viewport keyboard evidence"] : []),
      "SVG images, shadow roots, generated content and complex or translucent palette colours are not inventoried",
      "Headless zero CSS safe insets do not prove notch avoidance",
    ],
  };
}

export function webDesignFrame(page: Page, screen: Screen, type: ReturnType<typeof typography>) {
  const modal = screen.nodes.findLast((node) => node.modal && node.visibleRect);
  const shown = new Set<number>();
  const nodes = screen.nodes.flatMap((n) => {
    if (!n.visibleRect) return [];
    if (modal) {
      let node = n;
      while (node.i !== modal.i && screen.nodes[node.parent]) node = screen.nodes[node.parent]!;
      if (node.i !== modal.i) return [];
    }
    shown.add(n.i);
    const { x, y, width, height } = n.visibleRect;
    return [
      {
        selector: n.selector,
        box: [x, y, width, height] as Box,
        name: n.text,
        role: n.role,
        control: n.control,
        clip: false,
        primary: n.primary,
        destructive: n.destructive,
        icon: n.icon,
      },
    ];
  });
  return page.evaluate(readWebDesign, {
    nodes,
    shadowReference,
    initialsTones,
    text: screen.runs.flatMap((run, i) => {
      if (!shown.has(run.element)) return [];
      const { x, y, width, height } = run.ref.rect;
      const contrast = type.contrast.runs[i];
      return [
        {
          key: run.ref.selector,
          name: run.ref.text,
          box: [x, y, width, height] as Box,
          full: run.ref.text,
          font: run.face.size,
          evidence: "browser-layout" as const,
          clip: run.clip?.kind,
          contrast: contrast && { ratio: contrast.ratio, minimum: contrast.required },
        },
      ];
    }),
  });
}

export function designSurfacePixels(frame: DesignFrame, shot: Buffer): DesignFrame {
  if (!frame.regions.length) return frame;
  const png = PNG.sync.read(shot);
  const lum = ([r, g, b]: readonly number[]) =>
    [r, g, b].reduce<number>((sum, value, i) => {
      const c = value! / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i]! * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  return {
    ...frame,
    regions: frame.regions.map((region) => {
      if (!region.key.startsWith('region:["section",') && region.surfaceRatio === undefined)
        return region;
      const [x, y, w, h] = region.box;
      if (w < 80 || h < 60 || x < 6 || y < 6 || x + w >= png.width - 6 || y + h >= png.height - 6)
        return region;
      const probes = [0.35, 0.5, 0.65].flatMap((t) => [
        [x + w * t, y + 5, x + w * t, y - 5],
        [x + 5, y + h * t, x - 5, y + h * t],
        [x + w - 5, y + h * t, x + w + 5, y + h * t],
      ]);
      const pairs = probes
        .map(([ix, iy, ox, oy]) => {
          const a = lum(sample(png, ix!, iy!)),
            b = lum(sample(png, ox!, oy!));
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        })
        .sort((a, b) => a - b);
      return { ...region, fillRatio: pairs[Math.floor(pairs.length / 2)]! };
    }),
  };
}
