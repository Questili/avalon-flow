// @effect-diagnostics nodeBuiltinImport:off - captures a supplied Playwright page.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import { isInside, LIVE_T3 } from "../../../kin-verify/instance.ts";
import type { Box, Rect, KitFinding } from "../../types.ts";
import { browserReader, type Screen } from "./dom.ts";
import { designSurfacePixels, webDesignFrame } from "./design-web.ts";
import { focusMeasures } from "./focus.ts";
import { ref, spacingAndButtons, targetMeasures } from "./geometry.ts";
import { sampleHitAreas } from "./hit.ts";
import { layerColor, markedPng } from "./overlay.ts";
import { paintOrder } from "./paint.ts";
import { surfaceMeasures } from "./surfaces.ts";
import { typography } from "./type.ts";
import { reviewWeb } from "./review-web.ts";
import { elementName, scorecard, type ReviewedKit } from "./review.ts";

const screenshot = { scale: "css", caret: "hide" } as const;
const hiddenInk =
  "*, *::before, *::after, *::placeholder { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }";
const files = {
  shot: "shot.png",
  figures: "kit.json",
  hierarchy: "hierarchy.png",
  layers: "layers.png",
  findings: "findings.png",
  targets: "targets.png",
  emptySpace: "empty-space.png",
} as const;

