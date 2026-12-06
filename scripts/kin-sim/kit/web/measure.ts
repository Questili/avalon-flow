// @effect-diagnostics nodeBuiltinImport:off - captures a supplied Playwright page.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import sharp from "sharp";
import { readScreen } from "./dom.ts";
import { ref, spacingAndButtons, targetMeasures } from "./geometry.ts";
import { sampleHitAreas } from "./hit.ts";
import { paintOrder } from "./paint.ts";
import { surfaceMeasures } from "./surfaces.ts";
import { typography } from "./type.ts";

const screenshot = { scale: "css", caret: "hide" } as const;
const hiddenInk =
  "*, *::before, *::after, *::placeholder { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }";

export async function measure(page: Page, out: string, options: { readonly shot?: Buffer } = {}) {
  const screen = await page.evaluate(readScreen);
  const shot = options.shot ?? (await page.screenshot(screenshot));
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
  const kit = {
    version: 1,
    viewport: screen.viewport,
    typography: type.census,
    hierarchy: type.hierarchy,
    contrast: type.contrast,
    ...measured,
    ...geometry,
    targets,
    findings: type.findings,
  };
  await NodeFSP.mkdir(out, { recursive: true });
  await Promise.all([
    NodeFSP.writeFile(NodePath.join(out, "kit.json"), JSON.stringify(kit, null, 2) + "\n"),
    NodeFSP.writeFile(NodePath.join(out, "shot.png"), shot),
    sharp(shot).grayscale().blur(8).png().toFile(NodePath.join(out, "hierarchy.png")),
  ]);
  return kit;
}

export type WebKit = Awaited<ReturnType<typeof measure>>;
