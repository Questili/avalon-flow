import type { Box } from "../../types.ts";

export type Scale =
  | "spacing"
  | "gap"
  | "weight"
  | "radius"
  | "elevation"
  | "type"
  | "icon-size"
  | "icon-stroke"
  | "palette";
export type Evidence =
  | "browser-layout"
  | "fabric-props"
  | "native-estimate"
  | "accessibility-frame";
export interface DesignElement {
  readonly key: string;
  readonly name: string;
  readonly box: Box;
  readonly surfaceRatio?: number;
  readonly fillRatio?: number;
}
export interface ScaleUse extends DesignElement {
  readonly scale: Scale;
  readonly occurrences?: number;
  readonly inventoryOnly?: boolean;
  readonly value: number | string;
}
export interface DesignText extends DesignElement {
  readonly evidence: Evidence;
  readonly lines?: readonly string[];
  readonly full?: string | undefined;
  readonly visible?: string | undefined;
  readonly clip?: "clipped" | "ellipsised" | undefined;
  readonly row?: string | undefined;
  readonly siblings?: string | undefined;
  readonly reveal?: boolean;
  readonly font?: number;
  readonly contrast?: { readonly ratio: number; readonly minimum: number } | undefined;
  readonly disabledExplanation?: boolean;
  readonly prose?: boolean;
}
export interface DesignControl extends DesignElement {
  readonly evidence: Evidence;
  readonly enabled: boolean;
  readonly docked?: boolean;
  readonly focused?: boolean;
  readonly scrollable?: boolean;
}
export interface ColourUse extends DesignElement {
  readonly ink: string;
  readonly family: "danger" | "accent";
  readonly intent:
    | "danger"
    | "primary"
    | "selected"
    | "link"
    | "decoration"
    | "neutral"
    | "unknown";
}
export interface DesignFrame {
  readonly version: 1;
  readonly surface: "web" | "phone";
  readonly width: number;
  readonly height: number;
  readonly theme?: "light" | "dark";
  readonly fontScale?: number;
  readonly scroll?: readonly number[];
  readonly scales: readonly ScaleUse[];
  readonly tokens: Partial<Record<Scale, readonly (number | string)[]>>;
  readonly tokenNames?: Readonly<Record<string, readonly string[]>>;
  readonly text: readonly DesignText[];
  readonly controls: readonly DesignControl[];
  readonly colour: readonly ColourUse[];
  readonly safe?: Box;
  readonly keyboard?: Box | undefined;
  readonly regions: readonly DesignElement[];
  readonly skeleton?: readonly DesignElement[];
  readonly unavailable?: readonly string[];
  readonly geometryUnknown?: boolean;
  readonly contentWidth?: number;
}
export interface DesignFinding {
  readonly kind: string;
  readonly grade: "measured-fact" | "review-candidate";
  readonly detail: string;
  readonly elements: readonly DesignElement[];
  readonly weakerPose?: "before" | "after";
}
const round = (value: number) => Math.round(value * 100) / 100;
const units = (frame: DesignFrame) => (frame.surface === "web" ? "px" : "pt");
const emit = (
  kind: string,
  detail: string,
  elements: readonly DesignElement[],
  grade: DesignFinding["grade"] = "review-candidate",
): DesignFinding => ({
  kind,
  detail,
  grade,
  elements: elements.map(({ key, name, box }) => ({ key, name, box })),
});
const area = ([, , w, h]: Box) => Math.max(0, w) * Math.max(0, h);
const overlap = ([x, y, w, h]: Box, [u, v, s, t]: Box) =>
  Math.max(0, Math.min(x + w, u + s) - Math.max(x, u)) *
  Math.max(0, Math.min(y + h, v + t) - Math.max(y, v));
const loss = (a: Box, b: Box) => 1 - overlap(a, b) / Math.max(1, area(a));
const distance = (a: Box, b: Box) => Math.max(...a.map((value, i) => Math.abs(value - b[i]!)));
const unique = <T extends DesignElement>(elements: readonly T[]) => {
  const counts = new Map<string, number>();
  for (const el of elements) counts.set(el.key, (counts.get(el.key) ?? 0) + 1);
  return new Map(elements.filter((el) => counts.get(el.key) === 1).map((el) => [el.key, el]));
};
const textKey = (text: DesignText) => text.full?.normalize("NFC").replace(/\s+/gu, " ").trim();

