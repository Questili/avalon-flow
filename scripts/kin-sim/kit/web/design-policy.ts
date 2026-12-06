import type { DesignFinding, DesignFrame } from "./design.ts";

type Verdict = { useful: number; noise: number };

// Only visually judged product flags qualify. Zero observations is not 0% useful.
const productReview: Record<DesignFrame["surface"], Readonly<Record<string, Verdict>>> = {
  web: {
    "low-contrast": { useful: 9, noise: 1 },
    "theme-contrast": { useful: 9, noise: 1 },
    "small-body-text": { useful: 3, noise: 7 },
    "ellipsised-text": { useful: 1, noise: 9 },
    "off-rhythm-gap": { useful: 0, noise: 10 },
    "off-scale-type": { useful: 0, noise: 10 },
    "off-scale-palette": { useful: 0, noise: 10 },
    "off-scale-elevation": { useful: 0, noise: 8 },
    "off-scale-spacing": { useful: 0, noise: 9 },
    "small-icon": { useful: 0, noise: 10 },
    "misaligned-left-edge": { useful: 0, noise: 6 },
    "redundant-fill": { useful: 0, noise: 10 },
    "partly-outside-viewport": { useful: 0, noise: 10 },
    "small-target": { useful: 2, noise: 8 },
    "body-line-length": { useful: 2, noise: 3 },
  },
  phone: {
    "body-widow": { useful: 0, noise: 10 },
    "disabled-explanation-legibility": { useful: 8, noise: 0 },
    "off-scale-gap": { useful: 0, noise: 1 },
    "off-scale-palette": { useful: 0, noise: 4 },
    "off-scale-radius": { useful: 0, noise: 10 },
    "off-scale-spacing": { useful: 0, noise: 1 },
    "off-scale-type": { useful: 0, noise: 1 },
    "safe-area-intersection": { useful: 0, noise: 8 },
  },
};

export function calibrationFor(surface: DesignFrame["surface"], check: string) {
  const { useful, noise } = productReview[surface][check] ?? { useful: 0, noise: 0 };
  const sample = useful + noise;
  return {
    useful,
    noise,
    sample,
    rate: sample ? useful / sample : null,
    byDefault: sample >= 10 && useful * 10 >= sample * 7,
  };
}

const plain: Readonly<Record<string, string>> = {
  "body-line-length": "This paragraph has a long line",
  "body-orphan": "A word is stranded at the start of a paragraph",
  "body-widow": "A word is stranded at the end of a paragraph",
  "disabled-explanation-legibility": "The reason this action is unavailable is hard to read",
  "keyboard-obscured-control": "The keyboard covers this control",
  "low-contrast": "This text is hard to read",
  "safe-area-intersection": "This control extends beyond the safe area",
  "semantic-colour": "Check whether this colour suggests the wrong action",
  "skeleton-layout-mismatch": "Content moves when the loading placeholder is replaced",
  "text-size-layout-break": "Larger text breaks this layout",
  "theme-contrast": "This text falls below the contrast target in at least one theme",
  "theme-fill-vanishes": "The surface fill becomes hard to distinguish in one theme",
  "theme-layout-shift": "This item moves when the theme changes",
  "theme-surface-contrast": "The surface boundary weakens in one theme",
  "truncation-collision": "Different labels end up looking the same",
};

export const designCheckKinds = [
  ...Object.keys(plain),
  "off-scale-type",
  "off-scale-weight",
  "off-scale-spacing",
  "off-scale-gap",
  "off-scale-radius",
  "off-scale-elevation",
  "off-scale-icon-size",
  "off-scale-icon-stroke",
  "off-scale-palette",
  "theme-element-missing",
  "text-size-element-missing",
];

const priority = (kind: string) =>
  /keyboard|safe-area|missing|layout-break|truncation-collision/.test(kind)
    ? 0
    : /contrast|legibility|clipp|overflow/.test(kind)
      ? kind === "theme-contrast"
        ? 1
        : 1.5
      : /skeleton|hierarchy|layout-shift/.test(kind)
        ? 2
        : 3;

const sentence = (kind: string) =>
  plain[kind] ??
  (kind.startsWith("off-scale-")
    ? "This " + kind.slice("off-scale-".length).replaceAll("-", " ") + " is outside the reference"
    : kind.replaceAll("-", " "));

export function reviewerFindings(
  surface: DesignFrame["surface"],
  candidates: readonly DesignFinding[],
  allChecks = false,
) {
  const ranked = [];
  const seen = new Set<string>();
  for (const finding of candidates.toSorted((a, b) => priority(a.kind) - priority(b.kind))) {
    const calibration = calibrationFor(surface, finding.kind);
    if (!allChecks && !calibration.byDefault) continue;
    const first = finding.elements[0];
    if (!first) continue;
    const contrast = finding.kind === "theme-contrast" || finding.kind === "low-contrast";
    const key = JSON.stringify(
      contrast
        ? ["contrast", first.box.map((n) => Math.round(n))]
        : [finding.kind, first.name, first.box],
    );
    if (seen.has(key)) continue;
    seen.add(key);
    ranked.push({
      number: ranked.length + 1,
      ...finding,
      summary: sentence(finding.kind),
      calibration,
    });
    if (ranked.length === 10) break;
  }
  return ranked;
}
