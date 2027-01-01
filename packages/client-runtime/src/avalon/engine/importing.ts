import { useAtomValue } from "@effect/atom-react";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineStatementTable,
  AvalonEngineStatementTableInput,
} from "@t3tools/contracts/avalonEngineFeeds";
import type {
  AvalonEngineTransferApplied,
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheck,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferFit,
  AvalonEngineTransferFitInput,
  AvalonEngineTransferMapping,
  AvalonEngineTransferRowProblem,
  AvalonEngineTransferRun,
  AvalonEngineTransferRunsInput,
  AvalonEngineTransferRunsPage,
  AvalonEngineTransferSource,
  AvalonEngineTransferUndoInput,
  AvalonEngineTransferUndone,
} from "@t3tools/contracts/avalonEngineTransfer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Redacted from "effect/Redacted";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { squashAtomCommandFailure, type AtomCommand } from "../../state/runtime.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import type { AvalonImportGiven } from "./importFile.ts";
import { avalonImportKinds, makeAvalonEngineTransferClient } from "./transfer.ts";

export type AvalonTransferAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly problem: string;
      /** The host never answered, so the same question can be asked again. */
      readonly unanswered?: boolean;
      /** It wasn't refused: no answer came, or the host was busy. */
      readonly retry?: boolean;
    };
export type AvalonCall<Input, T> = (input: Input) => Promise<AvalonTransferAnswer<T>>;

/** What bringing a file in asks of the host. */
export interface AvalonImportCalls {
  readonly check: AvalonCall<AvalonEngineTransferCheckInput, AvalonEngineTransferCheck>;
  readonly apply: AvalonCall<AvalonEngineTransferApplyInput, AvalonEngineTransferApplied>;
  readonly fit: AvalonCall<AvalonEngineTransferFitInput, AvalonEngineTransferFit>;
  readonly runs: AvalonCall<AvalonEngineTransferRunsInput, AvalonEngineTransferRunsPage>;
  readonly undo: AvalonCall<AvalonEngineTransferUndoInput, AvalonEngineTransferUndone>;
  readonly statement: AvalonCall<AvalonEngineStatementTableInput, AvalonEngineStatementTable>;
}

/** Runs one app's commands on one host, each with what to say when it fails without a reason. */
export const avalonCaller =
  <R, ER>(app: AvalonHookApp<R, ER>, environmentId: EnvironmentId) =>
  <Input, T, E>(
    command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: Input }, T, E>,
    what: string,
  ): AvalonCall<Input, T> =>
  async (input) => {
    const result = await runAvalonCommand(app.registry, command, { environmentId, input });
    if (result._tag === "Success") return { ok: true, value: result.value };
    const failure = avalonFailure(squashAtomCommandFailure(result), what);
    return {
      ok: false,
      problem: failure.text,
      unanswered: failure.kind === "offline",
      retry: failure.retry,
    };
  };

/** The calls of one app's client runtime, and whether this device may make them. */
export function makeAvalonEngineImportCalls<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineTransferClient(app.runtime);
  return {
    useMayImport: (environmentId: EnvironmentId): boolean =>
      useAtomValue(client.apply.permissionAtom(environmentId)),
    importCalls: (environmentId: EnvironmentId): AvalonImportCalls => {
      const call = avalonCaller(app, environmentId);
      return {
        check: call(client.check, "Couldn't check this file."),
        apply: call(client.apply, "Couldn't finish the import."),
        fit: call(client.fit, "Couldn't look at this file."),
        runs: call(client.runs, "Couldn't load earlier imports."),
        undo: call(client.undo, "Couldn't undo this import."),
        statement: call(client.statement, "Couldn't read this file."),
      };
    },
  };
}

type PerRow = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** Everything the person has settled about a file so far. */
export interface AvalonImportAnswers {
  readonly mapping?: AvalonEngineTransferMapping;
  readonly edits: PerRow;
  readonly links: PerRow;
  readonly skipRows: ReadonlyArray<number>;
  readonly keepBoth: ReadonlyArray<number>;
  /** Rows about the same record as one above, whatever they say differently. */
  readonly joinRows: ReadonlyArray<number>;
}
const NO_ANSWERS: AvalonImportAnswers = {
  edits: {},
  links: {},
  skipRows: [],
  keepBoth: [],
  joinRows: [],
};