export function screenDesign(frame: DesignFrame) {
  const findings: DesignFinding[] = [];
  const usage = new Map<string, { scale: Scale; value: string | number; count: number }>();
  const outliers = new Map<string, { sample: ScaleUse; count: number }>();
  for (const use of frame.scales) {
    const key = JSON.stringify([use.scale, use.value]);
    const bucket = usage.get(key) ?? { scale: use.scale, value: use.value, count: 0 };
    bucket.count += use.occurrences ?? 1;
    usage.set(key, bucket);
    if (use.inventoryOnly) continue;
    const expected = frame.tokens[use.scale];
    if (!expected?.length) continue;
    const match = expected.some((token) =>
      typeof token === "number" && typeof use.value === "number"
        ? Math.abs(token - use.value) <= (use.scale === "icon-stroke" ? 0.1 : 0.5)
        : token === use.value,
    );
    if (!match) {
      const outlier = outliers.get(key) ?? { sample: use, count: 0 };
      outlier.count++;
      outliers.set(key, outlier);
    }
  }
  for (const { sample, count } of outliers.values()) {
    findings.push(
      emit(
        "off-scale-" + sample.scale,
        `${sample.value} not in the supplied ${sample.scale} reference (${count} visible uses)`,
        [sample],
      ),
    );
  }
  for (const colour of frame.colour) {
    if (colour.intent === "unknown") continue;
    if (colour.family === "danger" && !["danger", "decoration"].includes(colour.intent))
      findings.push(
        emit("semantic-colour", `Danger colour ${colour.ink} on a ${colour.intent} element`, [
          colour,
        ]),
      );
    if (colour.family === "accent" && colour.intent === "neutral")
      findings.push(
        emit("semantic-colour", `Primary accent ${colour.ink} on a neutral element`, [colour]),
      );
  }

  const cuts = new Map<string, DesignText[]>();
  for (const text of frame.text) {
    if (text.prose && text.lines?.length) {
      const lines = text.lines.map((line) => line.trim()).filter(Boolean);
      const lengths = lines.map((line) => [...line].length);
      if (lengths.some((length) => length > 85))
        findings.push(
          emit(
            "body-line-length",
            `Longest line: ${Math.max(...lengths)} characters (review above 85)`,
            [text],
          ),
        );
      if (lines.length > 1 && Math.max(...lengths) >= 40) {
        for (const [edge, line] of [
          ["first", lines[0]!],
          ["last", lines.at(-1)!],
        ] as const) {
          if (/^[\p{Script=Latin}\p{N}]{1,12}[.!?,;:]?$/u.test(line))
            findings.push(
              emit(
                edge === "last" ? "body-widow" : "body-orphan",
                `One word on the ${edge} visible line of ${lines.length}`,
                [text],
              ),
            );
        }
      }
    }
    const visible = text.visible?.normalize("NFC").replace(/\s+/gu, " ").trim();
    if (text.clip === "ellipsised" && visible && text.row && text.siblings && text.full) {
      const key = JSON.stringify([text.siblings, visible]);
      const group = cuts.get(key) ?? [];
      group.push(text);
      cuts.set(key, group);
    }
    const contrast = text.contrast;
    if (text.disabledExplanation && contrast && contrast.ratio < contrast.minimum)
      findings.push(
        emit(
          "disabled-explanation-legibility",
          `Explanation: ${round(contrast.ratio)}:1 contrast; compare ${contrast.minimum}:1 for informative text`,
          [text],
        ),
      );
  }
  for (const group of cuts.values()) {
    if (new Set(group.map((item) => item.row)).size < 2 || new Set(group.map(textKey)).size < 2)
      continue;
    findings.push(
      emit(
        "truncation-collision",
        `${group.length} different sibling labels have the same visible fragment “${group[0]!.visible}”` +
          (group.every((item) => item.reveal)
            ? "; full labels have an explicit alternate reveal"
            : ""),
        group,
      ),
    );
  }

  const enabled = frame.controls.filter((control) => control.enabled);
  for (const control of enabled) {
    if (frame.safe && (control.docked || control.focused) && loss(control.box, frame.safe) > 0.15)
      findings.push(
        emit(
          "safe-area-intersection",
          `${round(100 * loss(control.box, frame.safe))}% outside measured safe bounds`,
          [control],
        ),
      );
    if (
      frame.keyboard &&
      (control.focused || control.docked) &&
      overlap(control.box, frame.keyboard) / area(control.box) > 0.15
    )
      findings.push(
        emit(
          "keyboard-obscured-control",
          `${round((100 * overlap(control.box, frame.keyboard)) / area(control.box))}% behind keyboard frame`,
          [control],
        ),
      );
  }
  const density = {
    grade: "measured-fact" as const,
    eligibleControls: enabled.length,
    sources: Object.fromEntries(
      [...new Set(enabled.map((c) => c.evidence))].map((evidence) => [
        evidence,
        enabled.filter((c) => c.evidence === evidence).length,
      ]),
    ),
    per100kSquareUnits: round((100000 * enabled.length) / (frame.width * frame.height)),
    unit: units(frame),
  };
  return { usage: [...usage.values()], outliers: [...outliers.values()], density, findings };
}

