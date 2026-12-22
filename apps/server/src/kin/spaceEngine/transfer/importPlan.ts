import {
  KIN_DEFAULT_HOME_CURRENCY,
  KIN_IMPORT_MAX_ROWS,
  KinChatError,
  type KinEngineTransferApplyInput,
  type KinEngineTransferCheck,
  type KinEngineTransferCheckInput,
  type KinEngineTransferLinkAsk,
  type KinEngineTransferLookAlike,
  type KinEngineTransferMapping,
  type KinEngineTransferPreviewRow,
  type KinEngineTransferRowProblem,
  type KinEngineTransferSource,
  type KinImportDateFormat,
  type KinImportUpload,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../../shortHash.ts";
import { cutText } from "../../text.ts";
import { readCsv } from "../../work/importFile.ts";
import { heldImportFile, holdImportFile, releaseImportFile } from "../../work/importUploads.ts";
import { isCurrency } from "../../work/money.ts";
import { fold, matchName } from "../../work/nameMatch.ts";
import type { C, CKind } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/pageBuilder.ts";
import { rightsOf } from "../service/rights.ts";
import { cellOf, titleOf, typeIn, type Lookup } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords, labelOf } from "../service/words.ts";
import type { Cmd, Raw, RawRow } from "../types.ts";
import { guessColumns, transferFields } from "./columns.ts";
import {
  detectDateFormats,
  parseDateTimeCell,
  parseMoneyValue,
  parseNumberCell,
  parseYesNoCell,
} from "./csv.ts";

const MAX_PROBLEMS = 200;
const MAX_ASKS = 200;
const MAX_PREVIEW = 25;
const PAGE_SIZE = 200;
const MAX_SCAN_PAGES = 50;
const MAX_DRY_PASSES = 12;

const AS_PATTERNS: Readonly<Record<string, readonly [RegExp, string]>> = {
  email: [/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/, "This needs an email address."],
  phone: [/^(?=(?:\D*\d){5})[\d\s()+\-.x]+$/, "This needs a phone number."],
  web: [/^https?:\/\/\S+$/, "This needs a web address that starts with http."],
};

const isKinError = Schema.is(KinChatError);
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new KinChatError({ reason: "not_allowed", message });

const numbersOf = (text: string) =>
  fold(text)
    .match(/\p{N}+/gu)
    ?.join(" ") ?? "";

const splitMany = (raw: string) =>
  raw
    .split(/[;,]/)
    .map((one) => one.trim())
    .filter((one) => one !== "");

const readSource = Effect.fn("SpaceTransfer.readSource")(function* (
  asker: SpaceAsker,
  source: KinEngineTransferSource,
) {
  let bytes: Uint8Array;
  let fileName: string | null = null;
  let upload: KinImportUpload | undefined;

  if (source._tag === "paste") {
    bytes = new TextEncoder().encode(source.text);
    fileName = "Pasted data";
  } else if (source._tag === "file") {
    bytes = Buffer.from(source.data, "base64");
    fileName = source.name;
  } else {
    fileName = source.name;
    const held = yield* heldImportFile(asker.orgId, asker.person.personId, source.upload);
    if (held === "gone") {
      return yield* invalid("That file expired on the server. Choose the file again.");
    }
    if (held === "changed") {
      return yield* invalid("The file changed. Choose it again.");
    }
    bytes = held;
    upload = source.upload;
  }

  const parsed = readCsv(bytes);
  if (isKinError(parsed)) return yield* parsed;
  if (parsed.rows.length > KIN_IMPORT_MAX_ROWS) {
    return yield* invalid(`Up to ${KIN_IMPORT_MAX_ROWS} rows can be imported at once.`);
  }
  const hash = sha256Hex(bytes);
  if (source._tag === "file") {
    upload = yield* holdImportFile(asker.orgId, asker.person.personId, bytes, hash);
  }
  return { csv: parsed, hash, fileName, upload };
});

/** Reads every record of `kind` this viewer may open, paged through viewer SQL. */
const readVisibleKind = Effect.fn("SpaceTransfer.visibleKind")(function* (
  asker: SpaceAsker,
  kind: string,
) {
  const rows: Array<RawRow> = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_SCAN_PAGES; page += 1) {
    const answer = yield* asker.store.list(asker.org, asker.who, {
      kind,
      size: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined) break;
    rows.push(...answer.rows);
    cursor = answer.next;
    if (cursor === undefined) break;
  }
  return rows;
});

type LinkCandidate = { readonly id: string; readonly key: string; readonly name: string };
type PersonCandidate = {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly isAgent: boolean;
};

const loadPeople = Effect.fn("SpaceTransfer.people")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{ id: string; handle: string; name: string }>`
    SELECT person_id AS id, handle, display_name AS name FROM kin_people
    WHERE org_id = ${orgId} AND removed_at IS NULL ORDER BY display_name, person_id`;
  const agents = yield* sql<{ id: string; name: string }>`
    SELECT agent_id AS id, display_name AS name FROM kin_agents
    WHERE org_id = ${orgId} AND retired_at IS NULL ORDER BY display_name, agent_id`;
  return [
    ...people.map((p): PersonCandidate => ({
      id: p.id,
      key: p.handle,
      name: p.name,
      isAgent: false,
    })),
    ...agents.map((a): PersonCandidate => ({ id: a.id, key: a.id, name: a.name, isAgent: true })),
  ];
});

