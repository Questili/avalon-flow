// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- offline report over explicitly supplied captures.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import sharp from "sharp";
import { hostAudit } from "../../capture/host-audit.ts";
import { ensureOutsideProtected } from "../../capture/manifest.ts";
import type { Box } from "../../types.ts";
import {
  compareDesign,
  screenDesign,
  textSizeLadder,
  type DesignFrame,
  type ScaleUse,
} from "./design.ts";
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
      scale: "spacing",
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
) {
  root = await NodeFSP.realpath(root);
  await ensureOutsideProtected(root);
  out = NodePath.resolve(out);
  await ensureOutsideProtected(out);
  const frames = new Map<string, DesignFrame>();
  const unavailable: { path: string; reason: string }[] = [];
  for (const file of await list(root)) {
    const path = frameKey(root, file);
    const raw = JSON.parse(await NodeFSP.readFile(file, "utf8")) as ReviewedKit;
    const frame = raw.design ?? (NodePath.basename(file) === "kit.json" ? legacy(raw) : undefined);
    if (!frame && NodePath.basename(file) === "kit.json")
      unavailable.push({ path, reason: "No complete kit" });
    if (frame && (raw.design || !frames.has(path))) frames.set(path, frame);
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
  const report = {
    version: 1,
    screens,
    unavailable,
    scales: [...runScales.values()],
    comparisons,
    ladders: (plan.ladders ?? []).map((ladder) => compareTypeLadder(ladder, frames)),
    densityBoundary:
      "Control inventory per 100,000 square CSS pixels or points; different sources are not interchangeable.",
  };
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
    },
  });
  const root = positionals[0];
  if (!root || positionals.length !== 1 || !values.out)
    throw new Error("design-run.ts <capture-root> --out <new-output> [--plan <json>] [--overlays]");
  await runDesignReport(
    root,
    values.out,
    values.plan ? (JSON.parse(await NodeFSP.readFile(values.plan, "utf8")) as Plan) : emptyPlan,
    values.overlays,
  );
}
