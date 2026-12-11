#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - Offline CI catalog audit; synchronous Node built-ins keep it zero-dependency and fast.
// Audits committed GT catalogs in apps/web, apps/mobile (shared by apps/mobile-nitro), and apps/desktop
// for untranslated multi-word English sentences and placeholder/select parity. Needs no GT credentials or network.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const AUDIT_APPS = ["apps/web", "apps/mobile", "apps/desktop"] as const;
export const BASELINE_RELATIVE_PATH = "scripts/kin-i18n-catalog-baseline.json";
export const ALLOWLIST_RELATIVE_PATH = "scripts/i18n-catalog-allowlist.json";

const MIN_SENTENCE_LENGTH = 10;
const BRAND_NAME_PATTERN = /\b(?:T3 Code|Avalon Flow)\b/gi;
const EDGE_PUNCTUATION_PATTERN = /^[\s·•,:;—–-]+|[\s·•,:;—–-]+$/g;

export interface AllowlistEntry {
  readonly text: string;
  readonly reason: string;
}

export type CatalogAllowlist = Readonly<Record<string, AllowlistEntry>>;
export type CatalogBaseline = Record<string, Record<string, number>>;

interface GtConfig {
  readonly defaultLocale: string;
  readonly locales: ReadonlyArray<string>;
  readonly files: {
    readonly gt: {
      readonly output: string;
    };
  };
}

export interface UntranslatedEntry {
  readonly app: string;
  readonly locale: string;
  readonly key: string;
  readonly text: string;
}

export interface PlaceholderMismatch {
  readonly app: string;
  readonly locale: string;
  readonly key: string;
  readonly kind: "placeholder" | "select-branches" | "jsx-var";
  readonly expected: ReadonlyArray<string>;
  readonly actual: ReadonlyArray<string>;
}

export interface LocaleAuditResult {
  readonly app: string;
  readonly locale: string;
  readonly totalMultiWordEntries: number;
  readonly untranslatedEntries: ReadonlyArray<UntranslatedEntry>;
  readonly placeholderMismatches: ReadonlyArray<PlaceholderMismatch>;
  readonly baselineCount: number | undefined;
  readonly completenessPercent: number;
}

export interface CatalogAuditReport {
  readonly results: ReadonlyArray<LocaleAuditResult>;
  readonly totalUntranslated: number;
  readonly localeCompletenessFloor: number;
  readonly placeholderMismatches: ReadonlyArray<PlaceholderMismatch>;
  readonly ratchetFailures: ReadonlyArray<LocaleAuditResult>;
  readonly nextBaseline: CatalogBaseline;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isBranchTuple = (
  value: ReadonlyArray<unknown>,
): value is readonly [string, "plural" | "select" | "selectordinal", Record<string, unknown>] =>
  value.length === 3 &&
  typeof value[0] === "string" &&
  (value[1] === "plural" || value[1] === "select" || value[1] === "selectordinal") &&
  isRecord(value[2]);

/** Extracts human-readable text from any GT catalog value, excluding placeholder variable names. */
export function extractTranslatableText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === "string") return "";
    if (isBranchTuple(value)) {
      return Object.values(value[2]).map(extractTranslatableText).join(" ");
    }
    return value.map(extractTranslatableText).join("");
  }
  if (isRecord(value)) {
    if (typeof value.v === "string") return "";
    let out = "";
    if (value.c !== undefined) out += extractTranslatableText(value.c);
    if (isRecord(value.d) && isRecord(value.d.b)) {
      out += ` ${Object.values(value.d.b).map(extractTranslatableText).join(" ")}`;
    }
    return out;
  }
  return "";
}

/**
 * Strips build-time brand names (`T3 Code` rewritten to `Avalon Flow` per branding/rules.yaml)
 * before checking whether the remaining text is a multi-word English sentence over 10 chars.
 */
export function isMultiWordSentence(value: unknown): boolean {
  const raw = extractTranslatableText(value);
  const withoutBrand = raw
    .replace(BRAND_NAME_PATTERN, " ")
    .replace(/\s+/g, " ")
    .replace(EDGE_PUNCTUATION_PATTERN, "")
    .trim();
  return withoutBrand.length > MIN_SENTENCE_LENGTH && /\S+\s+\S+/.test(withoutBrand);
}