export async function measure(
  page: Page,
  out: string,
  options: { readonly shot?: Buffer; readonly focusLimit?: number } = {},
) {
  let parent = NodePath.resolve(out);
  for (let depth = 0; depth < 128; depth++) {
    if (isInside(parent, LIVE_T3))
      throw new Error("Web kit output must be outside the live install");
    const next = NodePath.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  for (const file of Object.values(files)) {
    if (isInside(NodePath.join(out, file), LIVE_T3))
      throw new Error("Web kit output must be outside the live install");
  }
  const reader = await page.evaluateHandle(browserReader);
  try {
    const screen = await page.evaluate((r) => r.screen(), reader);
    const { width, height } = screen.viewport;
    const shot = options.shot ?? (await page.screenshot(screenshot));
    const metadata = await sharp(shot).metadata();
    if (metadata.width !== width || metadata.height !== height)
      throw new Error("Web kit needs a viewport screenshot at CSS pixel scale");
    const background = screen.runs.some((run) => run.complex)
      ? await page.screenshot({ ...screenshot, style: hiddenInk })
      : null;
    const type = typography(screen, background);
    const order = await paintOrder(page, screen);
    const targetRefs = screen.nodes.flatMap((n) =>
      n.control && n.clippedRect !== null ? [ref(n, n.clippedRect)] : [],
    );
    const samples = await page.evaluate(sampleHitAreas, targetRefs);
    const measured = surfaceMeasures(screen, order, type.findings);
    const geometry = spacingAndButtons(screen, type.findings);
    const targets = targetMeasures(screen, targetRefs, samples, type.findings);
    const { findings: reviewFindings, ...review } = await reviewWeb(page, screen);
    const design = designSurfacePixels(await webDesignFrame(page, screen, type), shot);
    const focus = await focusMeasures(page, reader, type.findings, options.focusLimit);
    const kit = {
      version: 1,
      viewport: screen.viewport,
      coarsePointer: screen.coarsePointer,
      typography: type.census,
      hierarchy: type.hierarchy,
      contrast: type.contrast,
      ...measured,
      ...geometry,
      targets,
      focus,
      findings: type.findings.map((f, i) => ({ id: i + 1, ...f })),
      review,
      reviewFindings,
      design,
      artifacts: files,
    };
    const findingMarks = new Map<
      string,
      {
        rect: (typeof kit.findings)[number]["elements"][number]["rect"];
        color: string;
        label: string;
      }
    >();
    for (const f of kit.findings) {
      for (const el of f.elements) {
        const key = JSON.stringify(el.rect);
        if (!findingMarks.has(key))
          findingMarks.set(key, { rect: el.rect, color: "#a72433", label: "F" + f.id });
      }
    }
    const blurred = await sharp(shot).grayscale().blur(8).png().toBuffer();
    const images = await Promise.all([
      markedPng(
        blurred,
        width,
        height,
        kit.hierarchy.map((h, i) => ({
          rect: h.element.rect,
          color: "#142b40",
          label: "H" + (i + 1),
        })),
      ),
      markedPng(
        shot,
        width,
        height,
        kit.layers.map((l) => ({
          rect: l.element.rect,
          color: layerColor(l.order - 1),
          label: "L" + l.order,
        })),
        true,
      ),
      markedPng(shot, width, height, [...findingMarks.values()]),
      markedPng(
        shot,
        width,
        height,
        kit.targets.targets.flatMap((t, i) =>
          t.small || t.smaller
            ? [
                { rect: t.element.rect, color: "#a72433", label: "T" + (i + 1) },
                ...(t.hitRect === null
                  ? []
                  : [{ rect: t.hitRect, color: "#147d7e", dashed: true }]),
              ]
            : [],
        ),
      ),
      markedPng(
        shot,
        width,
        height,
        kit.emptySpace.rectangles.map((r, i) => ({
          rect: r.rect,
          color: "#147d7e",
          dashed: true,
          label: "E" + (i + 1),
        })),
      ),
    ]);
    await NodeFSP.mkdir(out, { recursive: true });
    await Promise.all([
      NodeFSP.writeFile(
        NodePath.join(out, files.figures),
        JSON.stringify(webKitFile(kit, screen), null, 2) + "\n",
      ),
      NodeFSP.writeFile(NodePath.join(out, files.shot), shot),
      NodeFSP.writeFile(NodePath.join(out, files.hierarchy), images[0]),
      NodeFSP.writeFile(NodePath.join(out, files.layers), images[1]),
      NodeFSP.writeFile(NodePath.join(out, files.findings), images[2]),
      NodeFSP.writeFile(NodePath.join(out, files.targets), images[3]),
      NodeFSP.writeFile(NodePath.join(out, files.emptySpace), images[4]),
    ]);
    return kit;
  } finally {
    await reader.dispose();
  }
}

export type WebKit = Awaited<ReturnType<typeof measure>>;

const box = ({ x, y, width, height }: Rect): Box => [x, y, width, height];

export const webKitFile = (kit: WebKit, screen: Screen): ReviewedKit => {
  const nodes = new Map(screen.nodes.map((n) => [n.selector, n]));
  const modal = screen.nodes.findLast((n) => n.modal && n.visibleRect !== null);
  const inScope = (selector: string) => {
    if (!modal) return true;
    for (let node = nodes.get(selector); node; node = screen.nodes[node.parent])
      if (node.i === modal.i) return true;
    return false;
  };
  const scopedRuns = screen.runs.filter((run) => inScope(run.ref.selector));
  const findings: KitFinding[] = [
    ...kit.reviewFindings,
    ...kit.findings
      .filter(
        (f) =>
          // A page-level finding has no element to scope; a modal cannot hide what happened to the page.
          (f.elements[0] === undefined || inScope(f.elements[0].selector)) &&
          ![
            "near-type-sizes",
            "button-heights",
            "button-alignment",
            "multiple-primary-buttons",
          ].includes(f.code),
      )
      .map((f): KitFinding => ({
        severity: /clipped|overflow|contrast/.test(f.code)
          ? "high"
          : /small|hit|focus/.test(f.code)
            ? "medium"
            : "low",
        kind: f.code,
        message:
          ([
            ...new Set(
              f.elements.slice(0, 4).map((el) =>
                elementName({
                  name: el.text,
                  role: nodes.get(el.selector)?.role ?? "text",
                  box: box(el.rect),
                }),
              ),
            ),
          ].join(", ") || "Page") +
          ": " +
          f.detail,
        boxes: f.elements.map(({ rect }) => box(rect)),
      })),
  ];
  return {
    version: 1,
    surface: "web",
    viewport: kit.viewport,
    details: kit,
    design: kit.design,
    review: kit.review,
    scorecard: scorecard(findings),
    type: kit.typography.faces.flatMap(({ face }) => {
      const matches = scopedRuns.filter((one) => JSON.stringify(one.face) === JSON.stringify(face));
      return matches.length
        ? [
            {
              size: face.size,
              weight: face.weight,
              color: face.color,
              count: matches.length,
              boxes: matches.map((one) => box(one.ref.rect)),
            },
          ]
        : [];
    }),
    spacing: {
      gaps: [...kit.spacing.horizontal, ...kit.spacing.vertical].map(({ px, occurrences }) => ({
        px,
        count: occurrences,
      })),
      leftEdges: kit.spacing.leftEdges.map(({ px, occurrences }) => ({ px, count: occurrences })),
    },
    targets: kit.targets.targets
      .filter((t) => inScope(t.element.selector))
      .map((target) => ({
        label: target.element.text || target.element.selector,
        box: box(target.element.rect),
        ...(target.hitRect === null ? {} : { hit: box(target.hitRect) }),
        problems: [...(target.small ? ["small"] : []), ...(target.smaller ? ["shrunk"] : [])],
      })),
    layers: kit.layers.map((layer) => ({
      name: layer.element.text || layer.element.selector,
      box: box(layer.element.rect),
      fill: layer.fill,
      shadow: layer.shadow,
      opacity: layer.opacity,
    })),
    bars: { count: kit.bars.bars.length, heightShare: kit.bars.viewportHeightShare },
    emptyRects: kit.emptySpace.rectangles.map(({ rect }) => box(rect)),
    findings,
  };
};
