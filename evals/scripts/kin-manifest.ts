// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const EVALS_DIR = NodePath.resolve(import.meta.dirname, "..");
const KIN_MANIFEST_PATH = NodePath.join(import.meta.dirname, "kin-cases.json");
const KIN_CASES_DIR = NodePath.join(EVALS_DIR, "mcp-tool-use/cases");
const EVALS_README_PATH = NodePath.join(EVALS_DIR, "README.md");

export const KIN_BASELINE_ALL_MODELS = [
  "claude-opus-5-5",
  "claude-sonnet-5-5",
  "claude-haiku-5-5",
] as const;

export const KIN_RUN_MODES = [
  "dry",
  "baseline",
  "candidate",
  "surface",
  "changed",
  "baseline:all",
] as const;
export type KinRunMode = (typeof KIN_RUN_MODES)[number];

export interface KinExcludedCaseFile {
  readonly file: string;
  readonly reason: string;
}

export interface KinCaseManifest {
  readonly cases: ReadonlyArray<string>;
  readonly excluded: ReadonlyArray<KinExcludedCaseFile>;
}

export interface KinManifestCheckResult {
  readonly activeFiles: ReadonlyArray<string>;
  readonly excludedFiles: ReadonlyArray<KinExcludedCaseFile>;
  readonly documentedFiles: ReadonlyArray<string>;
  readonly totalCases: number;
  readonly problems: ReadonlyArray<string>;
}

const CASE_PREFIX = "mcp-tool-use/cases/";
const KIN_CASE_FILENAME = /^kin.*\.ndjson$/;

const normalizeCasePath = (file: string) => file.replaceAll("\\", "/");

const isKinCaseFilename = (name: string) => KIN_CASE_FILENAME.test(name);

const casePathFromFilename = (name: string) => `${CASE_PREFIX}${name}`;

const filenameFromCasePath = (file: string) => normalizeCasePath(file).slice(CASE_PREFIX.length);

const discoverKinCaseFiles = (casesDir = KIN_CASES_DIR): ReadonlyArray<string> =>
  NodeFS.readdirSync(casesDir).filter(isKinCaseFilename).toSorted().map(casePathFromFilename);

export const readKinManifest = (manifestPath = KIN_MANIFEST_PATH): KinCaseManifest => {
  const raw = JSON.parse(NodeFS.readFileSync(manifestPath, "utf8")) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${manifestPath} must be a JSON object with "cases" and "excluded" arrays.`);
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.cases) || !record.cases.every((item) => typeof item === "string")) {
    throw new Error(`${manifestPath}: "cases" must be an array of case file paths.`);
  }
  if (!Array.isArray(record.excluded)) {
    throw new Error(`${manifestPath}: "excluded" must be an array of { file, reason } objects.`);
  }
  const excluded: Array<KinExcludedCaseFile> = [];
  for (const [index, entry] of record.excluded.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(
        `${manifestPath}: excluded[${index}] must be an object with file and reason.`,
      );
    }
    const item = entry as Record<string, unknown>;
    if (typeof item.file !== "string" || typeof item.reason !== "string") {
      throw new Error(
        `${manifestPath}: excluded[${index}] must have string "file" and "reason" fields.`,
      );
    }
    excluded.push({ file: normalizeCasePath(item.file), reason: item.reason });
  }
  return {
    cases: record.cases.map(normalizeCasePath),
    excluded,
  };
};

const extractDocumentedKinCaseFiles = (readmeText: string): ReadonlyArray<string> => {
  const sectionMatch = /(?:^|\n)## Avalon Flow baseline\b[\s\S]*?(?=\n##\s|$)/.exec(readmeText);
  const section = sectionMatch ? sectionMatch[0] : readmeText;
  const found = new Set<string>();
  for (const match of section.matchAll(/`cases\/(kin[^`\s*?[\]]*\.ndjson)`/g)) {
    if (match[1] !== undefined) found.add(casePathFromFilename(match[1]));
  }
  return [...found].toSorted();
};