/** Extracts all rendered `["varName"]` placeholder names from a GT catalog value. */
export function extractRenderedPlaceholders(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string" || value == null) return out;
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === "string") {
      out.add(value[0]);
      return out;
    }
    if (isBranchTuple(value)) {
      for (const branchValue of Object.values(value[2])) {
        extractRenderedPlaceholders(branchValue, out);
      }
      return out;
    }
    for (const element of value) extractRenderedPlaceholders(element, out);
    return out;
  }
  if (isRecord(value)) {
    if (value.c !== undefined) extractRenderedPlaceholders(value.c, out);
    if (isRecord(value.d) && isRecord(value.d.b)) {
      for (const branchValue of Object.values(value.d.b)) {
        extractRenderedPlaceholders(branchValue, out);
      }
    }
  }
  return out;
}

/** Extracts `select` branch key signatures (plural/selectordinal categories vary legitimately by locale). */
export function extractSelectBranches(
  value: unknown,
  out = new Map<string, string>(),
): Map<string, string> {
  if (typeof value === "string" || value == null) return out;
  if (Array.isArray(value)) {
    if (isBranchTuple(value)) {
      if (value[1] === "select") {
        out.set(`select:${value[0]}`, Object.keys(value[2]).toSorted().join(","));
      }
      for (const branchValue of Object.values(value[2])) {
        extractSelectBranches(branchValue, out);
      }
      return out;
    }
    for (const element of value) extractSelectBranches(element, out);
    return out;
  }
  if (isRecord(value)) {
    if (value.t === "Select" && isRecord(value.d) && isRecord(value.d.b)) {
      out.set(`jsxSelect:${String(value.i)}`, Object.keys(value.d.b).toSorted().join(","));
    }
    if (value.c !== undefined) extractSelectBranches(value.c, out);
    if (isRecord(value.d) && isRecord(value.d.b)) {
      for (const branchValue of Object.values(value.d.b)) {
        extractSelectBranches(branchValue, out);
      }
    }
  }
  return out;
}

/** Extracts non-Plural JSX `<Var>` node IDs (`{ i, v: "v" }`). */
export function extractNonPluralJsxVars(
  value: unknown,
  inPlural = false,
  out = new Set<string>(),
): Set<string> {
  if (typeof value === "string" || value == null) return out;
  if (Array.isArray(value)) {
    if (value.length === 1 && typeof value[0] === "string") return out;
    if (isBranchTuple(value)) {
      const nextPlural = inPlural || value[1] !== "select";
      for (const branchValue of Object.values(value[2])) {
        extractNonPluralJsxVars(branchValue, nextPlural, out);
      }
      return out;
    }
    for (const element of value) extractNonPluralJsxVars(element, inPlural, out);
    return out;
  }
  if (isRecord(value)) {
    if (!inPlural && typeof value.v === "string" && typeof value.i === "number") {
      out.add(`jsxVar:${value.i}`);
    }
    if (value.c !== undefined) extractNonPluralJsxVars(value.c, inPlural, out);
    if (isRecord(value.d) && isRecord(value.d.b)) {
      const nextPlural = inPlural || value.t === "Plural";
      for (const branchValue of Object.values(value.d.b)) {
        extractNonPluralJsxVars(branchValue, nextPlural, out);
      }
    }
  }
  return out;
}

function sameCatalogValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) && Array.isArray(right)) {
    return (
      left.length === right.length &&
      left.every((item, index) => sameCatalogValue(item, right[index]))
    );
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key) => key in right && sameCatalogValue(left[key], right[key]))
    );
  }
  return false;
}

