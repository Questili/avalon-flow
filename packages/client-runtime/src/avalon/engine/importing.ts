import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonEngineCard,
  AvalonEngineStatementTable,
  AvalonEngineStatementTableInput,
  AvalonEngineTransferApplied,
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheck,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferMapping,
  AvalonEngineTransferRowProblem,
  AvalonEngineTransferRun,
  AvalonEngineTransferRunsInput,
  AvalonEngineTransferRunsPage,
  AvalonEngineTransferSource,
  AvalonEngineTransferUndoInput,
  AvalonEngineTransferUndone,
  AvalonOrgId,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { squashAtomCommandFailure, type AtomCommand } from "../../state/runtime.ts";
import { avalonFailure } from "../avalonAnswers.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonHookApp } from "../react/avalonHookApp.ts";
import { avalonImportKinds, makeAvalonEngineTransferClient } from "./transfer.ts";

export type AvalonTransferAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };
type Call<Input, T> = (input: Input) => Promise<AvalonTransferAnswer<T>>;

/** What bringing a file in asks of the host. */
export interface AvalonImportCalls {
  readonly check: Call<AvalonEngineTransferCheckInput, AvalonEngineTransferCheck>;
  readonly apply: Call<AvalonEngineTransferApplyInput, AvalonEngineTransferApplied>;
  readonly runs: Call<AvalonEngineTransferRunsInput, AvalonEngineTransferRunsPage>;
  readonly undo: Call<AvalonEngineTransferUndoInput, AvalonEngineTransferUndone>;
  readonly statement: Call<AvalonEngineStatementTableInput, AvalonEngineStatementTable>;
}