const rawEqual = (a: unknown, b: unknown): boolean => {
  const norm = (v: unknown) => {
    if (v === undefined || v === null) return null;
    if (typeof v === "object" && "minor" in v) return (v as { minor: number }).minor;
    return v;
  };
  const na = norm(a);
  const nb = norm(b);
  if (typeof na === "string" && typeof nb === "string") return fold(na) === fold(nb);
  return JSON.stringify(na) === JSON.stringify(nb);
};

const rawTextSummary = (
  kind: CKind,
  values: Readonly<Record<string, unknown>>,
  fallback: string,
): string => {
  const titleField = kind.d.title;
  if (titleField !== undefined && values[titleField] !== undefined && values[titleField] !== null) {
    const val = values[titleField];
    if (typeof val === "string" || typeof val === "number") return String(val);
  }
  return fallback;
};

type PlannedRow = {
  readonly row: number;
  readonly line: number;
  readonly values: Record<string, unknown>;
  readonly stageMove?: string;
  readonly notSameAs?: ReadonlyArray<string>;
};

export type CheckedPlan = {
  readonly check: KinEngineTransferCheck;
  readonly commands: ReadonlyArray<Cmd>;
  readonly fileName: string | null;
  readonly upload: KinImportUpload | undefined;
  readonly kindLabel: string;
};

const stageMoveFor = (
  kind: CKind,
  targetStage: string,
  mayMove: (moveName: string) => boolean,
): string | undefined => {
  const start = kind.stages[0];
  if (start === undefined || targetStage === start) return undefined;
  return Object.entries(kind.d.moves ?? {}).find(
    ([name, move]) =>
      move.from.includes(start) &&
      move.to === targetStage &&
      (move.asks ?? []).length === 0 &&
      mayMove(name),
  )?.[0];
};

const normalizeRawForLookAlike = (
  c: C,
  row: RawRow,
  lookup: Lookup,
): {
  readonly id: string;
  readonly title: string;
  readonly stage: string | null;
  readonly cells: Readonly<Record<string, Raw>>;
} => ({
  id: row.id,
  title: titleOf(c, row, lookup),
  stage: row.stage,
  cells: row.cells,
});

