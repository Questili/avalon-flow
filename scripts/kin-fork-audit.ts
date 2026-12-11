#!/usr/bin/env node
// Read-only audit of upstream T3 Code fork footprint and build-time branding hygiene.
// See KIN.md and `node scripts/kin-fork-audit.ts --help`.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Command, Flag } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { ownership } from "./kin-footprint-ownership.ts";
import { parseBrandRules, type BrandRules } from "./lib/kinBrandEngine.ts";

const FOOTPRINT_PATH = "scripts/kin-t3-footprint.json";
const RULES_PATH = "branding/rules.yaml";
const DRIFT_BASELINE_PATH = "branding/drift-baseline.txt";
const TRANSLATION_FILE = /(?:^|\/)i18n\/translations\/[^/]+\.json$/;

const DEFAULT_TOP = 15;
const DEFAULT_HIGH_CHURN_THRESHOLD = 100;

export class KinForkAuditError extends Schema.TaggedError<KinForkAuditError>()(
  "KinForkAuditError",
  {
    message: Schema.String,
  },
) {}

const FootprintSchema = Schema.Struct({
  upstreamBase: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
  kinOwned: Schema.Array(Schema.String),
  knownT3Files: Schema.Array(Schema.String),
});

export type FootprintManifest = typeof FootprintSchema.Type;

const decodeFootprint = Schema.decodeEffect(Schema.fromJsonString(FootprintSchema));

export interface NumstatEntry {
  readonly file: string;
  readonly added: number;
  readonly deleted: number;
  readonly changed: number;
  readonly binary: boolean;
}

export interface HotspotEntry {
  readonly file: string;
  readonly added: number;
  readonly deleted: number;
  readonly changed: number;
}

export interface FootprintDiffSummary {
  readonly upstreamBase: string;
  readonly knownT3FileCount: number;
  readonly kinOwnedGlobCount: number;
  readonly totalDiffLines: number;
  readonly totalChangedFiles: number;
  readonly i18nDiffLines: number;
  readonly i18nChangedFiles: number;
  readonly nonI18nDiffLines: number;
  readonly nonI18nChangedFiles: number;
  readonly highChurnThreshold: number;
  readonly highChurnFileCount: number;
  readonly topHotspots: ReadonlyArray<HotspotEntry>;
}

export interface BrandingRulesSummary {
  readonly textRuleCount: number;
  readonly ignoreCount: number;
  readonly leakAllowanceCount: number;
  readonly removeCount: number;
  readonly sourceAssetCount: number;
  readonly addAssetCount: number;
  readonly scopeCount: number;
  readonly scopeLeakAllowanceCounts: Record<string, number>;
}

export interface DriftFileCount {
  readonly file: string;
  readonly entries: number;
}

export interface DriftBaselineSummary {
  readonly entryCount: number;
  readonly uniqueFileCount: number;
  readonly topFiles: ReadonlyArray<DriftFileCount>;
}

export interface ForkAuditReport {
  readonly footprint: FootprintDiffSummary;
  readonly branding: {
    readonly rules: BrandingRulesSummary;
    readonly driftBaseline: DriftBaselineSummary;
  };
}

const compareStrings = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const isTranslationFile = (file: string): boolean => TRANSLATION_FILE.test(file);

export const parseNumstat = (output: string): ReadonlyArray<NumstatEntry> => {
  const entries: Array<NumstatEntry> = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue;
    const firstTab = line.indexOf("\t");
    if (firstTab < 0) continue;
    const secondTab = line.indexOf("\t", firstTab + 1);
    if (secondTab < 0) continue;
    const rawAdded = line.slice(0, firstTab);
    const rawDeleted = line.slice(firstTab + 1, secondTab);
    const file = line.slice(secondTab + 1);
    if (!file) continue;
    const binary = rawAdded === "-" || rawDeleted === "-";
    const added = binary ? 0 : Number.parseInt(rawAdded, 10);
    const deleted = binary ? 0 : Number.parseInt(rawDeleted, 10);
    const safeAdded = Number.isFinite(added) ? added : 0;
    const safeDeleted = Number.isFinite(deleted) ? deleted : 0;
    entries.push({
      file,
      added: safeAdded,
      deleted: safeDeleted,
      changed: safeAdded + safeDeleted,
      binary,
    });
  }
  return entries;
};

