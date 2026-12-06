import type { Box, KitFile, KitFinding, Severity } from "../../types.ts";

export const reviewChecks = {
  rows: "Rows",
  feedback: "Feedback",
  typeScale: "Type scale",
  fills: "Fills",
  groups: "Groups",
  size: "Too small",
  other: "Other checks",
} as const;
export type Check = keyof typeof reviewChecks;
export type ReviewFinding = KitFinding & { readonly check: Check };
export type Score = Record<Severity, number>;

const checks: ReadonlyArray<readonly [Check, RegExp]> = [
  ["rows", /^row-/],
  ["feedback", /feedback|focus/],
  ["typeScale", /type-size|type-scale|heading-hierarchy|input-zoom/],
  ["fills", /fill|concealed-effect/],
  ["groups", /^group-|button-heights|button-alignment|multiple-primary-buttons/],
  ["size", /^small-|hit-area|close-targets|crowded-targets/],
];
export const checkOf = (finding: KitFinding): Check =>
  checks.find(([, matches]) => matches.test(finding.kind))?.[0] ?? "other";
export const scorecard = (findings: ReadonlyArray<KitFinding>) =>
  Object.fromEntries(
    (Object.keys(reviewChecks) as Check[]).map((check) => {
      const counts: Score = { high: 0, medium: 0, low: 0 };
      for (const finding of findings) if (checkOf(finding) === check) counts[finding.severity]++;
      return [check, counts] as const;
    }),
  ) as Record<Check, Score>;

export interface ReviewElement {
  readonly name: string;
  readonly role: string;
  readonly box: Box;
  readonly center?: number;
  readonly baseline?: number;
  readonly capHeight?: number;
  readonly control?: boolean;
  readonly iconOnly?: boolean;
  readonly sizeExempt?: boolean;
  readonly primary?: boolean;
  readonly destructive?: boolean;
}
export interface ReviewText {
  readonly element: ReviewElement;
  readonly size: number;
  readonly baseSize: number;
  readonly weight: number | string;
  readonly color: string;
  readonly heading?: number;
  readonly scope?: string;
  readonly badge?: boolean;
}
export type Response =
  | "none"
  | "colour only"
  | "scale or motion"
  | "haptic"
  | "unknown"
  | "not applicable";
export interface Feedback {
  readonly element: ReviewElement;
  readonly pressed: Response;
  readonly hover: Response;
  readonly focusVisible: Response;
  readonly longPress: Response | null;
  readonly evidence: string;
  readonly inferred?: boolean;
}
export interface ReviewInput {
  readonly unit: "px" | "pt";
  readonly siblingSets: ReadonlyArray<{
    readonly parent: ReviewElement;
    readonly members: ReadonlyArray<ReviewElement>;
    readonly alignIntent?: string;
  }>;
  readonly groupSets?: ReviewInput["siblingSets"];
  readonly text: ReadonlyArray<ReviewText>;
  readonly scale: ReadonlyArray<number>;
  readonly controls: ReadonlyArray<ReviewElement>;
  readonly icons: ReadonlyArray<ReviewElement>;
  readonly feedback: ReadonlyArray<Feedback>;
  readonly touchLayout?: boolean;
  readonly zoomInputs?: ReadonlyArray<{ readonly element: ReviewElement; readonly size: number }>;
  readonly fills: ReadonlyArray<{
    readonly element: ReviewElement;
    readonly kind: "opaque-scroll-fill" | "square-corner-fill";
    readonly detail: string;
  }>;
}

export const elementName = (e: ReviewElement) => (e.name ? `“${e.name}” ${e.role}` : e.role);
const names = (elements: ReadonlyArray<ReviewElement>) => elements.map(elementName).join(", ");
const round = (n: number) => Math.round(n * 10) / 10;
const spread = (n: ReadonlyArray<number>) =>
  n.length < 2 ? 0 : round(Math.max(...n) - Math.min(...n));
