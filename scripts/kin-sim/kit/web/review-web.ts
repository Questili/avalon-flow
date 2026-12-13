// oxlint-disable effecttsgo/node-builtin-import -- reads the repository's declared web type scale.
import * as NodeFS from "node:fs";
import type { Page } from "playwright-core";
import type { Box, Rect } from "../../types.ts";
import type { Screen } from "./dom.ts";
import { webFeedback } from "./feedback.ts";
import type { ScreenNode } from "./geometry.ts";
import { reviewScreen, type ReviewElement, type ReviewInput } from "./review.ts";

const tokens = [
  "../../../../apps/web/node_modules/tailwindcss/theme.css",
  "../../../../apps/web/src/index.css",
].flatMap((path) =>
  [
    ...NodeFS.readFileSync(new URL(path, import.meta.url), "utf8").matchAll(
      /^\s*--text-[a-z0-9-]+:\s*([\d.]+)(rem|px)\s*;/gm,
    ),
  ].map((m) => [Number(m[1]), m[2]] as const),
);

const box = (r: Rect): Box => [r.x, r.y, r.width, r.height];
const w = (r: Rect) => r.x + r.width;
const h = (r: Rect) => r.y + r.height;
const overlaps = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(w(a), w(b)) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(h(a), h(b)) - Math.max(a.y, b.y));
const sameColor = (a: ScreenNode, b: ScreenNode) => a.bg.every((c, i) => c === b.bg[i]);
const normalName = (value: string) => value.split(/\s+/).slice(0, 12).join(" ");

