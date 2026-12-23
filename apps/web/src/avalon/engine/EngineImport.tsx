import { avalonImportKinds } from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  avalonImportBase64,
  avalonImportTooBig,
} from "@t3tools/client-runtime/avalon/avalonImport";
import {
  AVALON_ENGINE_TRANSFER_MAX_ROWS,
  type AvalonEngineCard,
  type AvalonEngineTransferApplied,
  type AvalonEngineTransferCheck,
  type AvalonEngineTransferSource,
  type AvalonEngineTransferUndone,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { useGT, useLocale } from "gt-react";
import { CheckIcon, ClipboardPasteIcon, RotateCcwIcon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { cn, randomUUID } from "../../lib/utils";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { EngineImportReview, NO_ANSWERS, type ImportAnswers } from "./EngineImportReview";
import { EngineImportRuns, EngineImportUndone } from "./EngineImportRuns";
import { useEngineImportCalls, type EngineImportCalls } from "./engineTransferCalls";

/** Files the host turns into rows first; everything else is read as rows of text. */
const SHEET_FILE = /\.(?:pdf|xlsx?)$/iu;
type ChosenFile = Extract<AvalonEngineTransferSource, { readonly _tag: "file" }>;

/** A checked file, with the answers it was checked with. */
interface Review {
  readonly check: AvalonEngineTransferCheck;
  readonly source: AvalonEngineTransferSource;
  readonly label: string;
  readonly answers: ImportAnswers;
  /** One for each check, so sending an import again after a lost reply never adds it twice. */
  readonly requestId: string;
}

/** What is asked for along with a file: only what was settled. */
const settledIn = ({ mapping, edits, links, skipRows, keepBoth }: ImportAnswers) => ({
  ...(mapping === undefined ? {} : { mapping }),
  ...(Object.keys(edits).length === 0 ? {} : { edits }),
  ...(Object.keys(links).length === 0 ? {} : { links }),
  ...(skipRows.length === 0 ? {} : { skipRows }),
  ...(keepBoth.length === 0 ? {} : { keepBoth }),
});

/**
 * Brings a spreadsheet's rows into one kind of record: checked whole, settled row by row, added all
 * or none, and taken back again from the list of earlier imports.
 */
export function EngineImportPanel(props: {
  readonly target: AvalonWorkTarget;
  readonly space: AvalonEngineCard;
  /** The one kind to bring in, when a list already says which. */
  readonly kind?: string | undefined;
  readonly online: boolean;
  readonly zone?: string | undefined;
  readonly calls?: EngineImportCalls | undefined;
}) {
  const gt = useGT();
  const live = useEngineImportCalls(props.target);
  const calls = props.calls ?? live;
  const { online, space, target } = props;
  const { orgId } = target;
  const kinds = avalonImportKinds(space);

  const [picked, setPicked] = useState(props.kind ?? kinds[0]?.kind ?? "");
  const [review, setReview] = useState<Review | null>(null);
  const [applied, setApplied] = useState<AvalonEngineTransferApplied | null>(null);
  const [undone, setUndone] = useState<AvalonEngineTransferUndone | null>(null);
  const [busy, setBusy] = useState<"checking" | "importing" | "undoing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ readonly batch: string; readonly label: string } | null>(
    null,
  );
  /** How often what was imported changed from here, so the earlier imports are read again. */
  const [changes, setChanges] = useState(0);
  /** A statement that opens with a password, held only until it is read. */
  const [locked, setLocked] = useState<{
    readonly file: ChosenFile;
    readonly wrong: boolean;
  } | null>(null);
  /** Whether the statement under review adds up to its own balances. */
  const [adds, setAdds] = useState<string | null>(null);
  /** The workbook under review, when it has other sheets to read instead. */
  const [book, setBook] = useState<{
    readonly file: ChosenFile;
    readonly sheet: string;
    readonly sheets: ReadonlyArray<string>;
  } | null>(null);
  const sending = useRef(false);

  const { paused } = space;
  const blocked = !online || paused || busy !== null;
  const kindName = kinds.find((one) => one.kind === picked)?.many ?? "";

  /** One thing at a time, however quickly a button is pressed twice. */
  const once = async (what: NonNullable<typeof busy>, run: () => Promise<string | null>) => {
    if (sending.current || !online) return;
    sending.current = true;
    setBusy(what);
    setProblem(null);
    const said = await run();
    sending.current = false;
    setBusy(null);
    setProblem(said);
  };
  const look = async (
    source: AvalonEngineTransferSource,
    label: string,
    answers: ImportAnswers,
  ) => {
    const answer = await calls.check({
      orgId,
      space: space.space,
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
      requestId: randomUUID(),
    });
    setApplied(null);
    setUndone(null);
    return null;
  };
  const check = (source: AvalonEngineTransferSource, label: string, answers: ImportAnswers) =>
    once("checking", () => look(source, label, answers));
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
  const choose = (source: AvalonEngineTransferSource, label: string) => {
    setAdds(null);
    setBook(null);
    void (source._tag === "file" && SHEET_FILE.test(source.name)
      ? readSheet(source)
      : check(source, label, NO_ANSWERS));
  };
  const apply = ({ source, answers, check: checked, requestId }: Review) =>
    once("importing", async () => {
      const answer = await calls.apply({
        orgId,
        space: space.space,
        kind: picked,
        fingerprint: checked.fingerprint,
        requestId,
        source,
        ...settledIn(answers),
        mapping: checked.mapping,
      });
      if (!answer.ok) return answer.problem;
      setApplied(answer.value);
      setReview(null);
      setChanges((count) => count + 1);
      return null;
    });
  const undo = (batch: string) =>
    once("undoing", async () => {
      const answer = await calls.undo({ orgId, batch });
      if (!answer.ok) return answer.problem;
      setUndone(answer.value);
      setApplied(null);
      setChanges((count) => count + 1);
      return null;
    });

  return (
    <div className="flex flex-col gap-6" data-engine-import aria-busy={busy !== null || undefined}>
      {online ? null : (
        <Alert variant="info">
          <AlertDescription>{gt`You're offline. Importing needs a connection.`}</AlertDescription>
        </Alert>
      )}
      {paused ? (
        <Alert variant="warning">
          <AlertDescription>
            {gt`This Space is paused. An owner can turn it back on.`}
          </AlertDescription>
        </Alert>
      ) : null}
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      {undone === null ? null : <EngineImportUndone undone={undone} />}

      {applied !== null ? (
        <SpaceSurface className="flex flex-col gap-4 p-4" data-engine-import-done>
          <SpaceHeading title={gt`Import finished`} />
          <p className="text-sm text-muted-foreground">
            {applied.skipped > 0
              ? gt`Added ${{ added: applied.added }} to ${{ kind: applied.kindLabel }} and skipped ${{ skipped: applied.skipped }}.`
              : gt`Added ${{ added: applied.added }} to ${{ kind: applied.kindLabel }}.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setAsking({ batch: applied.batch, label: applied.kindLabel })}
            >
              <RotateCcwIcon />
              {gt`Undo this import`}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setApplied(null)}>
              {gt`Import another`}
            </Button>
          </div>
        </SpaceSurface>
      ) : review === null ? (
        <>
          {props.kind !== undefined || kinds.length < 2 ? null : (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="engine-import-kind"
                className="text-xs font-medium text-muted-foreground"
              >
                {gt`Import into`}
              </label>
              <Select
                disabled={busy !== null}
                value={picked}
                onValueChange={(next) => {
                  if (typeof next === "string") setPicked(next);
                }}
              >
                <SelectTrigger id="engine-import-kind" size="sm" className="w-full sm:w-64">
                  <SelectValue>{kindName}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {kinds.map((one) => (
                    <SelectItem key={one.kind} value={one.kind}>
                      {one.many}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          {locked === null ? (
            <Choose
              disabled={blocked}
              checking={busy === "checking"}
              onProblem={setProblem}
              onChoose={choose}
            />
          ) : (
            <Unlock
              name={locked.file.name}
              wrong={locked.wrong}
              disabled={blocked}
              checking={busy === "checking"}
              onOpen={(password) => void readSheet(locked.file, { password })}
              onCancel={() => {
                setLocked(null);
                setProblem(null);
              }}
            />
          )}
        </>
      ) : (
        <div className="flex flex-col gap-5" data-engine-import-review>
          <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{review.label}</p>
              <p className="text-xs text-muted-foreground">
                {review.check.rows === 1
                  ? gt`1 row for ${{ kind: review.check.kindLabel }}`
                  : gt`${{ rows: review.check.rows }} rows for ${{ kind: review.check.kindLabel }}`}
              </p>
            </div>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => {
                setReview(null);
                setProblem(null);
              }}
            >
              {gt`Start over`}
            </Button>
          </SpaceSurface>
          {book === null ? null : (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="engine-import-sheet"
                className="text-xs font-medium text-muted-foreground"
              >
                {gt`Sheet`}
              </label>
              <Select
                disabled={blocked}
                value={book.sheet}
                onValueChange={(next) => {
                  if (typeof next === "string" && next !== book.sheet)
                    void readSheet(book.file, { sheet: next });
                }}
              >
                <SelectTrigger id="engine-import-sheet" size="sm" className="w-full sm:w-64">
                  <SelectValue>{book.sheet}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {book.sheets.map((one) => (
                    <SelectItem key={one} value={one}>
                      {one}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          )}
          {adds === null ? null : (
            <Alert variant="info">
              <AlertDescription className="wrap-anywhere">{adds}</AlertDescription>
            </Alert>
          )}
          <EngineImportReview
            check={review.check}
            answers={review.answers}
            busy={blocked}
            onAnswer={(change) =>
              void check(review.source, review.label, { ...review.answers, ...change })
            }
          />
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-muted-foreground">
              {review.check.ready
                ? gt`They are added together, or not at all.`
                : gt`Nothing is added until every row fits or is skipped.`}
            </p>
            <Button
              disabled={!review.check.ready || blocked}
              aria-busy={busy === "importing"}
              onClick={() => void apply(review)}
              data-engine-import-submit
            >
              {busy === null ? <CheckIcon /> : <Spinner />}
              {busy === "importing"
                ? gt`Importing…`
                : busy === "checking"
                  ? gt`Checking…`
                  : !review.check.ready
                    ? gt`Import`
                    : review.check.willAdd === 1
                      ? gt`Import 1 record`
                      : gt`Import ${{ count: review.check.willAdd }} records`}
            </Button>
          </div>
        </div>
      )}

      {picked === "" ? null : (
        <EngineImportRuns
          key={`${picked}:${changes}`}
          target={target}
          space={space.space}
          kind={picked}
          calls={calls}
          online={online}
          zone={props.zone}
          disabled={blocked}
          onUndo={(run) => setAsking({ batch: run.batch, label: run.file ?? run.kindLabel })}
        />
      )}

      <AvalonConfirm
        ask={
          asking === null
            ? null
            : {
                title: gt`Undo the import of ${{ label: asking.label }}?`,
                detail: gt`This removes the records it added. Any that someone changed since, or that another record links to, stay.`,
                action: gt`Undo import`,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (asking !== null) void undo(asking.batch);
        }}
        onClose={() => setAsking(null)}
      />
    </div>
  );
}

/** Asks for the password a statement opens with. */
function Unlock(props: {
  readonly name: string;
  readonly wrong: boolean;
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly onOpen: (password: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [password, setPassword] = useState("");
  return (
    <SpaceSurface className="p-4">
      <form
        className="flex flex-col gap-3"
        data-engine-import-password
        onSubmit={(event) => {
          event.preventDefault();
          props.onOpen(password);
          setPassword("");
        }}
      >
        <label htmlFor="engine-import-password" className="text-sm text-foreground wrap-anywhere">
          {props.wrong
            ? gt`That password didn't open ${{ file: props.name }}. Check it and type it once more.`
            : gt`${{ file: props.name }} opens with a password. It is used once and not kept.`}
        </label>
        <Input
          id="engine-import-password"
          type="password"
          autoComplete="off"
          maxLength={128}
          disabled={props.disabled}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            disabled={props.disabled || password === ""}
            aria-busy={props.checking}
          >
            {props.checking ? <Spinner /> : null}
            {gt`Open it`}
          </Button>
          <Button size="sm" variant="ghost" disabled={props.checking} onClick={props.onCancel}>
            {gt`Choose another file`}
          </Button>
        </div>
      </form>
    </SpaceSurface>
  );
}

/** A file or pasted rows to bring in. */
function Choose(props: {
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly onChoose: (source: AvalonEngineTransferSource, label: string) => void;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const most = new Intl.NumberFormat(useLocale()).format(AVALON_ENGINE_TRANSFER_MAX_ROWS);
  const { disabled, checking } = props;
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const take = async (file: File | undefined) => {
    if (file === undefined || disabled) return;
    const tooBig = avalonImportTooBig(file.size);
    if (tooBig !== null) return props.onProblem(tooBig);
    const data = avalonImportBase64(new Uint8Array(await file.arrayBuffer()));
    props.onChoose({ _tag: "file", name: file.name.slice(0, 200), data }, file.name);
  };

  return (
    <SpaceSurface className="flex flex-col gap-4 p-4">
      <ToggleGroup
        variant="segmented"
        aria-label={gt`How to bring rows in`}
        value={[paste ? "paste" : "file"]}
        onValueChange={([next]) => {
          if (next === undefined) return;
          setPaste(next === "paste");
          props.onProblem(null);
        }}
      >
        <Toggle value="file">{gt`File`}</Toggle>
        <Toggle value="paste">{gt`Paste rows`}</Toggle>
      </ToggleGroup>
      {paste ? (
        <form
          className="flex flex-col items-start gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            props.onChoose({ _tag: "paste", text }, gt`Pasted rows`);
          }}
        >
          <label
            htmlFor="engine-import-paste"
            className="text-xs font-medium text-muted-foreground"
          >
            {gt`Paste cells from a spreadsheet, with the header row first`}
          </label>
          <Textarea
            id="engine-import-paste"
            rows={6}
            disabled={disabled}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            size="sm"
            type="submit"
            disabled={disabled || text.trim() === ""}
            aria-busy={checking}
          >
            {checking ? <Spinner /> : <ClipboardPasteIcon />}
            {checking ? gt`Checking…` : gt`Check rows`}
          </Button>
        </form>
      ) : (
        <div
          className={cn(
            "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
            over ? "border-primary bg-primary/5" : "border-border",
          )}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            void take(event.dataTransfer.files[0]);
          }}
        >
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-foreground">
              {gt`Drop an Excel or CSV file here, or choose one`}
            </p>
            <p className="text-xs text-muted-foreground">
              {gt`One row should name the columns. A bank statement can be a PDF too. Up to ${{ count: most }} rows at a time. Nothing is added until you say so.`}
            </p>
          </div>
          <input
            ref={input}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,.pdf,.xls,.xlsx"
            className="sr-only"
            tabIndex={-1}
            aria-label={gt`Choose a file`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void take(file);
            }}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-busy={checking}
            onClick={() => input.current?.click()}
          >
            {checking ? <Spinner /> : <UploadIcon />}
            {checking ? gt`Checking…` : gt`Choose file`}
          </Button>
        </div>
      )}
    </SpaceSurface>
  );
}
