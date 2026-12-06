// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- offline report over explicitly supplied captures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import sharp from "sharp";
import { hostAudit } from "../../capture/host-audit.ts";
import { ensureOutsideProtected } from "../../capture/manifest.ts";
import type { Box } from "../../types.ts";
import { phoneKitFile, type PhoneMeasurement } from "../phone/wire.ts";
import {
  compareDesign,
  screenDesign,
  textSizeLadder,
  type DesignFrame,
  type DesignFinding,
  type ScaleUse,
} from "./design.ts";
import { calibrationFor, designCheckKinds, reviewerFindings } from "./design-policy.ts";
import { markedPng } from "./overlay.ts";
import type { ReviewedKit } from "./review.ts";

type Pair = {
  readonly id: string;
  readonly before: string;
  readonly after: string;
  readonly regions?: readonly { readonly before: string; readonly after: string }[];
};
type Ladder = {
  readonly id: string;
  readonly surface: "web" | "phone";
  readonly poses: Readonly<Record<string, string>>;
};
type Plan = {
  readonly theme?: readonly Pair[];
  readonly skeleton?: readonly Pair[];
  readonly ladders?: readonly Ladder[];
};
const emptyPlan: Plan = {};
const round = (value: number) => Math.round(value * 100) / 100;

function legacy(kit: ReviewedKit): DesignFrame | undefined {
  if (!kit.viewport || !["web", "phone"].includes(kit.surface) || kit.pending) return undefined;
  const { width, height } = kit.viewport;
  const scale: ScaleUse[] = [];
  for (const item of kit.type ?? []) {
    scale.push({
      scale: "type",
      value: item.size,
      name: "Recorded type",
      box: item.boxes?.[0] ?? [0, 0, 0, 0],
      key: "legacy-type",
      occurrences: item.count,
    });
    if (item.weight !== undefined)
      scale.push({
        scale: "weight",
        value: item.weight,
        name: "Recorded weight",
        box: item.boxes?.[0] ?? [0, 0, 0, 0],
        key: "legacy-weight",
        occurrences: item.count,
      });
    if (item.color !== "unknown")
      scale.push({
        scale: "palette",
        value: item.color,
        name: "Recorded ink",
        box: item.boxes?.[0] ?? [0, 0, 0, 0],
        key: "legacy-ink",
        occurrences: item.count,
      });
  }
  for (const item of kit.spacing?.gaps ?? [])
    scale.push({
      scale: "gap",
      value: item.px,
      name: "Recorded gap",
      box: [0, 0, 0, 0],
      key: "legacy-gap",
      occurrences: item.count,
    });
  for (const item of kit.layers ?? []) {
    if (item.fill)
      scale.push({
        scale: "palette",
        value: item.fill,
        name: item.name,
        box: item.box,
        key: "legacy-fill",
      });
    if (item.shadow && item.shadow !== "none")
      scale.push({
        scale: "elevation",
        value: item.shadow,
        name: item.name,
        box: item.box,
        key: "legacy-shadow",
      });
  }
  return {
    version: 1,
    surface: kit.surface === "phone" ? "phone" : "web",
    width,
    height,
    scales: scale,
    tokens: {},
    regions: [],
    text: [],
    colour: [],
    controls: (kit.targets ?? []).map(({ label, box, hit }, i) => ({
      key: "legacy:" + i,
      name: label,
      box,
      enabled: true,
      evidence:
        kit.surface === "web" ? "browser-layout" : hit ? "fabric-props" : "accessibility-frame",
    })),
    unavailable: [
      "Legacy kit: partial census only. No paired judgments, native line layout, or token-proven outliers.",
    ],
  };
}

async function list(root: string) {
  const paths: string[] = [];
  async function walk(dir: string) {
    for (const file of await NodeFSP.readdir(dir, { withFileTypes: true })) {
      if (file.isSymbolicLink()) continue;
      const path = NodePath.join(dir, file.name);
      if (file.isDirectory()) await walk(path);
      else if (file.name === "kit.json" || file.name === "phone-measurement.json") paths.push(path);
    }
  }
  await walk(root);
  return paths.sort();
}

const frameKey = (root: string, file: string) =>
  NodePath.relative(root, NodePath.dirname(file)).split(NodePath.sep).join("/");