export function webReviewInputs(screen: Screen) {
  const allVisible = screen.nodes.filter((n) => n.visibleRect !== null);
  const ancestor = (n: ScreenNode, matches: (one: ScreenNode) => boolean) => {
    for (let a: ScreenNode | undefined = n; a; a = screen.nodes[a.parent]) if (matches(a)) return a;
    return undefined;
  };
  const modal = allVisible.findLast((n) => n.modal);
  const visible = modal
    ? allVisible.filter((n) => ancestor(n, (p) => p.i === modal.i))
    : allVisible;
  const visibleIds = new Set(visible.map((n) => n.i));
  const runsByNode = new Map<number, Screen["runs"][number]>();
  const below = new Map<number, ScreenNode[]>();
  for (const run of screen.runs) if (!runsByNode.has(run.element)) runsByNode.set(run.element, run);
  for (const n of visible)
    if (n.position !== "fixed" && n.position !== "absolute") {
      const children = below.get(n.parent) ?? [];
      children.push(n);
      below.set(n.parent, children);
    }
  const only = (n: ScreenNode): ScreenNode => {
    const kids = below.get(n.i);
    if (
      n.role !== "region" ||
      n.control ||
      n.painted ||
      n.bg[3] ||
      runsByNode.has(n.i) ||
      kids?.length !== 1
    )
      return n;
    return only(kids[0]!);
  };
  const element = (n: ScreenNode, rect = n.visibleRect ?? n.rect): ReviewElement => {
    const icon =
      n.button &&
      n.text &&
      !(below.get(n.i) ?? []).some((c) => !!c.text && !c.icon && c.visibleRect);
    const run = runsByNode.get(n.i);
    const named =
      n.text ||
      (n.icon ? ancestor(screen.nodes[n.parent] ?? n, (a) => a.control && !!a.text)?.text : "");
    return {
      name: normalName(named ?? ""),
      role: n.heading
        ? `heading level ${n.heading}`
        : n.role === "region" && n.control
          ? "control"
          : n.role,
      box: box(rect),
      control: n.control,
      iconOnly: !!icon && !run,
      sizeExempt:
        n.role === "separator" ||
        /^resize (?:the )?sidebar$/i.test(n.text) ||
        n.rect.width - rect.width > 3 ||
        n.rect.height - rect.height > 3,
      ...(run?.baseline == null ? {} : { baseline: run.baseline }),
      ...(run ? { capHeight: run.capHeight } : {}),
      primary: n.primary && n.control,
      destructive: n.destructive && n.control,
    };
  };
  const usableControls = visible.filter(
    (n) =>
      n.control &&
      n.tag !== "label" &&
      n.role !== "none" &&
      n.role !== "presentation" &&
      (n.role !== "region" ||
        n.focusable ||
        n.longPress ||
        (n.text.length > 0 && n.text.length < 70)) &&
      !ancestor(screen.nodes[n.parent] ?? n, (a) => a !== n && a.button && a.control),
  );
  const forGroup = (n: ScreenNode) => n.button || (n.control && (n.primary || n.destructive));
  const sets = [...below].flatMap(([id, kids]) => {
    const n = screen.nodes[id];
    if (!n || kids.length < 2) return [];
    const members = kids
      .map(only)
      .filter(
        (c) =>
          (!c.avatar || c.control) &&
          (c.icon ||
            c.control ||
            c.button ||
            runsByNode.has(c.i) ||
            c.heading ||
            (c.text &&
              (c.role !== "region" || (/flex|grid/.test(n.display) && n.role !== "main")))),
      );
    return [{ n, members }];
  });
  const seenHeadings = new Set<number>();
  const text = screen.runs.flatMap((run) => {
    const n = screen.nodes[run.element]!;
    if (!visibleIds.has(n.i) || n.avatar || n.icon || ancestor(n, (p) => p.tag === "svg"))
      return [];
    const heading = ancestor(n, (p) => !!p.heading);
    const scope = ancestor(n, (p) =>
      ["main", "dialog", "section", "navigation", "sidebar"].includes(p.role),
    );
    const newHeading = heading && !seenHeadings.has(heading.i);
    if (heading) seenHeadings.add(heading.i);
    return [
      {
        element: {
          ...element(newHeading ? heading : n, run.ref.rect),
          name: run.ref.text,
          role: newHeading
            ? `heading level ${heading.heading}`
            : n.role === "region"
              ? "text"
              : n.role,
        },
        size: run.face.size,
        baseSize: run.face.size,
        color: run.face.color,
        weight: run.face.weight,
        ...(newHeading ? { heading: heading.heading, scope: String(scope?.i ?? "") } : {}),
        badge: !!ancestor(n, (p) => p.badge),
      },
    ];
  });
  const scrollers = allVisible.filter((n) => n.scrolls);
  if (screen.nodes[0]!.scrollHeight > screen.viewport.height + 2) scrollers.push(screen.nodes[0]!);
  const fills: ReviewInput["fills"][number][] = [];
  for (const n of visible) {
    const r = n.visibleRect!;
    if (n.bg[3] !== 1 || n.opacity !== 1 || n.complex || n.tag === "body" || n.tag === "html")
      continue;
    const positioned = n.position === "fixed" || n.position === "sticky";
    const isChrome = ["header", "toolbar", "footer", "navigation"].includes(n.role);
    const hasAction = (below.get(n.i) ?? []).some((c) => only(c).control);
    const bar =
      positioned &&
      r.width >= 160 &&
      r.width >= 3 * r.height &&
      (isChrome || (n.position === "sticky" && hasAction && n.bottom !== "auto"));
    const sheet =
      n.role === "dialog" &&
      (positioned || n.topLayer) &&
      h(r) >= screen.viewport.height - 3 &&
      r.height < screen.viewport.height * 0.8;
    if (
      (bar || sheet) &&
      scrollers.some(
        (s) =>
          s.i !== n.i &&
          overlaps(s.visibleRect ?? screen.viewport, r) >= 0.5 * r.width * r.height &&
          !ancestor(s, (p) => p.i === n.i),
      )
    )
      fills.push({
        element: element(n),
        kind: "opaque-scroll-fill",
        detail:
          "solid bar or sheet overlaps a scroll viewport; check whether the background should show through",
      });
    if (n.radius >= 4 && n.radius < Math.min(r.width, r.height) / 2 && !n.control) {
      const parent = ancestor(screen.nodes[n.parent] ?? n, (p) => p.bg[3] === 1);
      if (
        parent &&
        !sameColor(n, parent) &&
        parent.radius < 1 &&
        Math.abs(parent.rect.x - n.rect.x) +
          Math.abs(parent.rect.y - n.rect.y) +
          Math.abs(w(parent.rect) - w(n.rect)) +
          Math.abs(h(parent.rect) - h(n.rect)) <=
          4
      )
        fills.push({
          element: element(n),
          kind: "square-corner-fill",
          detail: `${n.radius} px rounded surface sits in an equally sized square, differently painted wrapper`,
        });
    }
  }
  return {
    unit: "px" as const,
    touchLayout: screen.coarsePointer || screen.viewport.width <= 480,
    siblingSets: sets.map(({ n, members }) => ({
      parent: element(n),
      alignIntent: n.alignItems,
      members: members.map((c) => {
        const run = runsByNode.get(c.i);
        return element(c, !c.control && run ? run.ref.rect : c.rect);
      }),
    })),
    groupSets: sets.map(({ n, members }) => ({
      parent: element(n),
      members: members.filter(forGroup).map((c) => ({
        ...element(c, c.rect),
        control: true,
        primary: c.primary,
        destructive: c.destructive,
      })),
    })),
    text,
    scale: [
      ...new Set(
        tokens.map(([size, unit]) => (unit === "rem" ? size * screen.rootFontSize : size)),
      ),
    ].toSorted((a, b) => a - b),
    controls: usableControls.map((n) => element(n)),
    icons: visible
      .filter(
        (n) =>
          (n.uiIcon || (n.icon && !n.text && Math.abs(n.rect.width - n.rect.height) <= 1)) &&
          !n.avatar &&
          n.rect.width <= 48 &&
          n.rect.height <= 48,
      )
      .map((n) => element(n)),
    fills,
    zoomInputs:
      screen.viewport.width <= 480
        ? visible
            .filter((n) => n.textInput && n.control)
            .map((n) => ({ element: element(n), size: n.fontSize }))
        : [],
    feedbackControls: usableControls.map((node) => ({ node, element: element(node) })),
  };
}

export async function reviewWeb(page: Page, screen: Screen) {
  const { feedbackControls, ...inputs } = webReviewInputs(screen);
  return reviewScreen({ ...inputs, feedback: await webFeedback(page, feedbackControls) });
}
