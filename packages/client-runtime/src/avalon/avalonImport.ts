import {
  formatAvalonWhen,
  AVALON_CURRENCY_CODES,
  AVALON_IMPORT_MAX_FILE_BYTES,
  avalonBytesText,
  type AvalonImportApplied,
  type AvalonImportCheck,
  type AvalonImportClientDecision,
  type AvalonImportDateFormat,
  type AvalonImportDecisions,
  type AvalonImportFile,
  type AvalonImportFileInput,
  type AvalonImportLeftOut,
  type AvalonImportMapping,
  type AvalonImportRun,
  type AvalonImportRunning,
  type AvalonImportTarget,
  type AvalonImportUndone,
  type AvalonImportUpload,
  type AvalonShell,
  AvalonChatError,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { msg, type M } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { avalonSectionNamed } from "./avalonShell.ts";

/** Every word the import screens show, on the web and the phone alike. */
export const AVALON_IMPORT = {
  entry: "Import a file",
  steps: ["File", "Columns", "Check", "Done"] as const,
  title: "Bring in your clients and deals",
  intro:
    "A spreadsheet saved as CSV, or the export of the CRM you use now. Nothing is added until you check it.",
  drop: "Drop a file here, or",
  choose: "choose one",
  chooseFile: "Choose a file",
  /** A file shared into Avalon from another app, read only when this is pressed. */
  checkFile: (name: string) => `Check ${name}`,
  limits: "CSV, up to 50,000 rows",
  earlier: "Earlier imports",
  noneEarlier: "Nothing imported yet.",
  undo: "Undo this import",
  undoing: "Taking the import away…",
  reading: "Reading the file…",
  columnsIntro: "Avalon Flow matched your columns by their names. Change any that are wrong.",
  yourColumn: "Your column",
  unnamed: "(no header)",
  firstValue: "First value",
  goesTo: "Goes to",
  kindHint: "Prospect, Lead → prospect; anything else → client",
  notImported: "Not imported",
  currencyAsk: "Values without a currency are in",
  currencyPick: "Pick a currency",
  otherCurrency: "Another currency…",
  currencyCode: "Its three-letter code, such as the one on your bank statement",
  dateAsk: "Days like",
  dateAskAfter: "are written",
  dayFirst: "Day first",
  monthFirst: "Month first",
  whatWillHappen: "What will happen",
  matchesTitle: "Matches what you have",
  matchesHint: msg(
    "Choose an existing company to fill in missing details without replacing yours.",
  ),
  inFile: "In the file",
  inAvalon: "Already in Avalon Flow",
  matchedBy: "Matched by",
  sameCompany: "Same company",
  newOne: "A new one",
  leaveOut: "Leave these rows out",
  decide: "Decide",
  needLook: "Need a look",
  keeps: "Avalon Flow keeps your",
  leftOut: "Left out",
  back: "Back",
  import: "Import",
  updateHost: "Update the Avalon Flow host and check this file again before importing.",
  decideFirst: "Decide the rows marked Decide first.",
  imported: "Imported",
  noticed: "What Avalon Flow noticed",
  openDeals: "Open the Deals board",
  undoAfter:
    "Undo removes what this import made that nobody has changed since. It stays possible from Clients → Add → Import a file.",
  another: "Import another file",
  undone: "Undone",
  close: "Close",
  onlyOwner: "Only an owner brings a file in.",
} as const;

export const AVALON_IMPORT_TARGET_LABELS: Readonly<Record<AvalonImportTarget, string>> = {
  skip: "Leave out",
  "client.name": "Client name",
  "client.kind": "Prospect or client",
  "client.address": "Address",
  "client.notes": "Notes",
  "client.source": "Came from",
  "client.tags": "Tags",
  "contact.name": "Contact name",
  "contact.role": "Contact role",
  "contact.email": "Contact email",
  "contact.phone": "Contact phone",
  "deal.title": "Deal",
  "deal.stage": "Deal stage",
  "deal.value": "Deal value",
  "deal.currency": "Deal currency",
  "deal.expected": "Expected",
  owner: "Looked after by",
};
/** The choices in each column's menu, in the order a person reads them. */
export const AVALON_IMPORT_TARGETS: ReadonlyArray<AvalonImportTarget> = [
  "client.name",
  "client.kind",
  "contact.name",
  "contact.email",
  "contact.phone",
  "contact.role",
  "deal.title",
  "deal.value",
  "deal.currency",
  "deal.stage",
  "deal.expected",
  "owner",
  "client.source",
  "client.notes",
  "client.address",
  "client.tags",
  "skip",
];
export const AVALON_IMPORT_DATE_FORMATS: ReadonlyArray<{
  readonly id: AvalonImportDateFormat;
  readonly label: string;
}> = [
  { id: "dmy", label: AVALON_IMPORT.dayFirst },
  { id: "mdy", label: AVALON_IMPORT.monthFirst },
];
/** Show the host's two readings of the same source cell, never a second client-side parser. */
export function avalonImportDecimalChoice(check: AvalonImportCheck | null, resolve: M) {
  const example = check?.asks.amountExamples?.[0];
  if (
    !check?.checked ||
    !check.mapping.columns.includes("deal.value") ||
    (!check.asks.decimalMark && !example)
  )
    return null;
  const dot = resolve(msg("Decimal point (.)"));
  const comma = resolve(msg("Decimal comma (,)"));
  const mark = check.mapping.decimalMark;
  const preview = mark
    ? check.asks.amountExamples
        ?.slice(1)
        .map((cell) =>
          resolve(
            msg`Row ${{ line: cell.line }}: “${{ source: cell.source }}” → ${{ amount: mark === "." ? cell.dot : cell.comma }}`,
          ),
        )
    : undefined;
  return {
    title: example
      ? resolve(msg`Row ${{ line: example.line }}: what does “${{ source: example.source }}” mean?`)
      : resolve(msg("Which decimal separator does this file use?")),
    detail: [
      resolve(msg("This choice applies to all ambiguous deal values in this file.")),
      ...(preview ?? []),
    ].join("\n"),
    options: [
      { id: "." as const, label: example?.dot ?? dot, note: example ? dot : undefined },
      { id: "," as const, label: example?.comma ?? comma, note: example ? comma : undefined },
    ],
  };
}

/** A changed amount column or currency can give the same punctuation a new meaning. */
export function avalonImportRemap(
  mapping: AvalonImportMapping,
  change: { index: number; target: AvalonImportTarget } | { currency: string },
): AvalonImportMapping {
  const { decimalMark: _previous, ...rest } = mapping;
  if ("currency" in change) return { ...rest, currency: change.currency };
  return {
    ...rest,
    columns: mapping.columns.map((one, i) => (i === change.index ? change.target : one)),
  };
}

/** The company's own currency first, then every other Avalon knows. */
export const avalonImportCurrencies = (home: string): ReadonlyArray<string> => [
  home,
  ...[...AVALON_CURRENCY_CODES].filter((code) => code !== home).sort(),
];

/** Said before the file is sent, in the host's own sentence. */
export const avalonImportTooBig = (bytes: number) =>
  bytes > AVALON_IMPORT_MAX_FILE_BYTES
    ? `The file is over ${avalonBytesText(AVALON_IMPORT_MAX_FILE_BYTES)}; Avalon Flow takes up to ${avalonBytesText(AVALON_IMPORT_MAX_FILE_BYTES)} at a time. Split it into smaller files and import each.`
    : null;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** A file's bytes as the request carries them. */
export const avalonImportBase64 = (bytes: Uint8Array) => {
  const out: Array<string> = [];
  for (let index = 0; index < bytes.length; index += 3) {
    const [a, b, c] = [bytes[index]!, bytes[index + 1], bytes[index + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out.push(
      B64[(n >> 18) & 63]! +
        B64[(n >> 12) & 63]! +
        (b === undefined ? "=" : B64[(n >> 6) & 63]!) +
        (c === undefined ? "=" : B64[n & 63]!),
    );
  }
  return out.join("");
};

const number = (value: number) => value.toLocaleString();
const plural = (count: number, one: string, many: string) =>
  `${number(count)} ${count === 1 ? one : many}`;
const listed = (parts: ReadonlyArray<string>) =>
  parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;

export const avalonImportProgress = (doing: "reading" | "checking" | "importing", rows: number) =>
  doing === "reading"
    ? AVALON_IMPORT.reading
    : `${doing === "checking" ? "Checking" : "Importing"} ${plural(rows, "row", "rows")}…`;
/** How far a check, import or undo is, from the host's own count; null before it has one. */
export const avalonImportRunningLine = (running: AvalonImportRunning) =>
  running.of === 0
    ? null
    : running.action === "check"
      ? `Checking ${number(running.done)} of ${plural(running.of, "row", "rows")}`
      : running.action === "apply"
        ? `Adding ${number(running.done)} of ${plural(running.of, "row", "rows")}`
        : `Taking away ${number(running.done)} of ${plural(running.of, "record", "records")}`;
/** Someone's run, as anyone opening Import sees it: who, which file, how far. */
export const avalonImportRunningByLine = (running: AvalonImportRunning, by: string) =>
  [
    by,
    running.file ?? running.batch,
    avalonImportRunningLine(running) ??
      (running.action === "check"
        ? "Checking…"
        : running.action === "apply"
          ? "Importing…"
          : AVALON_IMPORT.undoing),
  ].join(" · ");
/** A run of `action` on `batch` going on now, if the host is running one. */
export const avalonImportRunningOf = (
  running: ReadonlyArray<AvalonImportRunning> | undefined,
  action: AvalonImportRunning["action"],
  batch: string | null,
) => (running ?? []).find((one) => one.action === action && one.batch === batch) ?? null;
/** Whether an import or undo runs now: a second one waits for it. */
export const avalonImportWriting = (running: ReadonlyArray<AvalonImportRunning> | undefined) =>
  (running ?? []).some((one) => one.action !== "check");
/** An import or its undo that stopped part way, and what brings in or takes away the rest. */
export const avalonImportStoppedLines = (run: AvalonImportRun) => [
  ...(run.stopped === undefined
    ? []
    : [
        `Stopped after ${number(run.stopped.done)} of ${plural(run.stopped.of, "row", "rows")} when Avalon Flow stopped. Import the file again to bring in the rest, or undo what came in.`,
      ]),
  ...(run.undoStopped === undefined || run.undone !== null
    ? []
    : [
        `The undo stopped after ${number(run.undoStopped.done)} of ${plural(run.undoStopped.of, "record", "records")} when Avalon Flow stopped. Undo it again to take the rest away.`,
      ]),
];
export const avalonImportFileLine = (name: string, rows: number) =>
  `${name} · ${plural(rows, "row", "rows")}`;
export const avalonImportCheckButton = (rows: number) => `Check ${plural(rows, "row", "rows")}`;

/** The choices a person made on the Check step, beside what the host decided by itself. */
export interface AvalonImportChoices {
  readonly clients: Readonly<Record<string, AvalonImportClientDecision>>;
  readonly stages: Readonly<Record<string, string>>;
}
export const AVALON_IMPORT_NO_CHOICES: AvalonImportChoices = { clients: {}, stages: {} };
const foldStage = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** What a near match, a match, or an unknown stage stands at now. */
export const avalonImportClientChoice = (
  row: AvalonImportCheck["matches"][number] | AvalonImportCheck["decide"][number],
  choices: AvalonImportChoices,
): AvalonImportClientDecision | null =>
  choices.clients[row.source] ?? (row.decision === "same" && "key" in row ? row.key : row.decision);
export const avalonImportStageChoice = (
  check: AvalonImportCheck,
  choices: AvalonImportChoices,
  value: string,
): string | null =>
  choices.stages[foldStage(value)] ??
  check.stages.find((one) => one.value === value)?.decision ??
  null;

/** The decisions the host reads, keyed as it keys them. */
export const avalonImportDecisions = (choices: AvalonImportChoices): AvalonImportDecisions => ({
  ...(Object.keys(choices.clients).length === 0 ? {} : { clients: choices.clients }),
  ...(Object.keys(choices.stages).length === 0 ? {} : { stages: choices.stages }),
});
export const avalonImportChooseStage = (
  choices: AvalonImportChoices,
  value: string,
  stage: string,
): AvalonImportChoices => ({
  ...choices,
  stages: { ...choices.stages, [foldStage(value)]: stage },
});
export const avalonImportChooseClient = (
  choices: AvalonImportChoices,
  source: string,
  decision: AvalonImportClientDecision,
): AvalonImportChoices => ({ ...choices, clients: { ...choices.clients, [source]: decision } });

export const avalonImportCandidate = (
  one: AvalonImportCheck["decide"][number]["candidates"][number],
) => `${one.key} · ${one.name}`;

export function avalonImportClientOptions(
  row: AvalonImportCheck["matches"][number] | AvalonImportCheck["decide"][number],
) {
  const near = "candidates" in row;
  const same = near
    ? row.candidates.map((one) => ({
        id: one.key,
        label: avalonImportCandidate(one),
      }))
    : [{ id: row.key, label: AVALON_IMPORT.sameCompany }];
  return [
    ...same,
    ...((near ? row.name !== "" : row.canCreate)
      ? [{ id: "new", label: AVALON_IMPORT.newOne }]
      : []),
    { id: "skip", label: AVALON_IMPORT.leaveOut },
  ];
}

/** Whether Import may run: checked, nothing asked, and every row marked Decide decided. */
export const avalonImportReady = (
  check: AvalonImportCheck,
  choices: AvalonImportChoices,
  mapping = check.mapping,
) =>
  check.checked &&
  !!check.clientReview &&
  // The server echoes the confirmed mapping. A failed recheck leaves a different draft.
  mapping === check.mapping &&
  !check.asks.decimalMark &&
  !check.asks.currency &&
  !check.asks.dateFormat &&
  check.matches.every((one) => {
    const picked = avalonImportClientChoice(one, choices);
    return (
      picked === (one.decision === "same" ? one.key : one.decision) &&
      (picked !== "new" || one.canCreate)
    );
  }) &&
  check.decide.every(
    (one) => one.decision !== null && choices.clients[one.source] === one.decision,
  ) &&
  check.stages.every((one) => avalonImportStageChoice(check, choices, one.value) !== null);

/** The section below client matches only lists unknown stages and owners. */
export const avalonImportOtherIssues = (check: AvalonImportCheck) =>
  check.stages.reduce((sum, one) => sum + one.rows, 0) + check.ownersUnknown;

export const avalonImportNeedsLook = (check: AvalonImportCheck) =>
  check.decide.reduce((sum, one) => sum + (one.decision === null ? one.rows : 0), 0) +
  avalonImportOtherIssues(check);

export const avalonImportTiles = (check: AvalonImportCheck, shell?: AvalonShell | null) => [
  { id: "prospects", value: check.will.prospects, label: "new prospects", alert: false },
  {
    id: "clients",
    value: check.will.clients,
    label: avalonSectionNamed(shell, "new clients"),
    alert: false,
  },
  { id: "contacts", value: check.will.contacts, label: "new contacts", alert: false },
  { id: "deals", value: check.will.deals, label: "new deals", alert: false },
  { id: "matched", value: check.matched, label: "match what you have", alert: false },
  {
    id: "look",
    value: avalonImportNeedsLook(check),
    label: "need a look",
    alert: avalonImportNeedsLook(check) > 0,
  },
];

export const avalonImportMatchName = (match: AvalonImportCheck["matches"][number]) =>
  match.name === match.existing ? match.existing : `${match.name} → ${match.existing}`;
export const avalonImportMatchedBy = (match: AvalonImportCheck["matches"][number]) =>
  `${AVALON_IMPORT.matchedBy} ${match.by === "name" ? "name" : match.detail} · ${match.key}`;
export const avalonImportStageLine = (stage: AvalonImportCheck["stages"][number]) =>
  stage.value === ""
    ? `${plural(stage.rows, "deal has", "deals have")} no stage.`
    : `${plural(stage.rows, "row has", "rows have")} stage "${stage.value}", which isn't one of your stages.`;
export const avalonImportStagePick = (stage: { readonly name: string }) =>
  `Put them in ${stage.name}`;
export const avalonImportOwnersLine = (count: number) =>
  `${plural(count, "row names", "rows name")} an owner who isn't on the team. They'll be looked after by you.`;
export const avalonImportKeptLine = (kept: ReadonlyArray<string>) =>
  `${AVALON_IMPORT.keeps} ${listed(kept)}.`;
export const avalonImportLeftOutLine = (item: AvalonImportLeftOut) =>
  item.line === null ? item.reason : `Line ${number(item.line)}: ${item.reason}`;
export const avalonImportMoreLine = (more: number) =>
  more === 0 ? null : `And ${plural(more, "more line", "more lines")}.`;

const countsParts = (
  counts: {
    readonly prospects?: number;
    readonly clients: number;
    readonly contacts: number;
    readonly deals: number;
    readonly other?: number;
  },
  shell: AvalonShell | null | undefined,
) => [
  ...(counts.prospects === undefined || counts.prospects === 0
    ? []
    : [plural(counts.prospects, "prospect", "prospects")]),
  ...(counts.clients === 0
    ? []
    : [avalonSectionNamed(shell, plural(counts.clients, "client", "clients"))]),
  ...(counts.contacts === 0 ? [] : [plural(counts.contacts, "contact", "contacts")]),
  ...(counts.deals === 0 ? [] : [plural(counts.deals, "deal", "deals")]),
  ...(counts.other === undefined || counts.other === 0
    ? []
    : [plural(counts.other, "other entry", "other entries")]),
];

export const avalonImportDoneLine = (applied: AvalonImportApplied, shell?: AvalonShell | null) => {
  if (applied.receipt) return applied.receipt;
  const added = countsParts(applied.added, shell);
  const total =
    applied.added.prospects + applied.added.clients + applied.added.contacts + applied.added.deals;
  return [
    added.length === 0
      ? "Nothing new: everything in the file is already in Avalon Flow."
      : `${listed(added)} ${total === 1 ? "is" : "are"} in Avalon Flow.`,
    ...(applied.matched === 0 ? [] : [`${number(applied.matched)} matched what you had.`]),
  ].join(" ");
};
export const avalonImportNoticed = (applied: AvalonImportApplied, shell?: AvalonShell | null) => [
  ...(applied.noticed.noNextStep === 0
    ? []
    : [
        `${plural(applied.noticed.noNextStep, "open deal has", "open deals have")} no next step. They show as such on the Deals board; nobody is pinged for imported deals until each person's morning page.`,
      ]),
  ...(applied.noticed.datesPassed === 0
    ? []
    : [
        `${plural(applied.noticed.datesPassed, "deal's expected day has", "deals' expected days have")} already passed.`,
      ]),
  ...(applied.filled === 0
    ? []
    : [
        avalonSectionNamed(
          shell,
          `Filled in empty fields on ${plural(applied.filled, "client or contact", "clients and contacts")} you had; nothing you typed changed.`,
        ),
      ]),
];

export const avalonImportUndoneLines = (undone: AvalonImportUndone, shell?: AvalonShell | null) => {
  const removed = countsParts(undone.removed, shell);
  return [
    removed.length === 0 ? "Nothing was left to take away." : `Removed ${listed(removed)}.`,
    ...(undone.restored === 0
      ? []
      : [
          avalonSectionNamed(
            shell,
            `Emptied what it filled in on ${plural(undone.restored, "client or contact", "clients and contacts")}.`,
          ),
        ]),
    ...undone.kept.map((one) => `${one.key} stays: ${one.reason}.`),
  ];
};

/** A day in the reader's own zone. */
const day = (iso: string) => formatAvalonWhen(Date.parse(iso), "date");
/** One earlier import: its file, who ran it, when, and what it added. */
export const avalonImportRunLine = (run: AvalonImportRun, by: string, shell?: AvalonShell | null) =>
  [
    run.file ?? run.batch,
    by,
    day(run.at),
    listed(countsParts(run.added, shell)) || "nothing added",
  ].join(" · ");
/** Why a batch has no Undo: it was taken away already. */
export const avalonImportUndoneLine = (run: AvalonImportRun, by: (personId: string) => string) =>
  run.undone === null
    ? null
    : `Undone on ${day(run.undone.at)} by ${by(run.undone.by)}, so there's nothing left to undo.`;

const isAvalonChatError = Schema.is(AvalonChatError);

/**
 * Sends a file to the host once: after a check names the `upload` the host holds it under, the
 * same file goes as that. When the host no longer has it (a restart, an hour unused) it goes whole
 * again, once, without a word to the person. A host that names no upload gets the file each time.
 */
export function createAvalonImportFiles() {
  let held: { readonly data: string; readonly upload: AvalonImportUpload } | null = null;
  return async <A>(
    file: AvalonImportFile,
    request: (file: AvalonImportFileInput) => Promise<AtomCommandResult<A, unknown>>,
    /** What the host holds it under after this answer; null once it has let it go. */
    holds: (value: A) => AvalonImportUpload | null | undefined,
  ): Promise<AtomCommandResult<A, unknown>> => {
    const upload = held !== null && held.data === file.data ? held.upload : null;
    let result = await request(upload === null ? file : { name: file.name, upload });
    if (upload !== null && AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      if (isAvalonChatError(cause) && cause.reason === "not_found") {
        held = null;
        result = await request(file);
      }
    }
    if (AsyncResult.isSuccess(result)) {
      const next = holds(result.value);
      held = next == null ? null : { data: file.data, upload: next };
    }
    return result;
  };
}