/** One more row settled, or several at once. */
export const avalonImportWithRows = (had: ReadonlyArray<number>, more: ReadonlyArray<number>) => [
  ...new Set([...had, ...more]),
];
/** One field of one row, said again or pointed at a record. */
export const avalonImportWithCell = (
  had: PerRow,
  rows: ReadonlyArray<number>,
  field: string,
  value: string,
): PerRow => ({
  ...had,
  ...Object.fromEntries(rows.map((row) => [row, { ...had[String(row)], [field]: value }])),
});

const addedRows = (had: ReadonlyArray<number>, next: ReadonlyArray<number>) => {
  const prev = new Set(had);
  return next.filter((row) => !prev.has(row));
};

const revertRows = (
  checked: ReadonlyArray<number>,
  pending: ReadonlyArray<number>,
  touched: ReadonlySet<number>,
) => {
  if (touched.size === 0) return pending;
  const checkedSet = new Set(checked);
  const kept = pending.filter((row) => !touched.has(row) || checkedSet.has(row));
  const restored = checked.filter((row) => touched.has(row) && !kept.includes(row));
  return [...kept, ...restored];
};

const revertPerRow = (checked: PerRow, pending: PerRow, touched: ReadonlySet<number>): PerRow => {
  if (touched.size === 0) return pending;
  const next: Record<string, Readonly<Record<string, string>>> = {};
  for (const [row, fields] of Object.entries(pending)) {
    if (!touched.has(Number(row))) next[row] = fields;
  }
  for (const [row, fields] of Object.entries(checked)) {
    if (touched.has(Number(row))) next[row] = fields;
  }
  return next;
};

const touchedPerRow = (had: PerRow, next: PerRow): ReadonlySet<number> => {
  const rows = new Set<number>();
  for (const [row, fields] of Object.entries(next)) {
    const prev = had[row];
    if (
      prev === undefined ||
      Object.entries(fields).some(([field, value]) => prev[field] !== value)
    ) {
      const num = Number(row);
      if (Number.isInteger(num)) rows.add(num);
    }
  }
  return rows;
};

/**
 * Merges a new answer onto pending answers: preserves all server-checked answers and failed pending
 * choices for untouched rows, while dropping failed pending choices for rows touched by this change.
 */
export function avalonImportMergeAnswers(
  checked: AvalonImportAnswers,
  pending: AvalonImportAnswers,
  change: Partial<AvalonImportAnswers>,
): AvalonImportAnswers {
  const touched = new Set<number>([
    ...(change.skipRows === undefined ? [] : addedRows(pending.skipRows, change.skipRows)),
    ...(change.keepBoth === undefined ? [] : addedRows(pending.keepBoth, change.keepBoth)),
    ...(change.joinRows === undefined ? [] : addedRows(pending.joinRows, change.joinRows)),
    ...(change.links === undefined ? [] : touchedPerRow(pending.links, change.links)),
    ...(change.edits === undefined ? [] : touchedPerRow(pending.edits, change.edits)),
  ]);
  const base: AvalonImportAnswers = {
    ...(pending.mapping === undefined ? {} : { mapping: pending.mapping }),
    edits: revertPerRow(checked.edits, pending.edits, touched),
    links: revertPerRow(checked.links, pending.links, touched),
    skipRows: revertRows(checked.skipRows, pending.skipRows, touched),
    keepBoth: revertRows(checked.keepBoth, pending.keepBoth, touched),
    joinRows: revertRows(checked.joinRows, pending.joinRows, touched),
  };
  return { ...base, ...change };
}
/** Whether a problem goes away by leaving the cell empty: then the Space begins it, or it says nothing. */
export const avalonImportCanBlank = (
  check: AvalonEngineTransferCheck,
  one: AvalonEngineTransferRowProblem,
) =>
  one.value !== "" &&
  check.fields.some((field) => field.name === one.field && (!field.need || field.hasStart));
const ROWS_NAMED = 4;
/** "4", "4, 9, 12", or the first few and how many more. */
export const avalonImportRowsNamed = (rows: ReadonlyArray<number>) => ({
  first: rows.slice(0, ROWS_NAMED).join(", "),
  more: Math.max(0, rows.length - ROWS_NAMED),
});
/** Which field a column of the file goes to. */
export const avalonImportWithColumn = (
  mapping: AvalonEngineTransferMapping,
  index: number,
  target: string,
): AvalonEngineTransferMapping => {
  const columns = [...mapping.columns];
  columns[index] = target;
  return { ...mapping, columns };
};