export const checkKinManifest = (options?: {
  readonly manifestPath?: string;
  readonly casesDir?: string;
  readonly readmePath?: string;
}): KinManifestCheckResult => {
  const manifestPath = options?.manifestPath ?? KIN_MANIFEST_PATH;
  const casesDir = options?.casesDir ?? KIN_CASES_DIR;
  const readmePath = options?.readmePath ?? EVALS_README_PATH;
  const problems: Array<string> = [];

  const manifest = readKinManifest(manifestPath);
  const discovered = discoverKinCaseFiles(casesDir);
  const discoveredSet = new Set(discovered);
  const documentedFiles = extractDocumentedKinCaseFiles(NodeFS.readFileSync(readmePath, "utf8"));
  const documentedSet = new Set(documentedFiles);

  const activeSet = new Set<string>();
  for (const file of manifest.cases) {
    if (!file.startsWith(CASE_PREFIX) || !isKinCaseFilename(filenameFromCasePath(file))) {
      problems.push(`Manifest active entry must be under ${CASE_PREFIX}kin*.ndjson: ${file}`);
      continue;
    }
    if (activeSet.has(file)) {
      problems.push(`Duplicate active case file in manifest: ${file}`);
      continue;
    }
    activeSet.add(file);
    if (!discoveredSet.has(file)) {
      problems.push(`Manifest lists missing case file: ${file}`);
    }
  }

  const excludedSet = new Set<string>();
  for (const entry of manifest.excluded) {
    if (
      !entry.file.startsWith(CASE_PREFIX) ||
      !isKinCaseFilename(filenameFromCasePath(entry.file))
    ) {
      problems.push(
        `Manifest excluded entry must be under ${CASE_PREFIX}kin*.ndjson: ${entry.file}`,
      );
      continue;
    }
    if (excludedSet.has(entry.file)) {
      problems.push(`Duplicate excluded case file in manifest: ${entry.file}`);
      continue;
    }
    excludedSet.add(entry.file);
    if (entry.reason.trim() === "") {
      problems.push(`Excluded case file must specify a non-empty reason: ${entry.file}`);
    }
    if (activeSet.has(entry.file)) {
      problems.push(`Case file cannot be both active and excluded: ${entry.file}`);
    }
    if (!discoveredSet.has(entry.file)) {
      problems.push(`Manifest excludes missing case file: ${entry.file}`);
    }
  }

  for (const file of discovered) {
    if (!activeSet.has(file) && !excludedSet.has(file)) {
      problems.push(
        `Case file missing from evals/scripts/kin-cases.json (add to "cases" or "excluded" with a reason): ${file}`,
      );
    }
  }

  for (const file of activeSet) {
    if (!documentedSet.has(file)) {
      problems.push(
        `Active case file missing from evals/README.md (Avalon Flow baseline): cases/${filenameFromCasePath(file)}`,
      );
    }
  }

  for (const file of documentedFiles) {
    if (!discoveredSet.has(file)) {
      problems.push(`evals/README.md lists missing case file: cases/${filenameFromCasePath(file)}`);
    }
  }

  let totalCases = 0;
  const seenIds = new Map<string, string>();
  for (const file of activeSet) {
    const absPath = NodePath.join(casesDir, filenameFromCasePath(file));
    if (!NodeFS.existsSync(absPath)) continue;
    const lines = NodeFS.readFileSync(absPath, "utf8").split("\n");
    let fileCases = 0;
    for (const [index, rawLine] of lines.entries()) {
      const line = rawLine.trim();
      if (line === "") continue;
      fileCases += 1;
      totalCases += 1;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch (error) {
        problems.push(
          `Invalid JSON in ${file}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      const id =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>).id
          : undefined;
      if (typeof id !== "string" || id.trim() === "") {
        problems.push(`Case missing non-empty string "id" in ${file}:${index + 1}`);
        continue;
      }
      const existing = seenIds.get(id);
      if (existing !== undefined) {
        problems.push(`Duplicate case id "${id}" in ${file}:${index + 1} (also in ${existing})`);
      } else {
        seenIds.set(id, `${file}:${index + 1}`);
      }
    }
    if (fileCases === 0) {
      problems.push(`Active case file has no cases: ${file}`);
    }
  }

  return {
    activeFiles: manifest.cases,
    excludedFiles: manifest.excluded,
    documentedFiles,
    totalCases,
    problems,
  };
};

export interface KinCommandSpec {
  readonly args: ReadonlyArray<string>;
}

export const buildKinCommands = (
  mode: KinRunMode,
  caseFiles: ReadonlyArray<string>,
  extraArgs: ReadonlyArray<string>,
): ReadonlyArray<KinCommandSpec> => {
  const cleanedExtra = extraArgs[0] === "--" ? extraArgs.slice(1) : [...extraArgs];
  const caseFlags = caseFiles.flatMap((file) => ["--cases", file]);
  switch (mode) {
    case "dry":
      return (["legacy", "session"] as const).map((layout) => ({
        args: [
          "mcp-tool-use/run.ts",
          "--no-step-limit",
          "--estimate",
          ...caseFlags,
          "--kin-layout",
          layout,
          ...cleanedExtra,
        ],
      }));
    case "baseline":
      return [
        {
          args: [
            "--env-file-if-exists=../.env",
            "mcp-tool-use/run.ts",
            "--no-step-limit",
            ...caseFlags,
            "--samples",
            "8",
            "--top-up",
            "8",
            ...cleanedExtra,
          ],
        },
      ];
    case "candidate":
      return [
        {
          args: [
            "--env-file-if-exists=../.env",
            "mcp-tool-use/run.ts",
            "--no-step-limit",
            ...caseFlags,
            "--samples",
            "3",
            "--top-up",
            "8",
            ...cleanedExtra,
          ],
        },
      ];
    case "surface":
      return [
        {
          args: ["mcp-tool-use/changed/surface-main.ts", ...caseFlags, ...cleanedExtra],
        },
      ];
    case "changed":
      return [
        {
          args: [
            "--env-file-if-exists=../.env",
            "mcp-tool-use/changed/main.ts",
            ...caseFlags,
            ...cleanedExtra,
          ],
        },
      ];
    case "baseline:all":
      return KIN_BASELINE_ALL_MODELS.map((model) => ({
        args: [
          "--env-file-if-exists=../.env",
          "mcp-tool-use/run.ts",
          "--no-step-limit",
          ...caseFlags,
          "--samples",
          "8",
          "--top-up",
          "8",
          "--model",
          model,
          "--out",
          `runs/kin-baseline-${model}`,
          ...cleanedExtra,
        ],
      }));
  }
};