/** The calls of one app's client runtime, and whether this device may make them. */
export function makeAvalonEngineImportCalls<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineTransferClient(app.runtime);
  return {
    useMayImport: (environmentId: EnvironmentId): boolean =>
      useAtomValue(client.apply.permissionAtom(environmentId)),
    importCalls: (environmentId: EnvironmentId): AvalonImportCalls => {
      const call =
        <Input, T, E>(
          command: AtomCommand<
            { readonly environmentId: EnvironmentId; readonly input: Input },
            T,
            E
          >,
          what: string,
        ): Call<Input, T> =>
        async (input) => {
          const result = await runAvalonCommand(app.registry, command, { environmentId, input });
          return result._tag === "Success"
            ? { ok: true, value: result.value }
            : { ok: false, problem: avalonFailure(squashAtomCommandFailure(result), what).text };
        };
      return {
        check: call(client.check, "Couldn't check this file."),
        apply: call(client.apply, "Couldn't finish the import."),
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
}
const NO_ANSWERS: AvalonImportAnswers = { edits: {}, links: {}, skipRows: [], keepBoth: [] };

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

/** What is asked for along with a file: only what was settled. */
const settledIn = ({ mapping, edits, links, skipRows, keepBoth }: AvalonImportAnswers) => ({
  ...(mapping === undefined ? {} : { mapping }),
  ...(Object.keys(edits).length === 0 ? {} : { edits }),
  ...(Object.keys(links).length === 0 ? {} : { links }),
  ...(skipRows.length === 0 ? {} : { skipRows }),
  ...(keepBoth.length === 0 ? {} : { keepBoth }),
});

/** Files the host turns into rows first; everything else is read as rows of text. */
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

/**
 * Bringing a spreadsheet's rows into one kind of record, step by step: checked whole, settled row by
 * row, added all or none, and taken back again.
 */
export function useAvalonImport(input: {
  readonly orgId: AvalonOrgId;
  readonly space: Pick<AvalonEngineCard, "space" | "kinds" | "paused">;
  /** The kind to start on, when a list already says which. */
  readonly kind?: string | undefined;
  readonly online: boolean;
  readonly calls: AvalonImportCalls;
  readonly newId: () => string;
}) {
  const { calls, online, orgId } = input;
  const { space, paused } = input.space;
  const kinds = avalonImportKinds(input.space);
  const [picked, setPicked] = useState(input.kind ?? kinds[0]?.kind ?? "");
  const [review, setReview] = useState<AvalonImportReview | null>(null);
  const [applied, setApplied] = useState<AvalonEngineTransferApplied | null>(null);
  const [undone, setUndone] = useState<AvalonEngineTransferUndone | null>(null);
  const [busy, setBusy] = useState<"checking" | "importing" | "undoing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);
  const [locked, setLocked] = useState<{
    readonly file: ChosenFile;
    readonly wrong: boolean;
  } | null>(null);
  const [adds, setAdds] = useState<string | null>(null);
  const [book, setBook] = useState<{
    readonly file: ChosenFile;
    readonly sheet: string;
    readonly sheets: ReadonlyArray<string>;
  } | null>(null);
  const sending = useRef(false);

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
  ) => {
    const answer = await calls.check({
      orgId,
      space,
      kind: picked,
      source,
      ...settledIn(answers),
    });
    if (!answer.ok) return answer.problem;
    const { upload, mapping } = answer.value;
    setReview({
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
  const readSheet = (
    file: ChosenFile,
    how: { readonly password?: string; readonly sheet?: string } = {},
  ) =>
    once("checking", async () => {
      const answer = await calls.statement({
        orgId,
        name: file.name,
        data: file.data,
        ...(how.password === undefined ? {} : { password: Redacted.make(how.password) }),
        ...(how.sheet === undefined ? {} : { sheet: how.sheet }),
      });
      if (!answer.ok) return answer.problem;
      if (answer.value._tag === "password") {
        setLocked({ file, wrong: answer.value.wrong });
        return null;
      }
      setLocked(null);
      const { said, sheet, sheets } = answer.value;
      setAdds(said ?? null);
      setBook(sheet === undefined || sheets === undefined ? null : { file, sheet, sheets });
      return look({ _tag: "paste", text: answer.value.csv }, file.name, NO_ANSWERS);
    });

  return {
    kinds,
    picked,
    pickKind: setPicked,
    /** What is going on, one thing at a time. */
    busy,
    blocked: !online || paused || busy !== null,
    problem,
    setProblem,
    review,
    applied,
    undone,
    /** A statement that opens with a password, held only until it is read. */
    locked: locked === null ? null : { name: locked.file.name, wrong: locked.wrong },
    unlock: async (password: string) => {
      if (locked !== null) await readSheet(locked.file, { password });
    },
    /** Whether the statement under review adds up to its own balances. */
    adds,
    /** The workbook under review, when it has other sheets to read instead. */
    book: book === null ? null : { sheet: book.sheet, sheets: book.sheets },
    pickSheet: async (sheet: string) => {
      if (book !== null && sheet !== book.sheet) await readSheet(book.file, { sheet });
    },
    choose: async (source: AvalonEngineTransferSource, label: string) => {
      setAdds(null);
      setBook(null);
      await (source._tag === "file" && SHEET_FILE.test(source.name)
        ? readSheet(source)
        : once("checking", () => look(source, label, NO_ANSWERS)));
    },
    /** Settles something, and has the file checked again with it. */
    answer: async (change: Partial<AvalonImportAnswers>) => {
      if (review !== null)
        await once("checking", () =>
          look(review.source, review.label, { ...review.answers, ...change }),
        );
    },
    apply: async () => {
      if (review === null) return false;
      const { answers, check, requestId, source } = review;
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
        setReview(null);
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
      setReview(null);
      setApplied(null);
      setLocked(null);
      setProblem(null);
    },
    /** How often what was imported changed from here, so the earlier imports are read again. */
    changes,
  };
}
export type AvalonImporting = ReturnType<typeof useAvalonImport>;

interface HeldRuns {
  readonly key: string;
  readonly runs: ReadonlyArray<AvalonEngineTransferRun>;
  readonly next: string | undefined;
}

/** What was imported into one kind before, newest first. Another `changes` reads it again. */
export function useAvalonImportRuns(input: {
  readonly target: AvalonScreenTarget;
  readonly space: string;
  readonly kind: string;
  readonly changes: number;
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
    const { runs, next } = answer.value;
    setHeld((had) => {
      if (before === undefined) return { key, runs, next };
      // Read again from the top meanwhile, so an earlier page of the old list has no place in it.
      return had?.key === key ? { key, runs: [...had.runs, ...runs], next } : had;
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

  return {
    /** Null until the host has answered. */
    runs: current?.runs ?? null,
    problem,
    reading,
    /** Reads on, or null at the end of them. */
    earlier: current?.next === undefined ? null : () => read(current.next),
    retry: () => read(current?.next),
  };
}