/** Whether the names in a link's column that aren't here are added as new records. */
export const avalonImportWithNewLinks = (
  mapping: AvalonEngineTransferMapping,
  field: string,
  adding: boolean,
): AvalonEngineTransferMapping => {
  const others = (mapping.adds ?? []).filter((one) => one !== field);
  return { ...mapping, adds: adding ? [...others, field] : others };
};

/** What is asked for along with a file: only what was settled. */
const settledIn = ({
  mapping,
  edits,
  links,
  skipRows,
  keepBoth,
  joinRows,
}: AvalonImportAnswers) => ({
  ...(mapping === undefined ? {} : { mapping }),
  ...(Object.keys(edits).length === 0 ? {} : { edits }),
  ...(Object.keys(links).length === 0 ? {} : { links }),
  ...(skipRows.length === 0 ? {} : { skipRows }),
  ...(keepBoth.length === 0 ? {} : { keepBoth }),
  ...(joinRows.length === 0 ? {} : { joinRows }),
});

/** Files the host turns into rows first; everything else is read as rows of text. */
const FILE_NAME_MAX = 200;
const SHEET_FILE = /\.(?:pdf|xlsx?)$/iu;
type ChosenFile = Extract<AvalonEngineTransferSource, { readonly _tag: "file" }>;

/** A checked file, with the answers it was checked with. */
export interface AvalonImportReview {
  readonly check: AvalonEngineTransferCheck;
  readonly source: AvalonEngineTransferSource;
  readonly label: string;
  readonly answers: AvalonImportAnswers;
  /** One for each check, so sending an import again after a lost reply never adds it twice. */
  readonly requestId: string;
}

/** Keeps the review visible while a mapping/skip re-check is pending or failed, with `ready` cleared. */
export function avalonImportStaleReview(
  review: AvalonImportReview,
  answers: AvalonImportAnswers,
): AvalonImportReview {
  const mapping = answers.mapping ?? review.check.mapping;
  const adds = new Set(mapping.adds ?? []);
  return {
    ...review,
    answers,
    check: {
      ...review.check,
      ready: false,
      mapping,
      columns: review.check.columns.map((column) => ({
        ...column,
        target: mapping.columns[column.index] ?? column.target,
      })),
      asks: {
        ...review.check.asks,
        ...(review.check.asks.newLinks === undefined
          ? {}
          : {
              newLinks: review.check.asks.newLinks.map((one) => ({
                ...one,
                adding: adds.has(one.field),
              })),
            }),
      },
    },
  };
}

type PendingRecheck =
  | {
      readonly _tag: "sheet";
      readonly file: ChosenFile;
      readonly sheet: string;
      readonly sheets: ReadonlyArray<string>;
      readonly to: { readonly space: string; readonly kind: string };
    }
  | {
      readonly _tag: "answers";
      readonly source: AvalonEngineTransferSource;
      readonly label: string;
      readonly answers: AvalonImportAnswers;
      readonly to: { readonly space: string; readonly kind: string };
    };

/**
 * Bringing a spreadsheet's rows into one kind of record, step by step: checked whole, settled row by
 * row, added all or none, and taken back again.
 */