export const planImport = Effect.fn("SpaceTransfer.plan")(function* (
  asker: SpaceAsker,
  input: KinEngineTransferCheckInput,
) {
  const company = yield* asker.store.company(asker.org);
  const outlines = outlinesFor(company);
  const outline = outlines.find((one) => one.space === input.space);
  if (outline === undefined || !outline.kinds.includes(input.kind)) {
    return yield* new KinChatError({ reason: "not_found", message: "You can't open this." });
  }
  const pausedName = isPausedFor(company, input.kind);
  if (pausedName !== undefined) {
    return yield* invalid(
      `${pausedName} is paused, so nothing can be imported until an owner turns it back on.`,
    );
  }
  const { c } = company;
  const kind = c.kinds[input.kind]!;
  const rights = rightsOf(c, asker.who);
  if (!rights.may(input.kind, "add")) {
    return yield* notAllowed("You can't add records here.");
  }

  const fields = transferFields(c, rights, input.kind);
  const fieldByName = new Map(fields.map((f) => [f.name, f]));
  const missingRequiredPermission = Object.values(kind.fields).some(
    (f) => f.d.need === true && f.start === undefined && !fieldByName.has(f.name),
  );
  if (missingRequiredPermission) {
    return yield* notAllowed("Your role can't fill every required field here.");
  }

  const { csv, hash, fileName, upload } = yield* readSource(asker, input.source);
  const batch = `eng-${sha256Hex(`${input.space}:${input.kind}:${hash}`).slice(0, 16)}`;
  const kindLabel = kindWords(input.kind, kind.d as { words?: unknown }).many;

  const guessed = guessColumns(csv.headers, csv.rows, fields, c, input.kind);
  const mapping: KinEngineTransferMapping = input.mapping ?? {
    columns: guessed.map((col) => col.target),
  };

  // Validate mapping targets against this viewer's allowed fields.
  const sanitizedCols = csv.headers.map((_, index) => {
    const chosen = mapping.columns[index] ?? "skip";
    return chosen === "skip" || fieldByName.has(chosen) ? chosen : "skip";
  });
  const effectiveMapping: KinEngineTransferMapping = {
    ...mapping,
    columns: sanitizedCols,
  };
  const columns = guessed.map((col, index) => ({
    ...col,
    target: sanitizedCols[index]!,
    guessed: input.mapping === undefined ? col.guessed : col.target === sanitizedCols[index],
  }));

  const skipSet = new Set(input.skipRows ?? []);
  const edits = input.edits ?? {};
  const linkChoices = input.links ?? {};
  const lookAlikeChoices = input.lookAlikes ?? {};

  const colsFor = (target: string) =>
    sanitizedCols.flatMap((col, idx) => (col === target ? [idx] : []));

  const cellTextFor = (rowIdx: number, csvCells: ReadonlyArray<string>, target: string): string => {
    const edited = edits[String(rowIdx)]?.[target];
    if (edited !== undefined) return edited.trim();
    const indices = colsFor(target);
    if (indices.length === 0) return "";
    const field = fieldByName.get(target);
    const isMulti =
      field !== undefined &&
      (field.kind === "texts" || field.kind === "people" || field.kind === "links");
    if (isMulti) {
      return indices
        .map((idx) => (csvCells[idx] ?? "").trim())
        .filter((val) => val !== "")
        .join("; ");
    }
    return indices.map((idx) => (csvCells[idx] ?? "").trim()).find((val) => val !== "") ?? "";
  };

  // Detect ambiguous dates across all mapped date columns.
  const dateTargets = fields
    .filter((f) => (f.kind === "date" || f.kind === "datetime") && colsFor(f.name).length > 0)
    .map((f) => f.name);
  const dateSamples: Array<string> = [];
  for (let i = 0; i < csv.rows.length; i += 1) {
    const rowIdx = i + 1;
    if (skipSet.has(rowIdx)) continue;
    for (const target of dateTargets) {
      const val = cellTextFor(rowIdx, csv.rows[i]!.cells, target);
      if (val !== "") dateSamples.push(val);
    }
  }
  const detectedDates = detectDateFormats(dateSamples);
  const needsDateFormat =
    effectiveMapping.dateFormat === undefined && detectedDates.formats.length > 1;
  const effectiveDateFormat: KinImportDateFormat | undefined =
    effectiveMapping.dateFormat ??
    (detectedDates.formats.length === 1 ? detectedDates.formats[0] : undefined);

  // Load viewer-scoped candidates for every mapped link field and for the target kind itself.
  const linkTargetsNeeded = new Set<string>([input.kind]);
  for (const field of fields) {
    if ((field.kind === "link" || field.kind === "links") && colsFor(field.name).length > 0) {
      if (field.linkKind !== undefined) linkTargetsNeeded.add(field.linkKind);
    }
  }

  const visibleByKind = new Map<string, ReadonlyArray<RawRow>>();
  const titleIdsNeeded = new Set<string>();
  const peopleIdsNeeded = new Set<string>();
  for (const targetKind of linkTargetsNeeded) {
    const rows = yield* readVisibleKind(asker, targetKind);
    visibleByKind.set(targetKind, rows);
    const tk = c.kinds[targetKind];
    const titleField = tk?.d.title;
    if (titleField !== undefined) {
      const ty = typeIn(tk!, titleField);
      for (const r of rows) {
        const val = r.cells[titleField];
        if (typeof val === "string") {
          if (ty?.t === "link") titleIdsNeeded.add(val);
          if (ty?.t === "person") peopleIdsNeeded.add(val);
        }
      }
    }
  }

  const peopleList = yield* loadPeople(asker.orgId);
  const titlesMap =
    titleIdsNeeded.size > 0
      ? yield* asker.store.titles(asker.org, asker.who, [...titleIdsNeeded])
      : new Map<string, string>();
  const lookup: Lookup = {
    titles: titlesMap,
    people: new Map(peopleList.map((p) => [p.id, p.name])),
    home: asker.home ?? KIN_DEFAULT_HOME_CURRENCY,
  };

  const candidatesByKind = new Map<string, ReadonlyArray<LinkCandidate>>();
  const currencyByRecordId = new Map<string, string>();
  for (const [targetKind, rows] of visibleByKind) {
    candidatesByKind.set(
      targetKind,
      rows.map((r) => ({ id: r.id, key: r.id, name: titleOf(c, r, lookup) })),
    );
    for (const r of rows) {
      if (r.currency !== null && r.currency !== "") currencyByRecordId.set(r.id, r.currency);
    }
  }
  // Resolve link fields before money fields so linked-currency fields inherit their target's currency.
  const orderedFields = [
    ...fields.filter((f) => f.kind === "link" || f.kind === "links"),
    ...fields.filter((f) => f.kind !== "link" && f.kind !== "links"),
  ];

  const existingOwn = (visibleByKind.get(input.kind) ?? []).map((r) =>
    normalizeRawForLookAlike(c, r, lookup),
  );
  const existingOwnCandidates = existingOwn.map((r) => ({
    id: r.id,
    key: r.id,
    name: r.title,
  }));

  const problems: Array<KinEngineTransferRowProblem> = [];
  const linkAsks: Array<KinEngineTransferLinkAsk> = [];
  const lookAlikeAsks: Array<KinEngineTransferLookAlike> = [];
  const preview: Array<KinEngineTransferPreviewRow> = [];
  const planned: Array<PlannedRow> = [];
  let needsCurrency = false;
  let skippedCount = 0;

  const pushProblem = (problem: KinEngineTransferRowProblem) => {
    problems.push(problem);
  };

  const mappedTargets = fields.filter(
    (f) => colsFor(f.name).length > 0 || f.need || f.name === "currency",
  );
  const previewFields = mappedTargets
    .filter((f) => colsFor(f.name).length > 0 || f.need)
    .slice(0, 8);

  // Track in-batch duplicates for unique/same checks.
  const seenUnique = new Map<string, number>();
  const seenSame = new Map<string, number>();

  for (let i = 0; i < csv.rows.length; i += 1) {
    const csvRow = csv.rows[i]!;
    const rowIdx = i + 1;
    const rowKey = String(rowIdx);
    const previewValues: Record<string, string> = {};
    for (const f of previewFields) {
      previewValues[f.name] = cellTextFor(rowIdx, csvRow.cells, f.name);
    }

    if (skipSet.has(rowIdx)) {
      skippedCount += 1;
      if (preview.length < MAX_PREVIEW) {
        preview.push({ row: rowIdx, line: csvRow.line, status: "skipped", values: previewValues });
      }
      continue;
    }

    const rowValues: Record<string, unknown> = {};
    let rowHasProblem = false;
    let rowHasAsk = false;
    let rowCurrency: string | undefined;
    let rowStageMove: string | undefined;
    let rowTargetStage: string | null = kind.stages[0] ?? null;

    // 1. Read row currency first if mapped so money fields use it.
    if (
      kind.cur === "@" &&
      (colsFor("currency").length > 0 || edits[rowKey]?.currency !== undefined)
    ) {
      const rawCur = cellTextFor(rowIdx, csvRow.cells, "currency").toUpperCase();
      if (rawCur !== "") {
        if (!isCurrency(rawCur)) {
          rowHasProblem = true;
          pushProblem({
            row: rowIdx,
            line: csvRow.line,
            field: "currency",
            fieldLabel: "Currency",
            value: rawCur,
            say: "Use a three-letter currency code, such as INR or USD.",
          });
        } else {
          rowCurrency = rawCur;
          rowValues.currency = rawCur;
        }
      } else if (effectiveMapping.currency !== undefined) {
        rowCurrency = effectiveMapping.currency;
        rowValues.currency = effectiveMapping.currency;
      }
    } else if (kind.cur === "@" && effectiveMapping.currency !== undefined) {
      rowCurrency = effectiveMapping.currency;
      rowValues.currency = effectiveMapping.currency;
    }

    // 2. Parse every mapped or edited field (links first so dependent money fields inherit currency).
    for (const field of orderedFields) {
      if (field.name === "currency") continue;
      const hasMappedCol = colsFor(field.name).length > 0;
      const hasEdit = edits[rowKey]?.[field.name] !== undefined;
      if (!hasMappedCol && !hasEdit) {
        if (field.need && !field.hasStart) {
          rowHasProblem = true;
          pushProblem({
            row: rowIdx,
            line: csvRow.line,
            field: field.name,
            fieldLabel: field.label,
            value: "",
            say: `Fill in ${field.label.toLowerCase()} first.`,
          });
        }
        continue;
      }

      const raw = cellTextFor(rowIdx, csvRow.cells, field.name);
      if (raw === "") {
        if (field.need && !field.hasStart) {
          rowHasProblem = true;
          pushProblem({
            row: rowIdx,
            line: csvRow.line,
            field: field.name,
            fieldLabel: field.label,
            value: "",
            say: `Fill in ${field.label.toLowerCase()} first.`,
          });
        }
        continue;
      }

      if (field.name === "stage") {
        const choices = field.choices ?? [];
        const match = choices.find(
          (ch) => fold(ch.id) === fold(raw) || fold(ch.label) === fold(raw),
        );
        if (match === undefined) {
          rowHasProblem = true;
          pushProblem({
            row: rowIdx,
            line: csvRow.line,
            field: "stage",
            fieldLabel: field.label,
            value: raw,
            say: `Choose one of ${choices.map((ch) => ch.label).join(", ")}.`,
            fits: choices.map((ch) => ch.label),
          });
        } else if (match.id !== kind.stages[0]) {
          const moveName = stageMoveFor(kind, match.id, (m) => rights.may(input.kind, m));
          if (moveName === undefined) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: "stage",
              fieldLabel: field.label,
              value: raw,
              say: `New records can't start in "${match.label}".`,
              fits: choices.map((ch) => ch.label),
            });
          } else {
            rowStageMove = moveName;
            rowTargetStage = match.id;
          }
        }
        continue;
      }

      const defField = kind.fields[field.name]!;
      switch (field.kind) {
        case "text": {
          const shape = defField.d.as ? AS_PATTERNS[defField.d.as] : undefined;
          if (shape !== undefined && !shape[0].test(raw)) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: shape[1],
            });
          } else {
            rowValues[field.name] = raw;
          }
          break;
        }
        case "texts": {
          const items = splitMany(raw);
          const shape = defField.d.as ? AS_PATTERNS[defField.d.as] : undefined;
          const bad = shape ? items.find((item) => !shape[0].test(item)) : undefined;
          if (bad !== undefined) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: bad,
              say: shape![1],
            });
          } else if (items.length > 0) {
            rowValues[field.name] = items;
          }
          break;
        }
        case "number": {
          const parsed = parseNumberCell(raw, {
            decimalMark: effectiveMapping.decimalMark,
            places: defField.ty.t === "num" ? defField.ty.places : 0,
            signed: defField.d.signed,
          });
          if (!parsed.ok) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: parsed.say,
            });
          } else {
            rowValues[field.name] = parsed.value;
          }
          break;
        }
        case "money": {
          const homeCurrency = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
          const curRule = defField.ty.t === "money" ? defField.ty.cur : undefined;
          const linkField =
            curRule !== undefined && curRule.startsWith("@")
              ? curRule.slice(1).split(".")[0]
              : undefined;
          const inheritedCurrency =
            curRule === "home"
              ? homeCurrency
              : linkField
                ? typeof rowValues[linkField] === "string"
                  ? currencyByRecordId.get(rowValues[linkField] as string)
                  : undefined
                : undefined;
          const parsed = parseMoneyValue(raw, {
            currency:
              curRule === "home" ? homeCurrency : (inheritedCurrency ?? effectiveMapping.currency),
            rowCurrency: curRule === "home" ? homeCurrency : (inheritedCurrency ?? rowCurrency),
            fallbackCurrency: homeCurrency,
            decimalMark: effectiveMapping.decimalMark,
            signed: defField.d.signed,
          });
          if (!parsed.ok) {
            if (parsed.needsCurrency) needsCurrency = true;
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: parsed.say,
            });
          } else {
            rowValues[field.name] = { minor: parsed.minor, currency: parsed.currency };
            if (kind.cur === "@" && rowValues.currency === undefined) {
              rowValues.currency = parsed.currency;
              rowCurrency = parsed.currency;
            }
          }
          break;
        }
        case "date":
        case "datetime": {
          if (needsDateFormat) {
            rowHasAsk = true;
            break;
          }
          const parsed = parseDateTimeCell(raw, effectiveDateFormat, field.kind === "datetime");
          if (parsed === undefined) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: "This doesn't read as a date (use YYYY-MM-DD).",
            });
          } else {
            rowValues[field.name] = parsed;
          }
          break;
        }
        case "choice": {
          const choices = field.choices ?? [];
          const match = choices.find(
            (ch) => fold(ch.id) === fold(raw) || fold(ch.label) === fold(raw),
          );
          if (match === undefined) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: `Choose one of ${choices.map((ch) => ch.label).join(", ")}.`,
              fits: choices.map((ch) => ch.label),
            });
          } else {
            rowValues[field.name] = match.id;
          }
          break;
        }
        case "yesno": {
          const parsed = parseYesNoCell(raw);
          if (parsed === undefined) {
            rowHasProblem = true;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: field.name,
              fieldLabel: field.label,
              value: raw,
              say: "Choose Yes or No.",
              fits: ["Yes", "No"],
            });
          } else {
            rowValues[field.name] = parsed;
          }
          break;
        }
        case "person":
        case "people": {
          const allowsAgents = (defField.d as { readonly agents?: boolean }).agents === true;
          const pool = peopleList.filter((p) => allowsAgents || !p.isAgent);
          const items = field.kind === "people" ? splitMany(raw) : [raw];
          const resolvedIds: Array<string> = [];
          for (const one of items) {
            const clean = one.replace(/^@/, "");
            const exactId = pool.find(
              (p) => p.id === clean || p.key.toLowerCase() === clean.toLowerCase(),
            );
            if (exactId !== undefined) {
              resolvedIds.push(exactId.id);
              continue;
            }
            const matched = matchName(clean, pool);
            if (matched._tag === "found") {
              resolvedIds.push(matched.item.id);
            } else if (matched._tag === "ambiguous") {
              rowHasProblem = true;
              pushProblem({
                row: rowIdx,
                line: csvRow.line,
                field: field.name,
                fieldLabel: field.label,
                value: one,
                say: `"${one}" matches more than one person.`,
                fits: matched.items.slice(0, 5).map((p) => p.name),
              });
            } else {
              rowHasProblem = true;
              pushProblem({
                row: rowIdx,
                line: csvRow.line,
                field: field.name,
                fieldLabel: field.label,
                value: one,
                say: `No one on the team is named "${one}".`,
                ...(matched.nearest.length > 0 ? { fits: matched.nearest.map((p) => p.name) } : {}),
              });
            }
          }
          if (!rowHasProblem && resolvedIds.length > 0) {
            rowValues[field.name] = field.kind === "people" ? resolvedIds : resolvedIds[0]!;
          }
          break;
        }
        case "link":
        case "links": {
          const targetKind = field.linkKind;
          const candidates = targetKind ? (candidatesByKind.get(targetKind) ?? []) : [];
          const targetOne =
            targetKind && c.kinds[targetKind]
              ? kindWords(
                  targetKind,
                  c.kinds[targetKind]!.d as { words?: unknown },
                ).one.toLowerCase()
              : "record";
          const chosenId = linkChoices[rowKey]?.[field.name];
          if (field.kind === "link" && chosenId !== undefined) {
            const valid = candidates.find((cand) => cand.id === chosenId);
            if (valid !== undefined) {
              rowValues[field.name] = valid.id;
              break;
            }
          }
          const items = field.kind === "links" ? splitMany(raw) : [raw];
          const resolvedIds: Array<string> = [];
          for (const one of items) {
            const matched = matchName(one, candidates);
            if (matched._tag === "found") {
              resolvedIds.push(matched.item.id);
            } else if (matched._tag === "ambiguous" && field.kind === "link") {
              rowHasAsk = true;
              if (linkAsks.length < MAX_ASKS) {
                linkAsks.push({
                  row: rowIdx,
                  line: csvRow.line,
                  field: field.name,
                  fieldLabel: field.label,
                  typed: one,
                  candidates: matched.items.slice(0, 10).map((item) => ({
                    id: item.id,
                    title: item.name,
                  })),
                });
              }
            } else {
              rowHasProblem = true;
              pushProblem({
                row: rowIdx,
                line: csvRow.line,
                field: field.name,
                fieldLabel: field.label,
                value: one,
                say:
                  matched._tag === "ambiguous"
                    ? `"${one}" matches more than one ${targetOne}.`
                    : `No ${targetOne} named "${one}" was found.`,
                ...(matched._tag === "ambiguous"
                  ? { fits: matched.items.slice(0, 5).map((item) => item.name) }
                  : matched.nearest.length > 0
                    ? { fits: matched.nearest.map((item) => item.name) }
                    : {}),
              });
            }
          }
          if (!rowHasProblem && !rowHasAsk && resolvedIds.length > 0) {
            rowValues[field.name] = field.kind === "links" ? resolvedIds : resolvedIds[0]!;
          }
          break;
        }
      }
    }

    // 3. In-batch duplicate detection and existing look-alikes.
    let notSameAs: ReadonlyArray<string> | undefined;
    if (!rowHasProblem && !rowHasAsk) {
      // Check in-batch unique duplicate.
      if (kind.unique !== undefined) {
        const keyParts = kind.unique.fields.map((f) => rowValues[f]);
        if (keyParts.every((v) => v !== undefined && v !== null && v !== "")) {
          const sig = toJson(keyParts.map((v) => (typeof v === "string" ? fold(v) : v)));
          const priorRow = seenUnique.get(sig);
          if (priorRow !== undefined) {
            rowHasProblem = true;
            const firstField = kind.unique.fields[0]!;
            pushProblem({
              row: rowIdx,
              line: csvRow.line,
              field: firstField,
              fieldLabel: labelOf(firstField, kind.fields[firstField]?.d as { words?: unknown }),
              value: String(rowValues[firstField] ?? ""),
              say: `Row ${priorRow} in this file already has the same value (${kind.unique.say}).`,
            });
          } else {
            seenUnique.set(sig, rowIdx);
          }
        }
      }

      // Check in-batch `same` duplicate.
      if (!rowHasProblem && kind.same !== undefined) {
        const keyParts = kind.same.fields.map((f) => rowValues[f]);
        if (keyParts.every((v) => v !== undefined && v !== null && v !== "")) {
          const sig = toJson(
            keyParts.map((v) =>
              typeof v === "object" && v !== null && "minor" in v
                ? (v as { minor: number }).minor
                : typeof v === "string"
                  ? fold(v)
                  : v,
            ),
          );
          const priorRow = seenSame.get(sig);
          if (priorRow !== undefined && lookAlikeChoices[rowKey] !== "add") {
            if (lookAlikeChoices[rowKey] === "skip") {
              skippedCount += 1;
              if (preview.length < MAX_PREVIEW) {
                preview.push({
                  row: rowIdx,
                  line: csvRow.line,
                  status: "skipped",
                  values: previewValues,
                });
              }
              continue;
            }
            rowHasAsk = true;
            if (lookAlikeAsks.length < MAX_ASKS) {
              lookAlikeAsks.push({
                row: rowIdx,
                line: csvRow.line,
                reason: `Matches row ${priorRow} in this same import.`,
                incoming: rawTextSummary(kind, rowValues, `Row ${rowIdx}`),
                existing: [],
                uniqueBlock: false,
              });
            }
          } else {
            seenSame.set(sig, rowIdx);
          }
        }
      }

      // Check existing visible records: `same`, `unique`, or fuzzy title match.
      if (!rowHasProblem && !rowHasAsk) {
        let matchedExisting: ReadonlyArray<{ id: string; title: string; detail?: string }> = [];
        let reason = "";
        let uniqueBlock = false;

        if (kind.same !== undefined) {
          const hits = existingOwn.filter((ex) =>
            kind.same!.fields.every((f) => rawEqual(ex.cells[f], rowValues[f])),
          );
          if (hits.length > 0) {
            matchedExisting = hits.slice(0, 5).map((h) => ({ id: h.id, title: h.title }));
            reason = "Looks like a record already here.";
          }
        }

        if (matchedExisting.length === 0 && kind.unique !== undefined) {
          const allFilled = kind.unique.fields.every(
            (f) => rowValues[f] !== undefined && rowValues[f] !== null && rowValues[f] !== "",
          );
          if (allFilled) {
            const hits = existingOwn.filter((ex) =>
              kind.unique!.fields.every((f) => rawEqual(ex.cells[f], rowValues[f])),
            );
            if (hits.length > 0) {
              matchedExisting = hits.slice(0, 5).map((h) => ({ id: h.id, title: h.title }));
              reason = kind.unique.say;
              uniqueBlock =
                kind.unique.where === undefined || hits.some((h) => h.stage === rowTargetStage);
            }
          }
        }

        const titleField = kind.d.title;
        if (
          matchedExisting.length === 0 &&
          titleField !== undefined &&
          typeof rowValues[titleField] === "string" &&
          kind.fields[titleField]?.ty.t === "text"
        ) {
          const incomingTitle = rowValues[titleField] as string;
          const incomingNums = numbersOf(incomingTitle);
          const match = matchName(incomingTitle, existingOwnCandidates);
          const candidates =
            match._tag === "found" ? [match.item] : match._tag === "ambiguous" ? match.items : [];
          const close = candidates.filter((cand) => numbersOf(cand.name) === incomingNums);
          if (close.length > 0) {
            matchedExisting = close.slice(0, 5).map((cnd) => ({ id: cnd.id, title: cnd.name }));
            reason = close.some((cnd) => fold(cnd.name) === fold(incomingTitle))
              ? "There is already one with this name."
              : "Looks close to an existing name.";
          }
        }

        if (matchedExisting.length > 0) {
          const decision = lookAlikeChoices[rowKey];
          if (decision === "skip") {
            skippedCount += 1;
            if (preview.length < MAX_PREVIEW) {
              preview.push({
                row: rowIdx,
                line: csvRow.line,
                status: "skipped",
                values: previewValues,
              });
            }
            continue;
          }
          if (decision === "add" && !uniqueBlock) {
            notSameAs = matchedExisting.map((one) => one.id);
          } else {
            rowHasAsk = true;
            if (lookAlikeAsks.length < MAX_ASKS) {
              lookAlikeAsks.push({
                row: rowIdx,
                line: csvRow.line,
                reason,
                incoming: rawTextSummary(kind, rowValues, `Row ${rowIdx}`),
                existing: matchedExisting,
                uniqueBlock,
              });
            }
          }
        }
      }
    }

    if (!rowHasProblem && !rowHasAsk) {
      planned.push({
        row: rowIdx,
        line: csvRow.line,
        values: rowValues,
        ...(rowStageMove === undefined ? {} : { stageMove: rowStageMove }),
        ...(notSameAs === undefined ? {} : { notSameAs }),
      });
    }

    if (preview.length < MAX_PREVIEW) {
      preview.push({
        row: rowIdx,
        line: csvRow.line,
        status: rowHasProblem ? "problem" : rowHasAsk ? "ask" : "ok",
        values: previewValues,
      });
    }
  }

  // Build commands for all planned rows and verify every rule via dry-run `store.act`.
  const buildCommands = (rows: ReadonlyArray<PlannedRow>) => {
    const commands: Array<Cmd> = [];
    const stepToRow: Array<PlannedRow> = [];
    for (const item of rows) {
      commands.push({
        do: "add",
        kind: input.kind,
        as: `r${item.row}`,
        with: item.values,
        ...(item.notSameAs === undefined ? {} : { notSameAs: item.notSameAs }),
      });
      stepToRow.push(item);
      if (item.stageMove !== undefined) {
        commands.push({
          do: "move",
          id: `$r${item.row}`,
          by: item.stageMove,
        });
        stepToRow.push(item);
      }
    }
    return { commands, stepToRow };
  };

  let remaining = planned;
  for (let pass = 0; pass < MAX_DRY_PASSES && remaining.length > 0; pass += 1) {
    const { commands, stepToRow } = buildCommands(remaining);
    const outcome = yield* asker.store.act(asker.org, asker.who, {
      requestId: `transfer-dry:${batch}:${pass}:${remaining.length}`,
      via: "import-check",
      commands,
      dry: true,
    });
    if ("ok" in outcome) break;
    const hitRow = stepToRow[outcome.step] ?? remaining[0]!;
    if ("ask" in outcome) {
      const titles = yield* asker.store.titles(asker.org, asker.who, outcome.ask);
      const existing = outcome.ask.map((id) => ({ id, title: titles.get(id) ?? id }));
      if (lookAlikeAsks.length < MAX_ASKS) {
        lookAlikeAsks.push({
          row: hitRow.row,
          line: hitRow.line,
          reason: "Looks like a record already here.",
          incoming: rawTextSummary(kind, hitRow.values, `Row ${hitRow.row}`),
          existing,
          uniqueBlock: false,
        });
      }
      const pRow = preview.find((p) => p.row === hitRow.row);
      if (pRow) (pRow as { status: KinEngineTransferPreviewRow["status"] }).status = "ask";
    } else {
      const fieldName = outcome.field;
      const defField = fieldName ? kind.fields[fieldName] : undefined;
      const cellVal = fieldName
        ? cellTextFor(hitRow.row, csv.rows[hitRow.row - 1]!.cells, fieldName)
        : "";
      pushProblem({
        row: hitRow.row,
        line: hitRow.line,
        ...(fieldName && fieldByName.has(fieldName) ? { field: fieldName } : {}),
        ...(fieldName
          ? { fieldLabel: labelOf(fieldName, defField?.d as { words?: unknown }) }
          : {}),
        value: cellVal,
        say: outcome.no,
      });
      const pRow = preview.find((p) => p.row === hitRow.row);
      if (pRow) (pRow as { status: KinEngineTransferPreviewRow["status"] }).status = "problem";
    }
    remaining = remaining.filter((item) => item.row !== hitRow.row);
  }

  const finalCommands = buildCommands(remaining).commands;
  const hasAsks =
    needsDateFormat || needsCurrency || linkAsks.length > 0 || lookAlikeAsks.length > 0;
  const ready =
    problems.length === 0 &&
    !hasAsks &&
    remaining.length > 0 &&
    remaining.length === planned.length;

  const fingerprint = sha256Hex(
    toJson({
      batch,
      definition: company.definition,
      kind: input.kind,
      commands: finalCommands,
      skippedCount,
    }),
  );

  const shownProblems = problems.slice(0, MAX_PROBLEMS);
  const check: KinEngineTransferCheck = {
    batch,
    space: input.space,
    kind: input.kind,
    kindLabel,
    rows: csv.rows.length,
    ...(upload === undefined ? {} : { upload }),
    fields: [...fields],
    columns,
    mapping: effectiveMapping,
    ready,
    willAdd: remaining.length,
    skippedCount,
    asks: {
      ...(needsDateFormat ? { dateFormat: true, dateExamples: [...detectedDates.examples] } : {}),
      ...(needsCurrency ? { currency: true } : {}),
      links: linkAsks,
      lookAlikes: lookAlikeAsks,
    },
    problems: shownProblems,
    moreProblems: Math.max(0, problems.length - shownProblems.length),
    preview,
    fingerprint,
  };

  return { check, commands: finalCommands, fileName, upload, kindLabel };
});