function sameSortedList(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

export function auditLocaleCatalog(input: {
  readonly app: string;
  readonly locale: string;
  readonly enCatalog: Readonly<Record<string, unknown>>;
  readonly localeCatalog: Readonly<Record<string, unknown>>;
  readonly allowlist: CatalogAllowlist;
  readonly baselineCount: number | undefined;
}): LocaleAuditResult {
  let totalMultiWordEntries = 0;
  const untranslatedEntries: Array<UntranslatedEntry> = [];
  const placeholderMismatches: Array<PlaceholderMismatch> = [];

  for (const [key, enValue] of Object.entries(input.enCatalog)) {
    if (!(key in input.localeCatalog)) continue;
    const localeValue = input.localeCatalog[key];

    const expectedPlaceholders = [...extractRenderedPlaceholders(enValue)].toSorted();
    const actualPlaceholders = [...extractRenderedPlaceholders(localeValue)].toSorted();
    if (!sameSortedList(expectedPlaceholders, actualPlaceholders)) {
      placeholderMismatches.push({
        app: input.app,
        locale: input.locale,
        key,
        kind: "placeholder",
        expected: expectedPlaceholders,
        actual: actualPlaceholders,
      });
    }

    const expectedSelects = [...extractSelectBranches(enValue).entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([name, branches]) => `${name}={${branches}}`);
    const actualSelects = [...extractSelectBranches(localeValue).entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([name, branches]) => `${name}={${branches}}`);
    if (!sameSortedList(expectedSelects, actualSelects)) {
      placeholderMismatches.push({
        app: input.app,
        locale: input.locale,
        key,
        kind: "select-branches",
        expected: expectedSelects,
        actual: actualSelects,
      });
    }

    const expectedJsxVars = [...extractNonPluralJsxVars(enValue)].toSorted();
    const actualJsxVars = [...extractNonPluralJsxVars(localeValue)].toSorted();
    if (!sameSortedList(expectedJsxVars, actualJsxVars)) {
      placeholderMismatches.push({
        app: input.app,
        locale: input.locale,
        key,
        kind: "jsx-var",
        expected: expectedJsxVars,
        actual: actualJsxVars,
      });
    }

    if (key in input.allowlist) continue;
    if (!isMultiWordSentence(enValue)) continue;

    totalMultiWordEntries++;
    if (sameCatalogValue(enValue, localeValue)) {
      untranslatedEntries.push({
        app: input.app,
        locale: input.locale,
        key,
        text: extractTranslatableText(enValue).replace(/\s+/g, " ").trim(),
      });
    }
  }

  const completenessPercent =
    totalMultiWordEntries === 0
      ? 100
      : ((totalMultiWordEntries - untranslatedEntries.length) / totalMultiWordEntries) * 100;

  return {
    app: input.app,
    locale: input.locale,
    totalMultiWordEntries,
    untranslatedEntries,
    placeholderMismatches,
    baselineCount: input.baselineCount,
    completenessPercent,
  };
}

function readJsonFile<T>(filePath: string): T {
  return JSON.parse(NodeFS.readFileSync(filePath, "utf8")) as T;
}

export function auditCatalogs(options: {
  readonly root: string;
  readonly apps?: ReadonlyArray<string>;
  readonly baselinePath?: string;
  readonly allowlistPath?: string;
}): CatalogAuditReport {
  const apps = options.apps ?? AUDIT_APPS;
  const baselineFile = options.baselinePath ?? NodePath.join(options.root, BASELINE_RELATIVE_PATH);
  const allowlistFile =
    options.allowlistPath ?? NodePath.join(options.root, ALLOWLIST_RELATIVE_PATH);

  const baseline: CatalogBaseline = NodeFS.existsSync(baselineFile)
    ? readJsonFile<CatalogBaseline>(baselineFile)
    : {};
  const allowlist: CatalogAllowlist = NodeFS.existsSync(allowlistFile)
    ? readJsonFile<CatalogAllowlist>(allowlistFile)
    : {};

  const results: Array<LocaleAuditResult> = [];
  const nextBaseline: CatalogBaseline = {};

  for (const app of [...apps].toSorted()) {
    const configPath = NodePath.join(options.root, app, "gt.config.json");
    const config = readJsonFile<GtConfig>(configPath);
    const outputTemplate = config.files.gt.output;
    const enPath = NodePath.join(
      options.root,
      app,
      outputTemplate.replace("[locale]", config.defaultLocale),
    );
    const enCatalog = readJsonFile<Record<string, unknown>>(enPath);
    const appBaseline: Record<string, number> = {};

    for (const locale of [...config.locales].toSorted()) {
      const localePath = NodePath.join(
        options.root,
        app,
        outputTemplate.replace("[locale]", locale),
      );
      const localeCatalog = readJsonFile<Record<string, unknown>>(localePath);
      const result = auditLocaleCatalog({
        app,
        locale,
        enCatalog,
        localeCatalog,
        allowlist,
        baselineCount: baseline[app]?.[locale],
      });
      results.push(result);
      appBaseline[locale] = result.untranslatedEntries.length;
    }

    nextBaseline[app] = appBaseline;
  }

  const totalUntranslated = results.reduce((sum, item) => sum + item.untranslatedEntries.length, 0);
  const localeCompletenessFloor =
    results.length === 0 ? 100 : Math.min(...results.map((item) => item.completenessPercent));
  const placeholderMismatches = results.flatMap((item) => item.placeholderMismatches);
  const ratchetFailures = results.filter((item) => {
    const allowed = item.baselineCount ?? 0;
    return item.untranslatedEntries.length > allowed;
  });

  return {
    results,
    totalUntranslated,
    localeCompletenessFloor,
    placeholderMismatches,
    ratchetFailures,
    nextBaseline,
  };
}

export function formatBaselineJson(baseline: CatalogBaseline): string {
  const sorted: CatalogBaseline = {};
  for (const app of Object.keys(baseline).toSorted()) {
    const locales: Record<string, number> = {};
    for (const locale of Object.keys(baseline[app] ?? {}).toSorted()) {
      locales[locale] = baseline[app]![locale]!;
    }
    sorted[app] = locales;
  }
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export function runCli(argv: ReadonlyArray<string>, root: string): number {
  const updateBaseline = argv.includes("--update-baseline");
  const baselinePath = NodePath.join(root, BASELINE_RELATIVE_PATH);
  const report = auditCatalogs({ root, baselinePath });

  for (const result of report.results) {
    const count = result.untranslatedEntries.length;
    const baseLabel = result.baselineCount === undefined ? "none" : String(result.baselineCount);
    const parityLabel =
      result.placeholderMismatches.length === 0
        ? "placeholders: ok"
        : `placeholders: ${result.placeholderMismatches.length} mismatch(es)`;
    console.log(
      `${result.app.padEnd(13)} ${result.locale.padEnd(6)} untranslated=${String(count).padStart(4)} (baseline=${baseLabel.padStart(4)})  completeness=${result.completenessPercent.toFixed(2).padStart(6)}%  ${parityLabel}`,
    );
  }

  console.log(
    `\nSummary: ${report.totalUntranslated} untranslated multi-word catalog sentences across ${report.results.length} locale catalogs; completeness floor=${report.localeCompletenessFloor.toFixed(2)}%; placeholder mismatches=${report.placeholderMismatches.length}.`,
  );

  if (updateBaseline) {
    NodeFS.writeFileSync(baselinePath, formatBaselineJson(report.nextBaseline), "utf8");
    console.log(`Updated ${BASELINE_RELATIVE_PATH}.`);
  }

  let exitCode = 0;

  if (report.placeholderMismatches.length > 0) {
    exitCode = 1;
    console.error("\nPlaceholder / format parity failures (must be fixed immediately):");
    for (const mismatch of report.placeholderMismatches) {
      console.error(
        `  ${mismatch.app} [${mismatch.locale}] key=${mismatch.key} (${mismatch.kind}): expected [${mismatch.expected.join(", ")}], got [${mismatch.actual.join(", ")}]`,
      );
    }
  }

  if (!updateBaseline && report.ratchetFailures.length > 0) {
    exitCode = 1;
    console.error("\nUntranslated catalog ratchet failures (count rose above baseline):");
    for (const failure of report.ratchetFailures) {
      const allowed = failure.baselineCount ?? 0;
      console.error(
        `  ${failure.app} [${failure.locale}]: ${failure.untranslatedEntries.length} untranslated > baseline ${allowed}`,
      );
      for (const entry of failure.untranslatedEntries) {
        const preview = entry.text.length > 90 ? `${entry.text.slice(0, 87)}...` : entry.text;
        console.error(
          `    ${entry.app} [${entry.locale}] key=${entry.key}: ${JSON.stringify(preview)}`,
        );
      }
    }
    console.error(
      `\nTranslate the new strings (or add intentional proper nouns/technical identifiers to ${ALLOWLIST_RELATIVE_PATH}).`,
    );
  }

  return exitCode;
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  const root = NodePath.resolve(import.meta.dirname, "..");
  process.exitCode = runCli(process.argv.slice(2), root);
}