function compareTypeLadder(ladder: Ladder, frames: ReadonlyMap<string, DesignFrame>) {
  const expected = textSizeLadder[ladder.surface];
  const missing = expected.filter(
    (label) => !ladder.poses[label] || !frames.get(ladder.poses[label]),
  );
  const invalid: string[] = [];
  const poses = expected.flatMap((label) => {
    const path = ladder.poses[label];
    const frame = path ? frames.get(path) : undefined;
    if (!frame) return [];
    if (frame.surface !== ladder.surface || frame.fontScale == null) {
      invalid.push(label + ": wrong surface or missing fontScale");
      return [];
    }
    if (ladder.surface === "web" && Math.abs(frame.fontScale - Number(label) / 100) > 0.015) {
      invalid.push(label + ": measured root size differs from requested step");
      return [];
    }
    return [{ label, path, frame }];
  });
  const comparisons = poses.slice(1).map(({ label, frame, path }, i) => {
    const prior = poses[i]!;
    return {
      from: prior.label,
      to: label,
      before: prior.path,
      after: path,
      ...compareDesign("text-size", prior.frame, frame),
    };
  });
  return {
    id: ladder.id,
    surface: ladder.surface,
    expected,
    missing,
    invalid,
    measured: poses.map(({ label, frame, path }) => ({ label, path, scale: frame.fontScale })),
    complete:
      missing.length === 0 &&
      invalid.length === 0 &&
      comparisons.every((pair) => !pair.unavailable),
    comparisons,
  };
}

async function skeletonOverlay(
  root: string,
  out: string,
  index: number,
  pair: Pair,
  before: DesignFrame,
  joined: ReturnType<typeof compareDesign>,
) {
  if (joined.measurements.length === 0) return;
  const get = async (pose: string) => {
    const path = NodePath.resolve(root, pose, "shot.png");
    if (!path.startsWith(root + NodePath.sep)) throw new Error("Pose must be inside run root");
    const original = await NodeFSP.readFile(path);
    return sharp(original).resize(before.width, before.height).png().toBuffer();
  };
  const bg = await get(pair.before);
  const ready = await get(pair.after);
  const alpha = await sharp(ready).ensureAlpha().raw().toBuffer();
  for (let i = 3; i < alpha.length; i += 4) alpha[i] = 128;
  const mixed = await sharp(bg)
    .composite([{ input: alpha, raw: { width: before.width, height: before.height, channels: 4 } }])
    .png()
    .toBuffer();
  const rect = ([x, y, width, height]: Box) => ({ x, y, width, height });
  const image = await markedPng(
    mixed,
    before.width,
    before.height,
    joined.measurements.flatMap(({ before, after }, i) => [
      { rect: rect(before.box), color: "#a72433", dashed: true, label: "L" + (i + 1) },
      { rect: rect(after.box), color: "#147d7e", label: "R" + (i + 1) },
    ]),
  );
  await (
    await hostAudit()
  )(image);
  await NodeFSP.writeFile(NodePath.join(out, `skeleton-${index + 1}.png`), image, { flag: "wx" });
}