export const applyImport = Effect.fn("SpaceTransfer.apply")(function* (
  asker: SpaceAsker,
  input: KinEngineTransferApplyInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const checked = yield* planImport(asker, {
    orgId: input.orgId,
    space: input.space,
    kind: input.kind,
    source: input.source,
    mapping: input.mapping,
    ...(input.edits === undefined ? {} : { edits: input.edits }),
    ...(input.skipRows === undefined ? {} : { skipRows: input.skipRows }),
    ...(input.links === undefined ? {} : { links: input.links }),
    ...(input.lookAlikes === undefined ? {} : { lookAlikes: input.lookAlikes }),
  });

  if (checked.check.batch !== input.batch) {
    return yield* invalid(
      "The file changed since it was checked. Check it again before importing.",
    );
  }
  if (!checked.check.ready) {
    return yield* invalid("Some rows still need a fix or a choice before importing.");
  }
  if (checked.check.fingerprint !== input.fingerprint) {
    return yield* invalid(
      "Records or settings changed since you checked. Check again before importing.",
    );
  }

  // All or none in one atomic `store.act` transaction.
  const outcome = yield* asker.store.act(asker.org, asker.who, {
    requestId: `transfer:${input.batch}:${input.requestId}`,
    via: `import:${input.batch}`,
    commands: checked.commands,
  });

  if ("ask" in outcome) {
    return yield* invalid(
      "A look-alike record appeared while importing. Check again before importing.",
    );
  }
  if ("no" in outcome) {
    return yield* invalid(outcome.no);
  }

  const addedIds = [
    ...new Set(outcome.wrote.filter((w) => w.kind === input.kind).map((w) => w.id)),
  ];

  // Record batch metadata durably so `runs` and `undo` find every batch across restarts.
  const now = yield* Clock.currentTimeMillis;
  const meta = toJson({
    batch: input.batch,
    space: input.space,
    kind: input.kind,
    file: checked.fileName,
    by: asker.person.personId,
    added: addedIds.length,
    ids: addedIds,
  });
  yield* sql`INSERT INTO kin_engine_requests (org_id, request_id, asked, seq, wrote, at)
    VALUES (${asker.orgId}, ${`transfer-meta:${input.batch}`}, ${meta}, ${outcome.seq}, ${toJson(addedIds)}, ${now})
    ON CONFLICT (org_id, request_id) DO NOTHING`;

  if (checked.upload !== undefined) {
    yield* releaseImportFile(checked.upload);
  }

  return {
    batch: input.batch,
    space: input.space,
    kind: input.kind,
    kindLabel: checked.kindLabel,
    added: addedIds.length,
    skipped: checked.check.skippedCount,
    seq: outcome.seq,
    ids: addedIds,
    repeat: outcome.repeat,
  };
});

/** Small helper exported for tests: formats a cell value into a plain display preview. */
export const previewCellText = (
  c: C,
  kindName: string,
  fieldName: string,
  value: Raw,
  lookup: Lookup,
): string => {
  const ty = typeIn(c.kinds[kindName]!, fieldName);
  if (ty === undefined) return "";
  const cell = cellOf(ty, value, null, lookup);
  if (cell === null) return "";
  if (typeof cell === "string" || typeof cell === "number") return String(cell);
  if (typeof cell === "boolean") return cell ? "Yes" : "No";
  if (cell._tag === "links") return cell.to.map((one) => one.title).join(", ");
  if (cell._tag === "people") return cell.who.map((one) => one.name).join(", ");
  if (cell._tag === "texts") return cell.texts.join(", ");
  return cutText(JSON.stringify(cell), 60);
};
