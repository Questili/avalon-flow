import { PNG } from "pngjs";
import type { Screen } from "./dom.ts";
import type { ElementRef, Finding, Rgba, Typeface } from "../../types.ts";

const over = (fg: Rgba, bg: Rgba): Rgba => {
  const alpha = fg[3] + bg[3] * (1 - fg[3]);
  if (alpha === 0) return [0, 0, 0, 0];
  const channel = (i: 0 | 1 | 2) => (fg[i] * fg[3] + bg[i] * bg[3] * (1 - fg[3])) / alpha;
  return [channel(0), channel(1), channel(2), alpha];
};
const fade = (c: Rgba, opacity: number): Rgba => [c[0], c[1], c[2], c[3] * opacity];
const white: Rgba = [255, 255, 255, 1];
const luminance = (c: Rgba) => {
  const linear = (v: number) =>
    v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
};
const contrast = (text: Rgba, background: Rgba) => {
  const a = luminance(text);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
const hex = (c: Rgba) =>
  "#" +
  c
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("");

export function sample(png: PNG, x: number, y: number): Rgba {
  const index = (Math.floor(y) * png.width + Math.floor(x)) * 4;
  return [png.data[index]!, png.data[index + 1]!, png.data[index + 2]!, png.data[index + 3]! / 255];
}

export function solidBackground(screen: Screen, element: number): Rgba {
  let fill: Rgba = [0, 0, 0, 0];
  for (let n = screen.nodes[element]; n !== undefined; n = screen.nodes[n.parent])
    fill = fade(over(fill, n.bg), n.opacity);
  return over(fill, white);
}

function assessContrast(screen: Screen, run: Screen["runs"][number], pixels: PNG | null) {
  const required =
    run.face.size >= 24 || (run.face.size >= 18.6667 && run.face.weight >= 700) ? 3 : 4.5;
  if (run.complex && pixels !== null) {
    let minimum = Infinity;
    let sum = 0;
    let count = 0;
    let at: Rgba = white;
    let opacity = 1;
    for (let n = screen.nodes[run.element]; n !== undefined; n = screen.nodes[n.parent])
      opacity *= n.opacity;
    for (const r of run.lines) {
      const n = Math.max(2, Math.ceil(r.width / 10));
      for (let i = 0; i < n; i++) {
        for (const row of [0.25, 0.5, 0.75]) {
          const bg = over(
            sample(pixels, r.x + (r.width * (i + 0.5)) / n, r.y + r.height * row),
            white,
          );
          const ratio = contrast(over(fade(run.rgba, opacity), bg), bg);
          sum += ratio;
          count++;
          if (ratio < minimum) {
            minimum = ratio;
            at = bg;
          }
        }
      }
    }
    return {
      ratio: minimum,
      mean: sum / count,
      required,
      background: hex(at),
      method: "pixels" as const,
    };
  }
  const background = solidBackground(screen, run.element);
  let foreground = run.rgba;
  for (let n = screen.nodes[run.element]; n !== undefined; n = screen.nodes[n.parent])
    foreground = fade(over(foreground, n.bg), n.opacity);
  const ratio = contrast(over(foreground, white), background);
  return {
    ratio,
    mean: ratio,
    required,
    background: hex(background),
    method: "css" as const,
  };
}

export function typography(screen: Screen, backgroundPng: Buffer | null) {
  const pixels = backgroundPng === null ? null : PNG.sync.read(backgroundPng);
  const faces = new Map<string, { face: Typeface; count: number; characters: number }>();
  const sizes = new Map<number, Array<ElementRef>>();
  const findings: Array<Finding> = [];
  const contrastRuns = screen.runs.map((run) => {
    const key = JSON.stringify(run.face);
    const bucket = faces.get(key) ?? { face: run.face, count: 0, characters: 0 };
    bucket.count++;
    bucket.characters += run.chars;
    faces.set(key, bucket);
    const avatar = screen.nodes[run.element]?.avatar;
    if (!avatar) {
      const ofSize = sizes.get(run.face.size) ?? [];
      ofSize.push(run.ref);
      sizes.set(run.face.size, ofSize);
    }
    if (!avatar && run.face.size < 12)
      findings.push({
        code: "small-text",
        elements: [run.ref],
        detail: run.face.size + " px; minimum 12 px",
      });
    if (!avatar && screen.viewport.width <= 390 && run.body && run.face.size < 14)
      findings.push({
        code: "small-body-text",
        elements: [run.ref],
        detail: run.face.size + " px body text; minimum 14 px",
      });
    const result = assessContrast(screen, run, pixels);
    if (result.ratio < result.required)
      findings.push({
        code: "low-contrast",
        elements: [run.ref],
        detail: result.ratio.toFixed(2) + ":1; minimum " + result.required + ":1",
      });
    return { element: run.ref, ...result, ratio: Math.round(result.ratio * 1000) / 1000 };
  });
  const distinctSizes = [...sizes.keys()].sort((a, b) => a - b);
  if (distinctSizes.length > 6)
    findings.push({
      code: "too-many-sizes",
      elements: screen.runs.map((run) => run.ref),
      detail: distinctSizes.length + " distinct sizes; maximum 6",
    });
  for (const [i, size] of distinctSizes.entries()) {
    for (const other of distinctSizes.slice(i + 1)) {
      if (other - size > 1) break;
      findings.push({
        code: "near-type-sizes",
        elements: [...sizes.get(size)!, ...sizes.get(other)!],
        detail: size + " px and " + other + " px",
      });
    }
  }
  const weights = new Map<number, { element: ElementRef; score: number }>();
  for (const [i, run] of screen.runs.entries()) {
    if (screen.nodes[run.element]?.avatar) continue;
    const heading = screen.nodes[run.element]?.heading ?? 0;
    const score =
      run.face.size *
      (run.face.weight / 400) *
      Math.min(contrastRuns[i]!.mean / 7, 1) *
      (heading ? 1.8 : 1);
    const prior = weights.get(run.element);
    if (prior === undefined) weights.set(run.element, { element: run.ref, score });
    else {
      const a = prior.element.rect;
      const b = run.ref.rect;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      prior.element = {
        ...prior.element,
        rect: {
          x,
          y,
          width: Math.max(a.x + a.width, b.x + b.width) - x,
          height: Math.max(a.y + a.height, b.y + b.height) - y,
        },
      };
      prior.score = Math.max(prior.score, score);
    }
  }
  return {
    census: { sizes: distinctSizes, faces: [...faces.values()].sort((a, b) => b.count - a.count) },
    contrast: { runs: contrastRuns },
    hierarchy: [...weights.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map((entry) => ({ ...entry, score: Math.round(entry.score) })),
    findings,
  };
}