export async function runDesignReport(
  root: string,
  out: string,
  plan: Plan = emptyPlan,
  overlays = false,
  allChecks = false,
) {
  root = await NodeFSP.realpath(root);
  await ensureOutsideProtected(root);
  out = NodePath.resolve(out);
  await ensureOutsideProtected(out);
  const frames = new Map<string, DesignFrame>();
  const kits = new Map<string, ReviewedKit>();
  const unavailable: { path: string; reason: string }[] = [];
  for (const file of await list(root)) {
    const path = frameKey(root, file);
    const decoded = JSON.parse(await NodeFSP.readFile(file, "utf8")) as
      | ReviewedKit
      | (PhoneMeasurement & { design?: DesignFrame });
    const raw: ReviewedKit =
      "viewportPoints" in decoded
        ? { ...phoneKitFile(decoded), ...(decoded.design ? { design: decoded.design } : {}) }
        : decoded;
    const frame = raw.design ?? legacy(raw);
    if (!frame) unavailable.push({ path, reason: "No complete kit" });
    if (frame && (raw.design || !frames.has(path))) frames.set(path, frame);
    if (!kits.has(path) || NodePath.basename(file) === "kit.json") kits.set(path, raw);
  }
  const runScales = new Map<
    string,
    {
      surface: string;
      theme: string;
      fontScale: number | null;
      scale: string;
      value: string | number;
      occurrences: number;
      screens: number;
    }
  >();
  const screens = [...frames].map(([path, frame]) => {
    const result = screenDesign(frame);
    for (const { scale, value, count } of result.usage) {
      const group = {
        surface: frame.surface,
        theme: frame.theme ?? "unknown",
        fontScale: frame.fontScale ?? null,
        scale,
        value,
      };
      const key = JSON.stringify(group);
      const prior = runScales.get(key) ?? { ...group, occurrences: 0, screens: 0 };
      prior.occurrences += count;
      prior.screens++;
      runScales.set(key, prior);
    }
    return {
      path,
      surface: frame.surface,
      theme: frame.theme,
      ...result,
      findings: [
        ...result.findings,
        ...(kits.get(path)?.findings ?? []).map(({ kind, message, boxes, box }, i) => ({
          kind,
          detail: message,
          grade: "review-candidate" as const,
          elements: (boxes ?? (box ? [box] : [])).map((box, index) => ({
            key: `kit:${i}:${index}`,
            name: message.split(": ")[0]!,
            box,
          })),
        })),
      ],
      tokenReference: frame.tokens,
      tokenNames: frame.tokenNames,
      unavailable: frame.unavailable,
    };
  });
  const comparisons = [];
  await NodeFSP.mkdir(out, { recursive: true });
  for (const [mode, pairs] of [
    ["theme", plan.theme ?? []],
    ["skeleton", plan.skeleton ?? []],
  ] as const) {
    for (const [i, pair] of pairs.entries()) {
      const before = frames.get(pair.before),
        after = frames.get(pair.after);
      const same = pair.before === pair.after;
      const result =
        before && after && !same
          ? compareDesign(mode, before, after, pair.regions)
          : {
              unavailable: same ? "The two poses are identical" : "Missing measured pose",
              findings: [],
              measurements: [],
            };
      if (mode === "skeleton" && overlays && before)
        await skeletonOverlay(root, out, i, pair, before, result);
      comparisons.push({ mode, ...pair, ...result });
    }
  }
  const ladders = (plan.ladders ?? []).map((ladder) => compareTypeLadder(ladder, frames));
  const paths = new Set(screens.map(({ path }) => path));
  const pairsByPose = new Map<string, DesignFinding[]>();
  for (const pair of [...comparisons, ...ladders.flatMap((ladder) => ladder.comparisons)]) {
    if (pair.unavailable || !pair.after || !paths.has(pair.after)) continue;
    for (const finding of pair.findings) {
      const first = finding.weakerPose === "before" || finding.kind.endsWith("-missing");
      const pose = first ? pair.before : pair.after;
      const control = first ? pair.after : pair.before;
      // Compare frames retain both boxes. The reviewer image uses only the box from its own pose.
      const mark = first ? finding.elements[0] : finding.elements.at(-1);
      if (!pose || !paths.has(pose) || !mark) continue;
      const findings = pairsByPose.get(pose) ?? [];
      findings.push({
        ...finding,
        detail: `${finding.detail} (compared with ${control})`,
        elements: [mark],
      });
      pairsByPose.set(pose, findings);
    }
  }
  const audit = overlays ? await hostAudit() : undefined;
  const reviewed: Array<
    Omit<(typeof screens)[number], "findings"> & {
      candidates: DesignFinding[];
      findings: ReturnType<typeof reviewerFindings>;
      overlay?: string | undefined;
      overlayUnavailable?: string | undefined;
    }
  > = [];
  for (const screen of screens) {
    const candidates = [...screen.findings, ...(pairsByPose.get(screen.path) ?? [])];
    const ranked = reviewerFindings(screen.surface, candidates, allChecks);
    let overlay: string | undefined;
    let overlayUnavailable: string | undefined;
    if (audit) {
      const original = NodePath.join(root, screen.path, "shot.png");
      const image = await NodeFSP.readFile(original).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      });
      const frame = frames.get(screen.path)!;
      if (image) {
        const basename = `findings-${reviewed.length + 1}.png`;
        const background = await sharp(image).resize(frame.width, frame.height).png().toBuffer();
        const annotated = await markedPng(
          background,
          frame.width,
          frame.height,
          ranked.flatMap(({ number, elements }) =>
            elements.slice(0, 3).map(({ box: [x, y, width, height] }, i) => ({
              rect: { x, y, width, height },
              color: "#a72433",
              ...(i === 0 ? { label: String(number) } : { dashed: true }),
            })),
          ),
          true,
        );
        await audit(annotated);
        await NodeFSP.writeFile(NodePath.join(out, basename), annotated, { flag: "wx" });
        overlay = basename;
      } else overlayUnavailable = "No shot.png in this pose";
    }
    reviewed.push({ ...screen, candidates, findings: ranked, overlay, overlayUnavailable });
  }
  const checks = new Map<
    string,
    ReturnType<typeof calibrationFor> & { surface: string; check: string; emitted: number }
  >();
  for (const screen of reviewed)
    for (const { kind } of screen.candidates) {
      const key = `${screen.surface}:${kind}`;
      const tally = checks.get(key) ?? {
        surface: screen.surface,
        check: kind,
        emitted: 0,
        ...calibrationFor(screen.surface, kind),
      };
      tally.emitted++;
      checks.set(key, tally);
    }
  for (const surface of new Set(reviewed.map((screen) => screen.surface))) {
    for (const check of designCheckKinds) {
      const key = `${surface}:${check}`;
      if (!checks.has(key))
        checks.set(key, { surface, check, emitted: 0, ...calibrationFor(surface, check) });
    }
  }
  const report = {
    version: 1,
    screens: reviewed,
    unavailable,
    scales: [...runScales.values()],
    checks: [...checks.values()],
    comparisons,
    ladders,
    densityBoundary:
      "Control inventory per 100,000 square CSS pixels or points; different sources are not interchangeable.",
  };
  const cell = (input: string | number) =>
    String(input).replaceAll("|", "&#124;").replace(/\s+/g, " ");
  const census = new Map<string, Set<string | number>>();
  for (const use of report.scales) {
    const key = [use.surface, use.theme, use.fontScale ?? "unknown", use.scale].join(" | ");
    const values = census.get(key) ?? new Set();
    values.add(use.value);
    census.set(key, values);
  }
  const markdown = [
    "# Design review",
    `Ranks at most ten candidates per pose. ${allChecks ? "Includes opt-in checks." : "Only checks with at least ten judged product flags and at least 70% useful are shown by default."}`,
    "No ranked finding does not mean the screen passed a design review.",
    "## Scale census",
    "| Surface | Theme | Text scale | Measure | Distinct values | Values |",
    "|---|---|---:|---|---:|---|",
    ...[...census]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([key, values]) => `| ${key} | ${values.size} | ${[...values].map(cell).join(", ")} |`),
    "## Checks",
    "| Surface | Check | Candidates | Useful / judged | Default |",
    "|---|---|---:|---:|---|",
    ...report.checks
      .toSorted((a, b) => a.check.localeCompare(b.check))
      .map(
        (check) =>
          `| ${check.surface} | ${cell(check.check)} | ${check.emitted} | ${check.sample ? `${check.useful}/${check.sample} (${round(100 * check.rate!)}%)` : "not calibrated"} | ${check.byDefault ? "on" : "opt-in"} |`,
      ),
    "## Ranked findings",
    ...reviewed.flatMap((screen) => [
      `### ${cell(screen.path)}${screen.overlay ? ` ([numbered picture](${screen.overlay}))` : ""}`,
      ...screen.findings.map(
        (f) => `${f.number}. ${f.summary}: ${cell(f.elements[0]?.name ?? "")}. ${cell(f.detail)}`,
      ),
      ...(!screen.findings.length ? ["No ranked findings."] : []),
    ]),
    "## Outlier locations (candidates, not confirmed faults)",
    "| Pose | Scale | Value | Visible uses | First example |",
    "|---|---|---|---:|---|",
    ...reviewed.flatMap((screen) =>
      screen.outliers.map(
        ({ sample, count }) =>
          `| ${cell(screen.path)} | ${sample.scale} | ${cell(sample.value)} | ${count} | ${cell(sample.name)} |`,
      ),
    ),
  ]
    .join("\n\n")
    .replaceAll("|\n\n|", "|\n|");
  await NodeFSP.writeFile(NodePath.join(out, "design-review.md"), markdown + "\n", { flag: "wx" });
  await NodeFSP.writeFile(
    NodePath.join(out, "design-run.json"),
    JSON.stringify(report, null, 2) + "\n",
    {
      flag: "wx",
    },
  );
  const findings = screens.reduce((sum, screen) => sum + screen.findings.length, 0);
  console.log(
    `${screens.length} screens · ${runScales.size} scale values · ${findings} screen candidates · ${comparisons.length} comparisons · ${round((100 * screens.filter((s) => Object.keys(s.tokenReference).length > 0).length) / Math.max(1, screens.length))}% with token reference`,
  );
  return report;
}

if (import.meta.main) {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string" },
      plan: { type: "string" },
      overlays: { type: "boolean" },
      "all-checks": { type: "boolean" },
    },
  });
  const root = positionals[0];
  if (!root || positionals.length !== 1 || !values.out)
    throw new Error(
      "design-run.ts <capture-root> --out <new-output> [--plan <json>] [--overlays] [--all-checks]",
    );
  await runDesignReport(
    root,
    values.out,
    values.plan ? (JSON.parse(await NodeFSP.readFile(values.plan, "utf8")) as Plan) : emptyPlan,
    values.overlays,
    values["all-checks"],
  );
}