export function useAvalonImport(input: {
  readonly orgId: AvalonOrgId;
  /** Where rows can go, at least one: `avalonImportSpaces`. */
  readonly spaces: ReadonlyArray<AvalonEngineCard>;
  /** The kind to start on, when a list already says which. */
  readonly kind?: string | undefined;
  /** A file already in hand: it is checked as soon as this opens. */
  readonly given?: AvalonImportGiven | undefined;
  readonly online: boolean;
  readonly calls: AvalonImportCalls;
  readonly newId: () => string;
}) {
  const { calls, given, online, orgId } = input;
  const kinds = input.spaces.flatMap(avalonImportKinds);
  const [picked, setPicked] = useState(input.kind ?? kinds[0]?.kind ?? "");
  const into =
    input.spaces.find((one) => one.kinds.some((kind) => kind.kind === picked)) ?? input.spaces[0]!;
  const { space, paused } = into;
  /** Whether the kind is only the first there is, so a file may say better where its rows go. */
  const [guessed, setGuessed] = useState(input.kind === undefined && kinds.length > 1);
  const [reviewState, setReviewState] = useState<AvalonImportReview | null>(null);
  const [applied, setApplied] = useState<AvalonEngineTransferApplied | null>(null);
  const [undone, setUndone] = useState<AvalonEngineTransferUndone | null>(null);
  const [busy, setBusy] = useState<"checking" | "importing" | "undoing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);
  const [locked, setLocked] = useState<{
    readonly file: ChosenFile;
    readonly wrong: boolean;
  } | null>(null);
  const [addsState, setAddsState] = useState<string | null>(null);
  const [bookState, setBookState] = useState<{
    readonly file: ChosenFile;
    readonly sheet: string;
    readonly sheets: ReadonlyArray<string>;
  } | null>(null);
  const [pendingRecheck, setPendingRecheck] = useState<PendingRecheck | null>(null);
  const pendingRecheckRef = useRef<PendingRecheck | null>(null);
  const setRecheck = (next: PendingRecheck | null) => {
    pendingRecheckRef.current = next;
    setPendingRecheck(next);
  };
  const sending = useRef(false);
  /**
   * A chosen file the host never heard of. Android's file picker is another app, and a phone that
   * was away for a while comes back with a new connection, which cuts off the check.
   */
  const unheard = useRef<{
    readonly source: AvalonEngineTransferSource;
    readonly label: string;
  } | null>(null);

  /** One thing at a time, however quickly a button is pressed twice. True once it went through. */
  const once = async (what: NonNullable<typeof busy>, run: () => Promise<string | null>) => {
    if (sending.current || !online) return false;
    sending.current = true;
    setBusy(what);
    setProblem(null);
    const said = await run();
    sending.current = false;
    setBusy(null);
    setProblem(said);
    return said === null;
  };
  const look = async (
    source: AvalonEngineTransferSource,
    label: string,
    answers: AvalonImportAnswers,
    to = { space, kind: picked },
    sheetCommit?: {
      readonly adds: string | null;
      readonly book: {
        readonly file: ChosenFile;
        readonly sheet: string;
        readonly sheets: ReadonlyArray<string>;
      } | null;
    },
  ) => {
    const answer = await calls.check({
      orgId,
      ...to,
      source,
      ...settledIn(answers),
    });
    if (answer.ok || answer.unanswered !== true) unheard.current = null;
    if (!answer.ok) return answer.problem;
    const { upload, mapping } = answer.value;
    // Commit workbook sheet metadata, statement summary, and validated check atomically.
    if (sheetCommit !== undefined) {
      setLocked(null);
      setAddsState(sheetCommit.adds);
      setBookState(sheetCommit.book);
    }
    setRecheck(null);
    setReviewState({
      check: answer.value,
      // The host keeps the file for now, so it is sent once.
      source:
        upload !== undefined && source._tag === "file"
          ? { _tag: "upload", name: source.name, upload }
          : source,
      label,
      answers: { ...answers, mapping },
      requestId: input.newId(),
    });
    setApplied(null);
    setUndone(null);
    return null;
  };
  /** A workbook's or a bank's rows as a table, which is then matched and checked like any other. */
  const readSheet = async (
    file: ChosenFile,
    how: { readonly password?: string; readonly sheet?: string } = {},
    to = { space, kind: picked },
  ) => {
    const answer = await calls.statement({
      orgId,
      name: file.name,
      data: file.data,
      into: to,
      ...(how.password === undefined ? {} : { password: Redacted.make(how.password) }),
      ...(how.sheet === undefined ? {} : { sheet: how.sheet }),
    });
    if (answer.ok || answer.unanswered !== true) unheard.current = null;
    if (!answer.ok) return answer.problem;
    if (answer.value._tag === "password") {
      setRecheck(null);
      setLocked({ file, wrong: answer.value.wrong });
      return null;
    }
    setLocked(null);
    const { said, sheet, sheets } = answer.value;
    const nextBook = sheet === undefined || sheets === undefined ? null : { file, sheet, sheets };
    const name = file.name.slice(-FILE_NAME_MAX);
    const failed = await look(
      { _tag: "paste", text: answer.value.csv, numberColumns: answer.value.numberColumns, name },
      file.name,
      NO_ANSWERS,
      to,
      { adds: said ?? null, book: nextBook },
    );
    if (failed !== null && nextBook !== null && nextBook.sheets.length > 1) {
      setRecheck({
        _tag: "sheet",
        file: nextBook.file,
        sheet: nextBook.sheet,
        sheets: nextBook.sheets,
        to,
      });
    }
    return failed;
  };
  const open = async (source: AvalonEngineTransferSource, label: string) => {
    setReviewState(null);
    setRecheck(null);
    setAddsState(null);
    setBookState(null);
    let to = { space, kind: picked };
    if (guessed && source._tag === "file") {
      const fit = await calls.fit({ orgId, name: source.name, data: source.data });
      const best = fit.ok
        ? fit.value.best.find((one) => kinds.some((kind) => kind.kind === one.kind))
        : undefined;
      if (best !== undefined) {
        to = { space: best.space, kind: best.kind };
        setPicked(best.kind);
      }
    }
    return source._tag === "file" && SHEET_FILE.test(source.name)
      ? readSheet(source, {}, to)
      : look(source, label, NO_ANSWERS, to);
  };
  const choose = async (source: AvalonEngineTransferSource, label: string) => {
    unheard.current = { source, label };
    return once("checking", () => open(source, label));
  };
  const chooseAgain = useEffectEvent(() => {
    const file = unheard.current;
    if (file !== null) void choose(file.source, file.label);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the file a dropped connection cut off, once the host can be reached again
  useEffect(() => {
    if (online) chooseAgain();
  }, [online]);
  const takeGiven = async () => {
    if (given === undefined) return;
    const { name, read } = given;
    await once("checking", async () => {
      const file = await read();
      return file.ok
        ? open({ _tag: "file", name: name.slice(-FILE_NAME_MAX), data: file.data }, name)
        : file.problem;
    });
  };
  const takeFirst = useEffectEvent(() => void takeGiven());
  const waits = given !== undefined && online && !paused;
  const taken = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file it was opened with from the host or this device, once
  useEffect(() => {
    if (!waits || taken.current) return;
    taken.current = true;
    takeFirst();
  }, [waits]);

  const blocked = !online || paused || busy !== null;
  const stale = pendingRecheck !== null;
  const recheckFailed = pendingRecheck !== null && busy !== "checking";
  const review =
    pendingRecheck?._tag === "sheet"
      ? null
      : pendingRecheck?._tag === "answers" && reviewState !== null
        ? avalonImportStaleReview(reviewState, pendingRecheck.answers)
        : reviewState;
  const adds = pendingRecheck?._tag === "sheet" ? null : addsState;
  const activeBook =
    pendingRecheck?._tag === "sheet"
      ? { file: pendingRecheck.file, sheet: pendingRecheck.sheet, sheets: pendingRecheck.sheets }
      : bookState;
  const canApply = !blocked && !stale && reviewState !== null && reviewState.check.ready;

  return {
    kinds,
    /** The Space the picked kind belongs to. */
    into,
    picked,
    pickKind: (kind: string) => {
      setGuessed(false);
      if (kind !== picked) {
        setPicked(kind);
        setReviewState(null);
        setRecheck(null);
        setBookState(null);
        setAddsState(null);
        setProblem(null);
      }
    },
    /** What is going on, one thing at a time. */
    busy,
    blocked,
    /** Whether sheet selection or mapping/skip edits have not yet been verified by a fresh check. */
    stale,
    /** Whether the latest sheet switch or mapping/skip check failed and needs a retry. */
    recheckFailed,
    /** True only when the visible selection and answers have a fresh ready check and nothing blocks submit. */
    canApply,
    problem,
    setProblem,
    review,
    applied,
    undone,
    /** A statement that opens with a password, held only until it is read. */
    locked: locked === null ? null : { name: locked.file.name, wrong: locked.wrong },
    unlock: async (password: string) => {
      if (locked !== null) await once("checking", () => readSheet(locked.file, { password }));
    },
    /** Whether the statement under review adds up to its own balances. */
    adds,
    /** The workbook under review, when it has other sheets to read instead. */
    book:
      activeBook === null
        ? null
        : { name: activeBook.file.name, sheet: activeBook.sheet, sheets: activeBook.sheets },
    pickSheet: async (sheet: string) => {
      if (activeBook === null) return false;
      if (sheet === activeBook.sheet && pendingRecheckRef.current === null) return false;
      const to =
        pendingRecheckRef.current?._tag === "sheet"
          ? pendingRecheckRef.current.to
          : { space, kind: picked };
      return once("checking", () => {
        setReviewState(null);
        setAddsState(null);
        setRecheck({
          _tag: "sheet",
          file: activeBook.file,
          sheet,
          sheets: activeBook.sheets,
          to,
        });
        return readSheet(activeBook.file, { sheet }, to);
      });
    },
    /** Re-runs a sheet switch or mapping/skip check that failed. */
    retryCheck: async () => {
      const pending = pendingRecheckRef.current;
      if (pending === null) return false;
      return once("checking", () =>
        pending._tag === "sheet"
          ? readSheet(pending.file, { sheet: pending.sheet }, pending.to)
          : look(pending.source, pending.label, pending.answers, pending.to),
      );
    },
    choose,
    /** Checks an import that was lost again, with everything settled about it before. */
    again: async (lost: AvalonEngineTransferCheckInput) => {
      const { edits, joinRows, keepBoth, kind, links, mapping, skipRows, source } = lost;
      const answers: AvalonImportAnswers = {
        ...(mapping === undefined ? {} : { mapping }),
        edits: edits ?? {},
        links: links ?? {},
        skipRows: skipRows ?? [],
        keepBoth: keepBoth ?? [],
        joinRows: joinRows ?? [],
      };
      await once("checking", () => {
        setReviewState(null);
        setRecheck(null);
        setAddsState(null);
        setBookState(null);
        const label = "name" in source ? (source.name ?? "") : "";
        return look(source, label, answers, { space: lost.space, kind });
      });
    },
    /** The file it was opened with, to check again after a failure or a start over. */
    given: given === undefined ? null : { name: given.name, take: takeGiven },
    /** Settles something, and has the file checked again with it. */
    answer: async (change: Partial<AvalonImportAnswers>) => {
      if (reviewState === null) return false;
      return once("checking", () => {
        const pending =
          pendingRecheckRef.current?._tag === "answers"
            ? pendingRecheckRef.current.answers
            : reviewState.answers;
        const nextAnswers = avalonImportMergeAnswers(reviewState.answers, pending, change);
        const to =
          pendingRecheckRef.current?._tag === "answers"
            ? pendingRecheckRef.current.to
            : { space, kind: picked };
        setRecheck({
          _tag: "answers",
          source: reviewState.source,
          label: reviewState.label,
          answers: nextAnswers,
          to,
        });
        return look(reviewState.source, reviewState.label, nextAnswers, to);
      });
    },
    apply: async () => {
      if (reviewState === null || pendingRecheckRef.current !== null || !reviewState.check.ready) {
        return false;
      }
      const { answers, check, requestId, source } = reviewState;
      return once("importing", async () => {
        const answer = await calls.apply({
          orgId,
          space,
          kind: picked,
          fingerprint: check.fingerprint,
          requestId,
          source,
          ...settledIn(answers),
          mapping: check.mapping,
        });
        if (!answer.ok) return answer.problem;
        setApplied(answer.value);
        setReviewState(null);
        setBookState(null);
        setAddsState(null);
        setRecheck(null);
        setChanges((count) => count + 1);
        return null;
      });
    },
    undo: (batch: string) =>
      once("undoing", async () => {
        const answer = await calls.undo({ orgId, batch });
        if (!answer.ok) return answer.problem;
        setUndone(answer.value);
        setApplied(null);
        setChanges((count) => count + 1);
        return null;
      }),
    /** Back to choosing a file, with nothing kept of this one. */
    startOver: () => {
      unheard.current = null;
      setReviewState(null);
      setRecheck(null);
      setBookState(null);
      setAddsState(null);
      setApplied(null);
      setLocked(null);
      setProblem(null);
    },
    /** How often what was imported changed from here, so the earlier imports are read again. */
    changes,
  };
}
export type AvalonImporting = ReturnType<typeof useAvalonImport>;

/** Where a file's rows most likely go: null while the host looks, empty when nothing stands out. */
export function useAvalonImportFit(input: {
  readonly orgId: AvalonOrgId;
  readonly given: AvalonImportGiven;
  readonly online: boolean;
  readonly calls: Pick<AvalonImportCalls, "fit">;
}) {
  const { online } = input;
  const [best, setBest] = useState<AvalonEngineTransferFit["best"] | null>(null);
  const look = useEffectEvent(async () => {
    const { calls, given, orgId } = input;
    const file = await given.read();
    if (!file.ok) return [];
    const name = given.name.slice(-FILE_NAME_MAX);
    const answer = await calls.fit({ orgId, name, data: file.data });
    // A suggestion only spares a look down the list, so without one the list is all there is.
    return answer.ok ? answer.value.best : [];
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file it was opened with from the host or this device, once it is online
  useEffect(() => {
    if (!online) return;
    let active = true;
    void look().then((found) => {
      if (active) setBest(found);
    });
    return () => {
      active = false;
    };
  }, [online]);
  return online ? best : [];
}

const STILL_ADDING_MS = 3_000;
/** Ten minutes of asking: far past the longest import. */
const STILL_ADDING_ASKS = 200;

interface HeldRuns {
  readonly key: string;
  readonly runs: ReadonlyArray<AvalonEngineTransferRun>;
  readonly next: string | undefined;
  readonly running: ReadonlyArray<string | null>;
  readonly lost: NonNullable<AvalonEngineTransferRunsPage["lost"]>;
}

/** What was imported into one kind before, newest first. Another `changes` reads it again. */
export function useAvalonImportRuns(input: {
  readonly target: AvalonScreenTarget;
  readonly space: string;
  readonly kind: string;
  readonly changes: number;
  /** The import just made, while the page says so itself with its own Undo. */
  readonly besides: string | undefined;
  readonly online: boolean;
  readonly calls: Pick<AvalonImportCalls, "runs">;
}) {
  const { changes, kind, online, space } = input;
  const { environmentId, orgId } = input.target;
  const key = JSON.stringify([environmentId, orgId, space, kind, changes]);
  const [held, setHeld] = useState<HeldRuns | null>(null);
  const [failed, setFailed] = useState<{ readonly key: string; readonly problem: string } | null>(
    null,
  );
  const [reading, setReading] = useState(false);
  const current = held?.key === key ? held : null;
  const problem = failed?.key === key ? failed.problem : null;

  const ask = (before: string | undefined) =>
    input.calls.runs({ orgId, space, kind, ...(before === undefined ? {} : { before }) });
  const take = (
    before: string | undefined,
    answer: Awaited<ReturnType<AvalonImportCalls["runs"]>>,
  ) => {
    setReading(false);
    if (!answer.ok) return setFailed({ key, problem: answer.problem });
    setFailed(null);
    const { runs, next, running = [], lost = [] } = answer.value;
    setHeld((had) => {
      if (before === undefined) return { key, runs, next, running, lost };
      // Read again from the top meanwhile, so an earlier page of the old list has no place in it.
      return had?.key === key ? { ...had, runs: [...had.runs, ...runs], next, running } : had;
    });
  };
  const read = (before: string | undefined) => {
    setReading(true);
    void ask(before).then((answer) => take(before, answer));
  };
  const first = useEffectEvent((active: () => boolean) => {
    void ask(undefined).then((answer) => {
      if (active()) take(undefined, answer);
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the earlier imports from the host when this opens, when it is back, and after each import or undo
  useEffect(() => {
    if (!online || kind === "") return;
    let active = true;
    first(() => active);
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- another import or undo asks for the same read again
  }, [online, key, kind]);
  const adding = current?.running.length ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host again while an import it goes on with isn't done, since nothing else tells this page
  useEffect(() => {
    if (!online || adding === 0) return;
    let active = true;
    const stop = scheduleAvalonBounded(
      { delayMs: STILL_ADDING_MS, maxRuns: STILL_ADDING_ASKS },
      () => {
        first(() => active);
        return true;
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [online, adding]);

  return {
    /** What the host is still adding from an import this person left: each file's name. */
    running: current?.running ?? [],
    /** This person's imports that never finished, each with what to check again while it can be. */
    lost: current?.lost ?? [],
    /** Null until the host has answered. */
    runs: current?.runs.filter((one) => one.batch !== input.besides) ?? null,
    problem,
    reading,
    /** Reads on, or null at the end of them. */
    earlier: current?.next === undefined ? null : () => read(current.next),
    retry: () => read(current?.next),
  };
}