const center = (e: ReviewElement) => e.center ?? e.box[1] + e.box[3] / 2;
const middleX = (e: ReviewElement) => e.box[0] + e.box[2] / 2;
const between = (a: ReviewElement, b: ReviewElement, axis: 0 | 1) =>
  b.box[axis] - a.box[axis] - a.box[axis + 2]!;

function lines(members: ReadonlyArray<ReviewElement>, axis: 0 | 1) {
  const groups: ReviewElement[][] = [];
  for (const item of members.toSorted((a, b) => a.box[axis] - b.box[axis])) {
    const cross = axis === 0 ? 1 : 0;
    const match = groups.find((g) => {
      const prev = g.at(-1)!;
      return (
        between(prev, item, axis) >= -1 &&
        g.every((one) => {
          const overlap =
            Math.min(one.box[cross] + one.box[cross + 2]!, item.box[cross] + item.box[cross + 2]!) -
            Math.max(one.box[cross], item.box[cross]);
          return overlap >= Math.min(one.box[cross + 2]!, item.box[cross + 2]!) * 0.35;
        })
      );
    });
    if (match) match.push(item);
    else groups.push([item]);
  }
  return groups.filter((group) => group.length > 1);
}

export function reviewScreen(input: ReviewInput) {
  const findings: ReviewFinding[] = [];
  const add = (
    check: Check,
    kind: string,
    severity: Severity,
    elements: ReadonlyArray<ReviewElement>,
    detail: string,
  ) =>
    findings.push({
      check,
      kind,
      severity,
      message: `${names(elements)}: ${detail}`,
      boxes: elements.map((e) => e.box),
    });
  const unit = input.unit;
  const rows = input.siblingSets.flatMap(({ parent, members, alignIntent }) =>
    lines(members, 0).map((row) => {
      const centers = spread(row.map(center));
      const baselines = row.flatMap((e) => (e.baseline == null ? [] : [e.baseline]));
      const baselineSpread = baselines.length === row.length ? spread(baselines) : null;
      const offset = Math.min(centers, baselineSpread ?? Infinity);
      const controls = row.filter((e) => e.control);
      const heightSpread = spread(controls.map((e) => e.box[3]));
      const alignedBy =
        centers <= 2
          ? "centre"
          : baselineSpread !== null && baselineSpread <= 2
            ? "baseline"
            : null;
      const verdict =
        offset > 2 ? `off by ${offset} ${unit}` : heightSpread > 2 ? "mixed heights" : "aligned";
      const comparable = row.every(
        (e) => e.control || e.baseline !== undefined || /^heading/.test(e.role),
      );
      const intentionalStart = /start|end/.test(alignIntent ?? "") && !row.every((e) => e.control);
      if (offset >= 4 && comparable && !intentionalStart)
        add(
          "rows",
          "row-alignment",
          "medium",
          row,
          `centres spread ${centers} ${unit}${baselineSpread === null ? "" : `; baselines spread ${baselineSpread} ${unit}`}`,
        );
      if (heightSpread > 2)
        add(
          "rows",
          "row-control-heights",
          "low",
          controls,
          `control height spread ${heightSpread} ${unit}`,
        );
      const optical = row.flatMap((e, i) =>
        !e.capHeight || !/^heading/.test(e.role)
          ? []
          : row
              .slice(Math.max(0, i - 1), i + 2)
              .filter((n) => n.iconOnly && n.control)
              .map((icon) => ({
                title: e,
                icon,
                capHeight: e.capHeight!,
                controlHeight: icon.box[3],
                centerOffset: round(Math.abs(center(e) - center(icon))),
              })),
      );
      for (const pair of optical)
        if (
          pair.controlHeight >= 2.8 * pair.capHeight &&
          pair.controlHeight >= 1.5 * pair.title.box[3] &&
          (pair.controlHeight >= 34 || pair.centerOffset >= 3)
        )
          add(
            "rows",
            "row-optical-height",
            "low",
            [pair.title, pair.icon],
            `title cap height ≈ ${pair.capHeight} ${unit}; control height ${round(pair.controlHeight)} ${unit}; centres ${pair.centerOffset} ${unit} apart`,
          );
      return {
        parent,
        members: row,
        centers,
        baselineSpread,
        heightSpread,
        alignedBy,
        optical,
        verdict,
      };
    }),
  );

  const sizes = [...new Set(input.text.map((t) => t.size))].toSorted((a, b) => a - b);
  const weights = [...new Set(input.text.map((t) => t.weight))].toSorted();
  const colors = [...new Set(input.text.map((t) => t.color))].toSorted();
  const near: Array<readonly [number, number]> = [];
  for (const [i, small] of sizes.entries()) {
    const big = sizes[i + 1];
    if (big === undefined || big - small > 1) continue;
    near.push([small, big]);
    const pair = [small, big].flatMap(
      (size) => input.text.find((t) => t.size === size)?.element ?? [],
    );
    add(
      "typeScale",
      "near-type-sizes",
      "low",
      pair,
      `${small} and ${big} ${unit} both in use (≤1 ${unit} apart)`,
    );
  }
  const offScale =
    input.scale.length === 0
      ? []
      : input.text.filter((t) => !input.scale.some((size) => Math.abs(size - t.baseSize) <= 0.1));
  for (const size of new Set(offScale.map((t) => t.baseSize))) {
    const examples = offScale.filter((t) => t.baseSize === size);
    add(
      "typeScale",
      "off-type-scale",
      "low",
      [examples[0]!.element],
      `${size} ${unit} outside the declared scale (${examples.length} visible uses)`,
    );
  }
  const scopes = new Map<string, Map<number, ReviewText>>();
  for (const t of input.text) {
    if (!t.heading) continue;
    const levels = scopes.get(t.scope ?? "") ?? new Map<number, ReviewText>();
    for (const level of levels.keys()) if (level >= t.heading) levels.delete(level);
    const upper = [...levels.values()].at(-1);
    if (upper && t.size >= upper.size)
      add(
        "typeScale",
        "heading-hierarchy",
        "medium",
        [upper.element, t.element],
        `level ${t.heading} uses ${t.size} ${unit}; level ${upper.heading} above it uses ${upper.size} ${unit}`,
      );
    levels.set(t.heading, t);
    scopes.set(t.scope ?? "", levels);
  }
  for (const { element, size } of input.zoomInputs ?? [])
    if (size < 16)
      add(
        "typeScale",
        "mobile-input-zoom",
        "medium",
        [element],
        `${size} px editable text can trigger browser zoom on iOS (minimum 16 px)`,
      );

  for (const state of input.feedback) {
    const inferred = state.inferred === true;
    if (
      state.pressed === "none" &&
      (state.hover === "none" || state.hover === "not applicable") &&
      (state.focusVisible === "none" || state.focusVisible === "not applicable")
    )
      add(
        "feedback",
        "no-interaction-feedback",
        "medium",
        [state.element],
        `no visible feedback ${inferred ? "indicated" : "in tested states"}; ${state.evidence}`,
      );
    else if (
      (input.unit === "pt" || input.touchLayout) &&
      state.pressed === "none" &&
      /^(button|tab|link|switch|checkbox|control)$/.test(state.element.role)
    )
      add(
        "feedback",
        "no-press-feedback",
        "low",
        [state.element],
        `${inferred ? "no immediate pressed-state change indicated" : "no immediate pressed-state change"}; hover or focus is separate. ${state.evidence}`,
      );
    if (state.longPress === "none")
      add(
        "feedback",
        "no-long-press-feedback",
        "low",
        [state.element],
        `long-press target ${inferred ? "with no distinct press feedback indicated" : "without distinct press feedback"}; ${state.evidence}`,
      );
  }

  const groups = (input.groupSets ?? input.siblingSets).flatMap(({ parent, members }) => {
    const actions = members.filter((e) => e.control);
    const horizontal = lines(actions, 0);
    const vertical = lines(actions, 1);
    return (
      [
        ["horizontal", horizontal],
        ["vertical", vertical],
      ] as const
    ).flatMap(([axis, lists]) =>
      lists.flatMap((list) => {
        const segments: ReviewElement[][] = [[]];
        for (const e of list) {
          const previous = segments.at(-1)!.at(-1);
          if (previous && between(previous, e, axis === "horizontal" ? 0 : 1) > 40)
            segments.push([]);
          segments.at(-1)!.push(e);
        }
        return segments
          .filter((g) => g.length > 1)
          .map((group) => {
            const primary = group.flatMap((e, i) => (e.primary ? [i] : []));
            const primaryOrder =
              primary.length > 1
                ? "multiple"
                : !primary.length
                  ? "none"
                  : primary[0] === 0
                    ? "first"
                    : primary[0] === group.length - 1
                      ? "last"
                      : "middle";
            const heights = spread(group.map((e) => e.box[3]));
            const widths = spread(group.map((e) => e.box[2]));
            if (primaryOrder === "middle")
              add(
                "groups",
                "group-primary-order",
                "low",
                group,
                "primary action is in the middle of the group",
              );
            if (heights > 2)
              add(
                "groups",
                "group-mixed-heights",
                "low",
                group,
                `action heights spread ${heights} ${unit}`,
              );
            if (
              axis === "vertical" &&
              widths > 4 &&
              Math.min(
                spread(group.map(middleX)),
                spread(group.map((e) => e.box[0])),
                spread(group.map((e) => e.box[0] + e.box[2])),
              ) <= 4
            )
              add(
                "groups",
                "group-stack-widths",
                "low",
                group,
                `stacked actions differ in width by ${widths} ${unit}`,
              );
            for (let i = 1; i < group.length; i++) {
              const a = group[i - 1]!,
                b = group[i]!;
              const distance = round(between(a, b, axis === "horizontal" ? 0 : 1));
              if (((a.destructive && b.primary) || (a.primary && b.destructive)) && distance < 8)
                add(
                  "groups",
                  "group-destructive-gap",
                  "high",
                  [a, b],
                  `destructive and primary actions are only ${distance} ${unit} apart`,
                );
            }
            return {
              parent,
              axis,
              members: group,
              primaryOrder,
              heightSpread: heights,
              widthSpread: widths,
            };
          });
      }),
    );
  });
  const primaries = input.controls.filter((e) => e.primary);
  if (primaries.length > 1)
    add(
      "groups",
      "group-multiple-primaries",
      "medium",
      primaries,
      `${primaries.length} visible primary-styled controls`,
    );

  for (const t of input.text) {
    if (t.badge && t.size < 11)
      add(
        "size",
        "small-badge",
        "medium",
        [t.element],
        `${t.size} ${unit} badge or counter text (minimum 11)`,
      );
    else if (t.size < 11)
      add(
        "size",
        "small-visible-text",
        "medium",
        [t.element],
        `${t.size} ${unit} text (minimum 11)`,
      );
  }
  for (const e of input.icons)
    if (Math.min(e.box[2], e.box[3]) < 15.75)
      add(
        "size",
        "small-icon",
        "low",
        [e],
        `${round(e.box[2])}×${round(e.box[3])} ${unit} icon (minimum 16)`,
      );
  for (const e of input.controls)
    if (!e.sizeExempt && Math.min(e.box[2], e.box[3]) < 27.75)
      add(
        "size",
        "small-visible-control",
        "medium",
        [e],
        `${round(e.box[2])}×${round(e.box[3])} ${unit} visible control (minimum 28, independent of hit area)`,
      );
  for (const f of input.fills) add("fills", f.kind, "low", [f.element], f.detail);
  return {
    rows,
    typeScale: {
      sizes,
      weights,
      colors,
      counts: { sizes: sizes.length, weights: weights.length, colors: colors.length },
      declared: input.scale,
      near,
      offScale,
    },
    feedback: input.feedback,
    groups,
    findings,
  };
}

export type ScreenReview = Omit<ReturnType<typeof reviewScreen>, "findings">;
export type ReviewedKit = KitFile & {
  readonly design?: import("./design.ts").DesignFrame;
  readonly review?: ScreenReview;
  readonly scorecard?: ReturnType<typeof scorecard>;
};