export const analyzeFootprintDiff = (
  footprint: FootprintManifest,
  entries: ReadonlyArray<NumstatEntry>,
  options: {
    readonly top?: number;
    readonly highChurnThreshold?: number;
  } = {},
): FootprintDiffSummary => {
  const top = Math.max(0, options.top ?? DEFAULT_TOP);
  const highChurnThreshold = Math.max(
    1,
    options.highChurnThreshold ?? DEFAULT_HIGH_CHURN_THRESHOLD,
  );
  const isOwned = ownership(footprint.kinOwned);
  const knownT3Set = new Set(footprint.knownT3Files);

  let totalDiffLines = 0;
  let totalChangedFiles = 0;
  let i18nDiffLines = 0;
  let i18nChangedFiles = 0;
  let nonI18nDiffLines = 0;
  let nonI18nChangedFiles = 0;
  let highChurnFileCount = 0;
  const nonI18nHotspots: Array<HotspotEntry> = [];

  for (const entry of entries) {
    if (!knownT3Set.has(entry.file) || isOwned(entry.file)) continue;
    totalChangedFiles += 1;
    totalDiffLines += entry.changed;
    if (isTranslationFile(entry.file)) {
      i18nChangedFiles += 1;
      i18nDiffLines += entry.changed;
      continue;
    }
    nonI18nChangedFiles += 1;
    nonI18nDiffLines += entry.changed;
    if (entry.changed >= highChurnThreshold) {
      highChurnFileCount += 1;
    }
    nonI18nHotspots.push({
      file: entry.file,
      added: entry.added,
      deleted: entry.deleted,
      changed: entry.changed,
    });
  }

  nonI18nHotspots.sort((a, b) => b.changed - a.changed || compareStrings(a.file, b.file));

  return {
    upstreamBase: footprint.upstreamBase,
    knownT3FileCount: footprint.knownT3Files.length,
    kinOwnedGlobCount: footprint.kinOwned.length,
    totalDiffLines,
    totalChangedFiles,
    i18nDiffLines,
    i18nChangedFiles,
    nonI18nDiffLines,
    nonI18nChangedFiles,
    highChurnThreshold,
    highChurnFileCount,
    topHotspots: nonI18nHotspots.slice(0, top),
  };
};

export const summarizeBrandRules = (rules: BrandRules): BrandingRulesSummary => {
  const scopeEntries = Object.entries(rules.scopes ?? {}).toSorted(([a], [b]) =>
    compareStrings(a, b),
  );
  const scopeLeakAllowanceCounts: Record<string, number> = {};
  for (const [name, scope] of scopeEntries) {
    scopeLeakAllowanceCounts[name] = scope.allowLeaks?.length ?? 0;
  }
  return {
    textRuleCount: rules.text.length,
    ignoreCount: rules.ignore.length,
    leakAllowanceCount: rules.leaks.allow.length,
    removeCount: rules.remove?.length ?? 0,
    sourceAssetCount: Object.keys(rules.sourceAssets ?? {}).length,
    addAssetCount: rules.addAssets?.length ?? 0,
    scopeCount: scopeEntries.length,
    scopeLeakAllowanceCounts,
  };
};

export const parseDriftBaseline = (
  content: string,
  topFilesLimit = DEFAULT_TOP,
): DriftBaselineSummary => {
  const countsByFile = new Map<string, number>();
  let entryCount = 0;

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    entryCount += 1;
    const tabIndex = line.indexOf("\t");
    const file = (tabIndex >= 0 ? line.slice(0, tabIndex) : trimmed).trim();
    if (file) {
      countsByFile.set(file, (countsByFile.get(file) ?? 0) + 1);
    }
  }

  const topFiles = [...countsByFile.entries()]
    .map(([file, entries]) => ({ file, entries }))
    .toSorted((a, b) => b.entries - a.entries || compareStrings(a.file, b.file))
    .slice(0, Math.max(0, topFilesLimit));

  return {
    entryCount,
    uniqueFileCount: countsByFile.size,
    topFiles,
  };
};

export const formatForkAuditJson = (report: ForkAuditReport): string =>
  JSON.stringify(report, null, 2);

export const formatForkAuditSummary = (report: ForkAuditReport): string => {
  const { footprint, branding } = report;
  const lines: Array<string> = [
    "Fork Footprint and Branding Hygiene Audit",
    `Upstream base: ${footprint.upstreamBase}`,
    "",
    "Key Metrics:",
    `  - Non-i18n fork-diff lines: ${footprint.nonI18nDiffLines} (${footprint.nonI18nChangedFiles} files; total incl. i18n: ${footprint.totalDiffLines} across ${footprint.totalChangedFiles} files)`,
    `  - High-churn upstream files (>=${footprint.highChurnThreshold} lines): ${footprint.highChurnFileCount}`,
    `  - Branding drift-baseline entries: ${branding.driftBaseline.entryCount} (${branding.driftBaseline.uniqueFileCount} unique files)`,
    `  - Branding leak allowances: ${branding.rules.leakAllowanceCount}`,
    "",
    "Branding Rules Summary:",
    `  - text rules: ${branding.rules.textRuleCount}, ignores: ${branding.rules.ignoreCount}, leaks.allow: ${branding.rules.leakAllowanceCount}`,
    `  - remove: ${branding.rules.removeCount}, sourceAssets: ${branding.rules.sourceAssetCount}, addAssets: ${branding.rules.addAssetCount}, scopes: ${branding.rules.scopeCount}`,
  ];

  if (footprint.topHotspots.length > 0) {
    lines.push("", `Top ${footprint.topHotspots.length} Non-i18n Upstream Hotspots:`);
    for (const hotspot of footprint.topHotspots) {
      lines.push(
        `  - ${String(hotspot.changed).padStart(5, " ")} (+${hotspot.added}/-${hotspot.deleted})  ${hotspot.file}`,
      );
    }
  }

  if (branding.driftBaseline.topFiles.length > 0) {
    lines.push("", `Top ${branding.driftBaseline.topFiles.length} Drift-Baseline Files:`);
    for (const item of branding.driftBaseline.topFiles) {
      lines.push(`  - ${String(item.entries).padStart(4, " ")}  ${item.file}`);
    }
  }

  return lines.join("\n");
};

