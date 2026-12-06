// @effect-diagnostics nodeBuiltinImport:off - reads a capture run folder and the catalogue files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { checkOf, reviewChecks, scorecard, type ReviewedKit } from "../kit/web/review.ts";
import type {
  CatalogueEntry,
  KitFinding,
  MotionFile,
  Box,
  Role,
  Severity,
  Surface,
} from "../types.ts";
import type { CaptureEntry, CaptureManifest } from "../capture/manifest.ts";
import type { WebBrand, WebVariant, WitnessKind } from "../capture/web-variant.ts";
import { coveragePairs } from "../capture/coverage.ts";

export interface Overlays {
  readonly targets: ReadonlyArray<{
    readonly box: Box;
    readonly hit?: Box;
    readonly bad: boolean;
    readonly label: string;
  }>;
  readonly layers: ReadonlyArray<{ readonly box: Box; readonly label: string }>;
  readonly type: ReadonlyArray<{ readonly box: Box; readonly label: string }>;
  readonly spacing: ReadonlyArray<number>;
  readonly empty: ReadonlyArray<Box>;
  readonly findings: ReadonlyArray<{ readonly box: Box; readonly severity: Severity }>;
}

export interface Capture {
  readonly key: string;
  readonly scenario: string;
  readonly title: string;
  readonly screen: string;
  readonly state: string;
  readonly kind: string;
  readonly area?: string;
  readonly note?: string;
  readonly covers: ReadonlyArray<string>;
  readonly role: Role;
  readonly webVariant?: WebVariant;
  readonly webBrand?: WebBrand;
  readonly brandFindings?: ReadonlyArray<string>;
  readonly publicWeb?: boolean;
  readonly witnessKind?: WitnessKind;
  readonly expectedRules?: ReadonlyArray<string>;
  readonly ruleHits?: Readonly<Record<string, number>>;
  readonly surface: Surface;
  readonly theme: "light" | "dark";
  readonly size: string;
  /** Folder of the capture, relative to the run. */
  readonly dir: string;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly counts: Readonly<Record<Severity, number>>;
  readonly findings: ReadonlyArray<KitFinding & { readonly check: ReturnType<typeof checkOf> }>;
  readonly scorecard: ReturnType<typeof scorecard>;
  readonly groupOrder: ReadonlyArray<{ readonly axis: string; readonly order: string }>;
  readonly sentences: ReadonlyArray<string>;
  readonly overlays: Overlays;
  readonly motion: {
    readonly sentences: ReadonlyArray<string>;
    readonly filmstrip: ReadonlyArray<string>;
    readonly video: string | null;
  } | null;
  readonly kitMissing: boolean;
}

export interface Run {
  readonly dir: string;
  readonly commit: string;
  readonly capturedAt: string;
  readonly captures: ReadonlyArray<Capture>;
  readonly failed: CaptureManifest["failed"];
  readonly notInHostedWeb?: CaptureManifest["notInHostedWeb"];
  readonly rejected?: CaptureManifest["rejected"];
  readonly manifestCoverage?: CaptureManifest["coverage"];
}

const SIZE_ORDER = ["1440", "900", "390", "normal", "largest"];
const SURFACES: ReadonlyArray<Surface> = ["web", "desktop", "phone"];
const VARIANT = /^(web|desktop|phone)-(light|dark)-(.+)$/;