export const textSizeLadder = {
  web: ["100", "115", "130", "145", "160", "180", "200"],
  phone: ["XS", "S", "M", "L", "XL", "XXL", "XXXL", "AX1", "AX2", "AX3", "AX4", "AX5"],
} as const;

type ComparisonMode = "theme" | "skeleton" | "text-size";
export function compareDesign(
  mode: ComparisonMode,
  before: DesignFrame,
  after: DesignFrame,
  matches?: readonly { readonly before: string; readonly after: string }[],
) {
  if (before.geometryUnknown || after.geometryUnknown)
    return { unavailable: "A pose lacks absolute geometry", findings: [], measurements: [] };
  if (
    before.surface !== after.surface ||
    before.width !== after.width ||
    before.height !== after.height
  )
    return { unavailable: "Different surface or viewport", findings: [], measurements: [] };
  if (
    before.scroll &&
    after.scroll &&
    JSON.stringify(before.scroll) !== JSON.stringify(after.scroll)
  )
    return { unavailable: "Scroll positions differ", findings: [], measurements: [] };
  if (mode === "theme" && (before.theme !== "light" || after.theme !== "dark"))
    return { unavailable: "Need recorded light and dark poses", findings: [], measurements: [] };
  if (mode === "skeleton" && (!before.skeleton?.length || !matches?.length))
    return {
      unavailable: "Need explicit skeleton-to-ready region keys",
      findings: [],
      measurements: [],
    };
  if (
    mode !== "text-size" &&
    (before.fontScale !== after.fontScale || (mode === "skeleton" && before.theme !== after.theme))
  )
    return {
      unavailable: "Font scale or theme differs for this comparison",
      findings: [],
      measurements: [],
    };
  if (
    mode === "text-size" &&
    (before.fontScale == null ||
      after.fontScale == null ||
      before.theme !== after.theme ||
      after.fontScale <= before.fontScale)
  )
    return {
      unavailable: "Need a larger measured text-size pose in the same theme",
      findings: [],
      measurements: [],
    };

  const left = unique(
    mode === "skeleton" ? before.skeleton! : [...before.regions, ...before.controls],
  );
  const right = unique([...after.regions, ...after.controls]);
  const wanted = matches ?? [...left.keys()].map((key) => ({ before: key, after: key }));
  const gone = (target: string) =>
    ![...after.regions, ...after.controls].some((e) => e.key === target);
  const findings: DesignFinding[] = [];
  const unmatched: string[] = [];
  const measurements = wanted.flatMap((match) => {
    const a = left.get(match.before),
      b = right.get(match.after);
    if (!a || !b) {
      unmatched.push(`${match.before} → ${match.after}`);
      // Do not equate ambiguous ids, theme-specific selectors, or scrollable elements with disappearance.
      if (a && gone(match.after) && matches && mode !== "skeleton")
        findings.push(
          emit(
            mode === "theme" ? "theme-element-missing" : "text-size-element-missing",
            "Expected region absent from this pose's measured visible inventory",
            [a],
          ),
        );
      return [];
    }
    const common = overlap(a.box, b.box);
    const iou = common / (area(a.box) + area(b.box) - common);
    const delta = distance(a.box, b.box);
    if (mode === "skeleton" && iou < 0.75 && delta >= 8)
      findings.push(
        emit(
          "skeleton-layout-mismatch",
          `IoU ${round(iou)}; maximum edge/size delta ${round(delta)} ${units(before)}`,
          [a, b],
        ),
      );
    if (mode === "theme" && delta > 3)
      findings.push(
        emit(
          "theme-layout-shift",
          `Matched boxes differ by up to ${round(delta)} ${units(before)}`,
          [a, b],
        ),
      );
    if (
      mode === "theme" &&
      a.surfaceRatio !== undefined &&
      b.surfaceRatio !== undefined &&
      ((a.surfaceRatio >= 1.15 && b.surfaceRatio < 1.04) ||
        (b.surfaceRatio >= 1.15 && a.surfaceRatio < 1.04))
    )
      findings.push(
        emit(
          "theme-surface-contrast",
          `Boundary contrast light ${round(a.surfaceRatio)}:1 vs dark ${round(b.surfaceRatio)}:1`,
          [a, b],
        ),
      );
    if (
      mode === "theme" &&
      a.fillRatio !== undefined &&
      b.fillRatio !== undefined &&
      ((a.fillRatio >= 1.06 && b.fillRatio < 1.015) || (b.fillRatio >= 1.06 && a.fillRatio < 1.015))
    )
      findings.push(
        emit(
          "theme-fill-vanishes",
          `Surface fill vs page: light ${round(a.fillRatio)}:1; dark ${round(b.fillRatio)}:1 (does not imply border is invisible)`,
          [a, b],
        ),
      );
    return [{ before: a, after: b, iou: round(iou), delta: round(delta) }];
  });
  let textMatches = 0;
  const contrastComparisons: Array<{
    key: string;
    light: NonNullable<DesignText["contrast"]>;
    dark: NonNullable<DesignText["contrast"]>;
  }> = [];
  if (mode !== "skeleton") {
    const other = unique(after.text);
    for (const a of unique(before.text).values()) {
      const b = other.get(a.key);
      if (!b || !textKey(a) || textKey(a) !== textKey(b)) continue;
      textMatches++;
      if (mode === "theme" && a.contrast && b.contrast) {
        contrastComparisons.push({ key: a.key, light: a.contrast, dark: b.contrast });
        const low = (t: typeof a.contrast) => t.ratio < t.minimum;
        if (
          low(a.contrast) !== low(b.contrast) &&
          Math.abs(a.contrast.ratio - b.contrast.ratio) >= 0.5
        )
          findings.push({
            ...emit(
              "theme-contrast",
              `Light ${round(a.contrast.ratio)}:1 (min ${a.contrast.minimum}); dark ${round(b.contrast.ratio)}:1 (min ${b.contrast.minimum})`,
              [a, b],
            ),
            weakerPose: low(a.contrast) ? "before" : "after",
          });
      }
      if (mode === "text-size" && b.clip && !a.clip)
        findings.push(
          emit("text-size-layout-break", `New ${b.clip} text at scale ${after.fontScale}`, [a, b]),
        );
    }
    if (mode === "text-size") {
      if (
        before.contentWidth !== undefined &&
        after.contentWidth !== undefined &&
        before.contentWidth - before.width <= 2 &&
        after.contentWidth - after.width > 2
      ) {
        const overflow = after.contentWidth - after.width;
        findings.push(
          emit(
            "text-size-layout-break",
            `Document is ${round(overflow)} ${units(after)} wider than the viewport`,
            [{ key: "viewport", name: "Viewport", box: [0, 0, after.width, after.height] }],
          ),
        );
      }
      const beforeControls = unique(before.controls);
      const afterControls = unique(after.controls);
      for (const a of beforeControls.values()) {
        const b = afterControls.get(a.key);
        if (
          a.docked &&
          b?.docked &&
          b.enabled &&
          loss(b.box, after.safe ?? [0, 0, after.width, after.height]) > 0.15 &&
          loss(a.box, before.safe ?? [0, 0, before.width, before.height]) <= 0.15
        )
          findings.push(
            emit("text-size-layout-break", `Docked control clipped at scale ${after.fontScale}`, [
              a,
              b,
            ]),
          );
      }
    }
  }
  const incomplete =
    (measurements.length === 0 && textMatches === 0) ||
    (mode === "skeleton" && unmatched.length > 0);
  return {
    findings,
    measurements,
    unmatched,
    textMatches,
    contrastComparisons,
    ...(incomplete ? { unavailable: "Expected region keys unmeasurable or unmatched" } : {}),
  };
}
