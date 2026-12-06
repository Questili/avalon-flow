// @effect-diagnostics nodeBuiltinImport:off - reads a capture run folder and the catalogue files.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type {
  CatalogueEntry,
  KitFile,
  KitFinding,
  MotionFile,
  Rect,
  Role,
  RunCapture,
  RunFailure,
  RunManifest,
  Severity,
  Surface,
} from "./types.local.ts";

export interface Overlays {
  readonly targets: ReadonlyArray<{
    readonly box: Rect;
    readonly hit?: Rect;
    readonly bad: boolean;
    readonly label: string;
  }>;
  readonly layers: ReadonlyArray<{ readonly box: Rect; readonly label: string }>;
  readonly type: ReadonlyArray<{ readonly box: Rect; readonly label: string }>;
  readonly spacing: ReadonlyArray<number>;
  readonly empty: ReadonlyArray<Rect>;
  readonly findings: ReadonlyArray<{ readonly box: Rect; readonly severity: Severity }>;
}

export interface Capture {
  readonly key: string;
  readonly scenario: string;
  readonly title: string;
  readonly screen: string;
  readonly state: string;
  readonly kind: string;
  readonly covers: ReadonlyArray<string>;
  readonly role: Role;
  readonly surface: Surface;
  readonly theme: "light" | "dark";
  readonly size: string;
  /** Folder of the capture, relative to the run. */
  readonly dir: string;
  readonly viewport: { readonly width: number; readonly height: number } | null;
  readonly counts: Readonly<Record<Severity, number>>;
  readonly findings: ReadonlyArray<KitFinding>;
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
  readonly failed: ReadonlyArray<RunFailure>;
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

export const keyOf = (one: { scenario: string; surface: string; theme: string; size: string }) =>
  `${one.scenario}/${one.surface}-${one.theme}-${one.size}`;

export const kindOf = (state: string) => state.split(":")[0]!.trim() || "unknown";

/** Catalogue entries from `web.json` and `phone.json` in each folder given; an array or `{ entries }`. */
export function readCatalogue(dirs: ReadonlyArray<string>): ReadonlyArray<CatalogueEntry> {
  const byId = new Map<string, CatalogueEntry>();
  for (const dir of dirs)
    for (const name of ["web.json", "phone.json"]) {
      const raw = readJson(NodePath.join(dir, name));
      const list = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { entries?: unknown } | undefined)?.entries)
          ? (raw as { entries: Array<unknown> }).entries
          : [];
      for (const one of list as Array<Partial<CatalogueEntry>>)
        if (typeof one?.id === "string" && !byId.has(one.id))
          byId.set(one.id, {
            id: one.id,
            surface: one.surface ?? (name === "phone.json" ? "phone" : "web"),
            screen: one.screen ?? one.id,
            reach: one.reach ?? "",
            state: one.state ?? "unknown",
            roles: one.roles ?? [],
            source: one.source ?? "",
            cause: one.cause ?? "",
            ...(one.scenario === undefined ? {} : { scenario: one.scenario }),
          });
    }
  return [...byId.values()];
}

/** The run's manifest, or the folders `<scenario>/<surface>-<theme>-<size>/shot.png` when it has none. */
export function readManifest(dir: string): RunManifest {
  const raw = readJson(NodePath.join(dir, "manifest.json")) as Partial<RunManifest> | undefined;
  if (raw !== undefined && Array.isArray(raw.captures)) return raw as RunManifest;
  if (!NodeFS.existsSync(dir)) throw new Error(`${dir} does not exist`);
  const captures: Array<RunCapture> = [];
  for (const scenario of NodeFS.readdirSync(dir).toSorted()) {
    const scenarioDir = NodePath.join(dir, scenario);
    if (!NodeFS.statSync(scenarioDir).isDirectory()) continue;
    for (const variant of NodeFS.readdirSync(scenarioDir).toSorted()) {
      const match = VARIANT.exec(variant);
      if (match === null || !NodeFS.existsSync(NodePath.join(scenarioDir, variant, "shot.png")))
        continue;
      captures.push({
        scenario,
        surface: match[1] as Surface,
        theme: match[2] as "light" | "dark",
        size: match[3]!,
      });
    }
  }
  if (captures.length === 0)
    throw new Error(
      `${dir} has no manifest.json and no <scenario>/<surface>-<theme>-<size>/shot.png`,
    );
  return { captures, failed: [] };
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

const smallTarget = (box: Rect) => box[2] < 44 || box[3] < 44;

/** What the kit measured, as sentences a person reads without the numbers' legend. */
export function describeKit(kit: KitFile): ReadonlyArray<string> {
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
export function findingsOf(kit: KitFile): ReadonlyArray<KitFinding> {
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

const overlaysOf = (kit: KitFile, findings: ReadonlyArray<KitFinding>): Overlays => ({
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
    one.box === undefined ? [] : [{ box: one.box, severity: one.severity }],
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
    const relative = one.dir ?? `${one.scenario}/${one.surface}-${one.theme}-${one.size}`;
    const captureDir = NodePath.join(dir, relative);
    const raw = readJson(NodePath.join(captureDir, "kit.json")) as KitFile | undefined;
    const kit = raw ?? {};
    const findings = findingsOf(kit);
    const covered = (one.covers ?? [])
      .map((id) => entries.get(id))
      .filter((entry) => entry !== undefined);
    const screen =
      one.screen ?? covered[0]?.screen ?? titleCase(one.scenario.split(".")[1] ?? one.scenario);
    const state = one.state ?? covered[0]?.state ?? one.scenario.split(".").at(-1) ?? "unknown";
    return {
      key: keyOf(one),
      scenario: one.scenario,
      title: one.title ?? titleCase(one.scenario),
      screen,
      state,
      kind: kindOf(state),
      covers: one.covers ?? [],
      role: one.as ?? "owner",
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
      sentences: describeKit(kit),
      overlays: overlaysOf(kit, findings),
      motion: motionOf(captureDir, relative),
      kitMissing: raw === undefined,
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
    commit: manifest.shortCommit ?? manifest.commit?.slice(0, 10) ?? NodePath.basename(dir),
    capturedAt: manifest.capturedAt ?? "",
    captures: captures.toSorted((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0)),
    failed: manifest.failed ?? [],
  };
}

export interface CoverageRow {
  readonly entry: CatalogueEntry;
  readonly captures: number;
  readonly scenarios: ReadonlyArray<string>;
}

export function coverageOf(
  catalogue: ReadonlyArray<CatalogueEntry>,
  captures: ReadonlyArray<Capture>,
) {
  const byEntry = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const capture of captures)
    for (const id of capture.covers) {
      byEntry.set(id, (byEntry.get(id) ?? new Set()).add(capture.scenario));
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  const rows: ReadonlyArray<CoverageRow> = catalogue.map((entry) => ({
    entry,
    captures: counts.get(entry.id) ?? 0,
    scenarios: [...(byEntry.get(entry.id) ?? [])],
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
      captured: one.captured + (row.captures > 0 ? 1 : 0),
    });
  }
  const known = new Set(catalogue.map((entry) => entry.id));
  const unknownCovers = [...new Set(captures.flatMap((capture) => capture.covers))].filter(
    (id) => !known.has(id),
  );
  return { rows, screens: [...screens.values()], unknownCovers };
}