const readJson = (path: string): unknown => {
  try {
    return JSON.parse(NodeFS.readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
};

export const keyOf = (one: {
  scenario: string;
  surface: string;
  theme: string;
  size: string | number;
}) => `${one.scenario}/${one.surface}-${one.theme}-${one.size}`;

export const kindOf = (state: string) => state.split(":")[0]!.trim() || "unknown";

export { readCatalogue } from "../catalogue/index.ts";

/** The run's manifest, or the folders `<scenario>/<surface>-<theme>-<size>/shot.png` when it has none. */
export function readManifest(dir: string): CaptureManifest {
  const file = NodePath.join(dir, "manifest.json");
  if (NodeFS.existsSync(file)) {
    const raw = readJson(file) as Partial<CaptureManifest> | undefined;
    if (raw?.version !== 1 || !Array.isArray(raw.captures) || !Array.isArray(raw.failed))
      throw new Error(`${file}: expected a v1 capture manifest`);
    return raw as CaptureManifest;
  }
  if (!NodeFS.existsSync(dir)) throw new Error(`${dir} does not exist`);
  const captures: Array<CaptureEntry> = [];
  for (const scenario of NodeFS.readdirSync(dir).toSorted()) {
    const scenarioDir = NodePath.join(dir, scenario);
    if (!NodeFS.statSync(scenarioDir).isDirectory()) continue;
    for (const variant of NodeFS.readdirSync(scenarioDir).toSorted()) {
      const match = VARIANT.exec(variant);
      if (match === null || !NodeFS.existsSync(NodePath.join(scenarioDir, variant, "shot.png")))
        continue;
      const size = match[3] === "normal" || match[3] === "largest" ? match[3] : Number(match[3]);
      if (typeof size === "number" && (!Number.isSafeInteger(size) || size < 1)) continue;
      captures.push({
        scenario,
        title: titleCase(scenario),
        as: "owner",
        covers: [],
        surface: match[1] as Surface,
        theme: match[2] as "light" | "dark",
        size,
        shot: `${scenario}/${variant}/shot.png`,
        kit: `${scenario}/${variant}/kit.json`,
        kitSummary: { pending: true },
      });
    }
  }
  if (captures.length === 0)
    throw new Error(
      `${dir} has no manifest.json and no <scenario>/<surface>-<theme>-<size>/shot.png`,
    );
  return { version: 1, commit: NodePath.basename(dir), capturedAt: "", captures, failed: [] };
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

const listOf = (values: ReadonlyArray<string | number>, max = 6) =>
  values.length <= max
    ? values.join(", ")
    : `${values.slice(0, max).join(", ")} and ${values.length - max} more`;

const nearPairs = (values: ReadonlyArray<number>) => {
  const sorted = [...new Set(values)].toSorted((a, b) => a - b);
  const pairs: Array<[number, number]> = [];
  for (let at = 1; at < sorted.length; at++)
    if (sorted[at]! - sorted[at - 1]! <= 1) pairs.push([sorted[at - 1]!, sorted[at]!]);
  return pairs;
};

const describePairs = (pairs: ReadonlyArray<[number, number]>) =>
  pairs.length === 0
    ? ""
    : `; ${pairs.length === 1 ? "two are" : `${pairs.length} pairs are`} 1 px apart: ${pairs
        .map(([a, b]) => `${a} and ${b}`)
        .join(", ")}`;

type KitMetrics = Omit<ReviewedKit, "version" | "surface">;

const smallTarget = (box: Box) => box[2] < 44 || box[3] < 44;

/** What the kit measured, as sentences a person reads without the numbers' legend. */
export function describeKit(kit: KitMetrics): ReadonlyArray<string> {
  const lines: Array<string> = [];
  if (kit.type !== undefined && kit.type.length > 0) {
    const sizes = [...new Set(kit.type.map((one) => one.size))].toSorted((a, b) => a - b);
    const weights = [...new Set(kit.type.map((one) => one.weight))].toSorted((a, b) => a - b);
    const colours = new Set(kit.type.map((one) => one.color.toLowerCase()));
    lines.push(
      `${plural(sizes.length, "text size")} (${listOf(sizes)})${describePairs(nearPairs(sizes))}.`,
      `${plural(weights.length, "weight")} (${listOf(weights)}) and ${plural(colours.size, "text colour")}.`,
    );
  }
  const gaps = kit.spacing?.gaps ?? [];
  if (gaps.length > 0) {
    const values = gaps.map((one) => one.px);
    lines.push(
      `${plural(new Set(values).size, "distinct gap")} (${listOf([...new Set(values)].toSorted((a, b) => a - b))})${describePairs(nearPairs(values))}.`,
    );
  }
  const edges = kit.spacing?.leftEdges ?? [];
  if (edges.length > 0)
    lines.push(
      `${plural(edges.length, "left edge")}: ${listOf(edges.map((one) => one.px).toSorted((a, b) => a - b))}.`,
    );
  if (kit.targets !== undefined && kit.targets.length > 0) {
    const small = kit.targets.filter((one) => smallTarget(one.hit ?? one.box));
    const shrunk = kit.targets.filter(
      (one) => one.hit !== undefined && one.hit[2] * one.hit[3] < one.box[2] * one.box[3],
    );
    lines.push(
      small.length === 0
        ? `${plural(kit.targets.length, "touch target")}, all at least 44 pt.`
        : `${plural(kit.targets.length, "touch target")}; ${small.length} under 44 pt: ${listOf(
            small.map((one) => {
              const area = one.hit ?? one.box;
              return `${one.label} ${Math.round(area[2])}×${Math.round(area[3])}`;
            }),
            4,
          )}.`,
    );
    if (shrunk.length > 0)
      lines.push(
        `${plural(shrunk.length, "target")} ${shrunk.length === 1 ? "answers" : "answer"} on less than ${shrunk.length === 1 ? "its" : "their"} visible size: ${listOf(
          shrunk.map((one) => one.label),
          4,
        )}.`,
      );
  }
  if (kit.layers !== undefined && kit.layers.length > 0)
    lines.push(
      `${plural(kit.layers.length, "layer")} from back to front: ${listOf(
        kit.layers.map((one) => one.name),
        5,
      )}.`,
    );
  if (kit.bars !== undefined && kit.bars.count > 0)
    lines.push(
      `${plural(kit.bars.count, "bar")} ${kit.bars.count === 1 ? "takes" : "take"} ${Math.round(kit.bars.heightShare * 100)}% of the height.`,
    );
  if (kit.emptyRects !== undefined && kit.emptyRects.length > 0 && kit.viewport !== undefined) {
    const largest = kit.emptyRects.toSorted((a, b) => b[2] * b[3] - a[2] * a[3])[0]!;
    const share = (largest[2] * largest[3]) / (kit.viewport.width * kit.viewport.height);
    lines.push(
      `The largest empty area is ${Math.round(largest[2])}×${Math.round(largest[3])}, ${Math.round(share * 100)}% of the screen.`,
    );
  }
  const counted: ReadonlyArray<[number | undefined, string, string]> = [
    [kit.smallText, "text is", "texts are"],
    [kit.lowContrast, "text has", "texts have"],
    [kit.clipped, "text is", "texts are"],
    [kit.underSystemBars, "element sits", "elements sit"],
  ];
  const tails = [
    "under the readable size",
    "low contrast",
    "clipped or overflowing",
    "under the status bar or home indicator",
  ];
  counted.forEach(([count, one, many], at) => {
    if (count !== undefined && count > 0)
      lines.push(`${count.toLocaleString("en")} ${count === 1 ? one : many} ${tails[at]}.`);
  });
  return lines;
}

/** The kit's own findings; a kit that lists none gets them read off its numbers. */
export function findingsOf(kit: KitMetrics): ReadonlyArray<KitFinding> {
  if (kit.findings !== undefined) return kit.findings;
  const found: Array<KitFinding> = [];
  for (const target of kit.targets ?? [])
    if (smallTarget(target.hit ?? target.box))
      found.push({
        severity: "medium",
        kind: "target",
        message: `${target.label} is under 44 pt`,
        box: target.hit ?? target.box,
      });
  const add = (
    count: number | undefined,
    severity: Severity,
    kind: string,
    one: string,
    many: string,
  ) => {
    if (count !== undefined && count > 0)
      found.push({ severity, kind, message: `${count} ${count === 1 ? one : many}` });
  };
  add(kit.lowContrast, "high", "contrast", "text has low contrast", "texts have low contrast");
  add(
    kit.clipped,
    "high",
    "clipped",
    "text is clipped or overflowing",
    "texts are clipped or overflowing",
  );
  add(
    kit.underSystemBars,
    "high",
    "system-bars",
    "element sits under the status bar or home indicator",
    "elements sit under the status bar or home indicator",
  );
  add(
    kit.smallText,
    "medium",
    "small-text",
    "text is under the readable size",
    "texts are under the readable size",
  );
  const sizes = (kit.type ?? []).map((one) => one.size);
  for (const [a, b] of nearPairs(sizes))
    found.push({
      severity: "low",
      kind: "type",
      message: `Text sizes ${a} and ${b} are 1 px apart`,
    });
  return found;
}

const overlaysOf = (kit: KitMetrics, findings: ReadonlyArray<KitFinding>): Overlays => ({
  targets: (kit.targets ?? []).map((one) => ({
    box: one.box,
    ...(one.hit === undefined ? {} : { hit: one.hit }),
    bad: smallTarget(one.hit ?? one.box) || (one.problems?.length ?? 0) > 0,
    label: one.label,
  })),
  layers: (kit.layers ?? []).map((one, at) => ({ box: one.box, label: `${at + 1} ${one.name}` })),
  type: (kit.type ?? []).flatMap((one) =>
    (one.boxes ?? []).map((box) => ({ box, label: `${one.size}/${one.weight}` })),
  ),
  spacing: (kit.spacing?.leftEdges ?? []).map((one) => one.px),
  empty: kit.emptyRects ?? [],
  findings: findings.flatMap((one) =>
    (one.boxes ?? (one.box === undefined ? [] : [one.box])).map((box) => ({
      box,
      severity: one.severity,
    })),
  ),
});

const motionOf = (dir: string, relative: string): Capture["motion"] => {
  const motionDir = NodePath.join(dir, "motion");
  if (!NodeFS.existsSync(motionDir)) return null;
  const files = NodeFS.readdirSync(motionDir).toSorted();
  const motion = (readJson(NodePath.join(motionDir, "motion.json")) ?? {}) as MotionFile;
  const sentences = (motion.taps ?? []).map((tap) => {
    const parts = [
      `first response ${tap.firstResponseMs.toLocaleString("en")} ms`,
      `settled ${tap.settledMs.toLocaleString("en")} ms`,
    ];
    const stalled = tap.stalledFramesAtMs?.length ?? 0;
    if (stalled > 0) parts.push(`${plural(stalled, "stalled frame")}`);
    for (const late of tap.lateChanges ?? [])
      parts.push(
        `a late jump at ${late.fromMs.toLocaleString("en")} ms covering ${Math.round(late.areaPct)}% of the screen`,
      );
    return `Tap ${tap.tap}: ${parts.join(", ")}.`;
  });
  return {
    sentences,
    filmstrip: files
      .filter((name) => /\.(png|jpe?g|webp)$/i.test(name))
      .map((name) => `${relative}/motion/${name}`),
    video:
      files
        .filter((name) => /\.(mp4|webm|mov)$/i.test(name))
        .map((name) => `${relative}/motion/${name}`)[0] ?? null,
  };
};

const titleCase = (value: string) =>
  value.replaceAll(/[-_.]+/g, " ").replace(/^./, (first) => first.toUpperCase());

export function readRun(dir: string, catalogue: ReadonlyArray<CatalogueEntry>): Run {
  const manifest = readManifest(dir);
  const entries = new Map(catalogue.map((one) => [one.id, one]));
  const captures = manifest.captures.map((one): Capture => {
    const relative = NodePath.posix.dirname(one.shot);
    if (
      NodePath.posix.basename(one.shot) !== "shot.png" ||
      NodePath.isAbsolute(relative) ||
      relative.split(/[\\/]/).includes("..")
    )
      throw new Error(`Invalid shot path in the run: ${one.shot}`);
    const captureDir = NodePath.join(dir, relative);
    const kitPath = one.kit;
    if (NodePath.isAbsolute(kitPath) || kitPath.split(/[\\/]/).includes(".."))
      throw new Error(`Kit path leaves the run: ${kitPath}`);
    const raw = readJson(NodePath.join(dir, kitPath)) as Partial<ReviewedKit> | undefined;
    const kit: KitMetrics =
      raw?.version === 1 && raw.surface === one.surface ? raw : { pending: true };
    const findings = (one.note ? [] : findingsOf(kit)).map((f) => ({ ...f, check: checkOf(f) }));
    const covered = one.covers.map((id) => entries.get(id)).filter((entry) => entry !== undefined);
    const screen =
      one.screen ?? covered[0]?.screen ?? titleCase(one.scenario.split(".")[1] ?? one.scenario);
    const state = one.state ?? covered[0]?.state ?? one.scenario.split(".").at(-1) ?? "unknown";
    return {
      key: keyOf(one),
      scenario: one.scenario,
      title: one.title,
      screen,
      state,
      kind: kindOf(state),
      area: one.scenario.split(".")[0] ?? "Other",
      ...(one.note ? { note: one.note } : {}),
      covers: one.covers,
      role: one.as,
      ...(one.surface === "web"
        ? {
            webVariant: one.webVariant ?? manifest.webVariant ?? "full",
            webBrand: one.webBrand ?? manifest.webBrand ?? "t3-code",
          }
        : {}),
      ...(one.publicWeb ? { publicWeb: true } : {}),
      ...(one.brandFindings ? { brandFindings: one.brandFindings } : {}),
      ...(one.witnessKind ? { witnessKind: one.witnessKind } : {}),
      ...(one.expectedRules ? { expectedRules: one.expectedRules } : {}),
      ...(one.ruleHits ? { ruleHits: one.ruleHits } : {}),
      surface: one.surface,
      theme: one.theme,
      size: String(one.size),
      dir: relative,
      viewport: kit.viewport ?? null,
      counts: {
        high: findings.filter((finding) => finding.severity === "high").length,
        medium: findings.filter((finding) => finding.severity === "medium").length,
        low: findings.filter((finding) => finding.severity === "low").length,
      },
      findings,
      scorecard: one.note ? scorecard([]) : (raw?.scorecard ?? scorecard(findings)),
      groupOrder: (one.note ? [] : (raw?.review?.groups ?? [])).flatMap(({ axis, primaryOrder }) =>
        primaryOrder === "first" || primaryOrder === "last" || primaryOrder === "middle"
          ? [{ axis, order: primaryOrder }]
          : [],
      ),
      sentences: describeKit(kit),
      overlays: overlaysOf(kit, findings),
      motion: motionOf(captureDir, relative),
      kitMissing: kit.pending === true,
    };
  });
  const rank = (capture: Capture) =>
    [
      capture.screen.toLowerCase(),
      capture.scenario,
      String(SURFACES.indexOf(capture.surface)),
      capture.theme,
      String(SIZE_ORDER.indexOf(capture.size) + 10).padStart(3, "0") + capture.size,
    ].join("\u0000");
  return {
    dir,
    commit: manifest.commit.slice(0, 10),
    capturedAt: manifest.capturedAt,
    captures: captures.toSorted((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0)),
    failed: manifest.failed,
    notInHostedWeb: manifest.notInHostedWeb,
    rejected: manifest.rejected,
    manifestCoverage: manifest.coverage,
  };
}

export function coverageOf(
  catalogue: ReadonlyArray<CatalogueEntry>,
  captures: ReadonlyArray<
    Pick<
      Capture,
      | "covers"
      | "scenario"
      | "surface"
      | "role"
      | "publicWeb"
      | "witnessKind"
      | "expectedRules"
      | "ruleHits"
    >
  >,
  manifestCoverage?: CaptureManifest["coverage"],
) {
  const authored = new Map(manifestCoverage?.map((pair) => [`${pair.id}\t${pair.role}`, pair]));
  const rows = coveragePairs(
    catalogue,
    [],
    captures
      .filter((capture) => !capture.publicWeb)
      .map((capture) => ({ ...capture, as: capture.role })),
  ).map((row) => ({
    ...row,
    authored: authored.get(`${row.entry.id}\t${row.role}`)?.authored ?? row.authored,
    complete: authored.get(`${row.entry.id}\t${row.role}`)?.complete ?? row.complete,
  }));
  const screens = new Map<
    string,
    { screen: string; surface: Surface; entries: number; captured: number }
  >();
  for (const row of rows) {
    const id = `${row.entry.surface}\u0000${row.entry.screen}`;
    const one = screens.get(id) ?? {
      screen: row.entry.screen,
      surface: row.entry.surface,
      entries: 0,
      captured: 0,
    };
    screens.set(id, {
      ...one,
      entries: one.entries + 1,
      captured: one.captured + (row.complete > 0 ? 1 : 0),
    });
  }
  const known = new Set(catalogue.map((entry) => entry.id));
  const unknownCovers = [...new Set(captures.flatMap((capture) => capture.covers))].filter(
    (id) => !known.has(id),
  );
  return { rows, screens: [...screens.values()], unknownCovers };
}

export function scoreRun(captures: ReadonlyArray<Capture>) {
  const measured = captures.filter((c) => !c.kitMissing && !c.note);
  const screenKey = (capture: Capture) => JSON.stringify([capture.surface, capture.screen]);
  const screens = new Set(measured.map(screenKey)).size;
  const checks = (Object.keys(reviewChecks) as Array<keyof typeof reviewChecks>)
    .map((key) => {
      const flagged = measured.filter((c) => Object.values(c.scorecard[key]).some(Boolean));
      const counts = { high: 0, medium: 0, low: 0 };
      for (const c of flagged)
        for (const s of ["high", "medium", "low"] as const) counts[s] += c.scorecard[key][s];
      return {
        key,
        label: reviewChecks[key],
        screens: new Set(flagged.map(screenKey)).size,
        captures: flagged.length,
        counts,
      };
    })
    .toSorted((a, b) => b.screens - a.screens || b.captures - a.captures);
  const order = (["horizontal", "vertical"] as const).map((axis) => {
    const placement = {
      first: new Set<string>(),
      middle: new Set<string>(),
      last: new Set<string>(),
    };
    const counts = { first: 0, middle: 0, last: 0 };
    for (const capture of measured)
      for (const group of capture.groupOrder) {
        if (group.axis !== axis) continue;
        if (group.order === "first" || group.order === "middle" || group.order === "last") {
          counts[group.order]++;
          placement[group.order].add(screenKey(capture));
        }
      }
    return {
      axis,
      ...counts,
      firstScreens: placement.first.size,
      middleScreens: placement.middle.size,
      lastScreens: placement.last.size,
    };
  });
  return { screens, measured: measured.length, checks, order };
}