const runGit = Effect.fn("kinForkAudit.runGit")(function* (
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make("git", ["-c", "core.quotePath=false", ...args], {
          cwd,
          extendEnv: true,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: 3 },
      );
      if (exitCode !== 0) {
        return yield* new KinForkAuditError({
          message: `git ${args.join(" ")} exited with ${exitCode}: ${stderr.trim()}`,
        });
      }
      return stdout;
    }),
  );
});

export const kinForkAudit = Effect.fn("kinForkAudit.run")(function* (options: {
  readonly repoRoot?: string;
  readonly top?: number;
  readonly highChurnThreshold?: number;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repoRoot = options.repoRoot ?? (yield* path.fromFileUrl(new URL("..", import.meta.url)));

  const footprintRaw = yield* fs
    .readFileString(path.join(repoRoot, FOOTPRINT_PATH))
    .pipe(
      Effect.mapError(
        (cause) =>
          new KinForkAuditError({ message: `failed to read ${FOOTPRINT_PATH}: ${String(cause)}` }),
      ),
    );
  const footprint = yield* decodeFootprint(footprintRaw).pipe(
    Effect.mapError(
      (cause) => new KinForkAuditError({ message: `invalid ${FOOTPRINT_PATH}: ${String(cause)}` }),
    ),
  );

  const numstatOutput = yield* runGit(repoRoot, [
    "diff",
    "--numstat",
    "--no-renames",
    footprint.upstreamBase,
    "HEAD",
  ]);
  const diffEntries = parseNumstat(numstatOutput);
  const top = options.top ?? DEFAULT_TOP;
  const highChurnThreshold = options.highChurnThreshold ?? DEFAULT_HIGH_CHURN_THRESHOLD;
  const footprintSummary = analyzeFootprintDiff(footprint, diffEntries, {
    top,
    highChurnThreshold,
  });

  const rulesRaw = yield* fs
    .readFileString(path.join(repoRoot, RULES_PATH))
    .pipe(
      Effect.mapError(
        (cause) =>
          new KinForkAuditError({ message: `failed to read ${RULES_PATH}: ${String(cause)}` }),
      ),
    );
  const rules = yield* parseBrandRules(rulesRaw).pipe(
    Effect.mapError((cause) => new KinForkAuditError({ message: cause.message })),
  );
  const rulesSummary = summarizeBrandRules(rules);

  const driftRaw = yield* fs.readFileString(path.join(repoRoot, DRIFT_BASELINE_PATH)).pipe(
    Effect.mapError(
      (cause) =>
        new KinForkAuditError({
          message: `failed to read ${DRIFT_BASELINE_PATH}: ${String(cause)}`,
        }),
    ),
  );
  const driftSummary = parseDriftBaseline(driftRaw, top);

  return {
    footprint: footprintSummary,
    branding: {
      rules: rulesSummary,
      driftBaseline: driftSummary,
    },
  } satisfies ForkAuditReport;
});

export const kinForkAuditCommand = Command.make(
  "kin-fork-audit",
  {
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Emit deterministic JSON instead of a human summary."),
      Flag.withDefault(false),
    ),
    top: Flag.Int("top").pipe(
      Flag.withDescription("Maximum number of hotspot and drift files to include."),
      Flag.withDefault(DEFAULT_TOP),
    ),
    highChurnThreshold: Flag.Int("high-churn-threshold").pipe(
      Flag.withDescription("Minimum changed lines for a file to count as high-churn."),
      Flag.withDefault(DEFAULT_HIGH_CHURN_THRESHOLD),
    ),
    root: Flag.String("root").pipe(
      Flag.withDescription("Checkout root to audit (defaults to this repository)."),
      Flag.optional,
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const report = yield* kinForkAudit({
        ...(Option.isSome(input.root) ? { repoRoot: input.root.value } : {}),
        top: input.top,
        highChurnThreshold: input.highChurnThreshold,
      });
      if (input.json) {
        yield* Console.log(formatForkAuditJson(report));
      } else {
        yield* Console.log(formatForkAuditSummary(report));
      }
    }),
).pipe(
  Command.withDescription(
    "Audit upstream T3 Code fork-diff hotspots and Avalon Flow branding hygiene (read-only).",
  ),
);

if (import.meta.main) {
  Command.run(kinForkAuditCommand, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
