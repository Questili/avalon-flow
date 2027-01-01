import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import {
  AVALON_IMPORT_FILE,
  avalonImportLeftOut,
  avalonImportSums,
  type AvalonImportGiven,
} from "@t3tools/client-runtime/avalon/engine/importFile";
import {
  useAvalonImport,
  type AvalonImportCalls,
} from "@t3tools/client-runtime/avalon/engine/importing";
import { avalonImportSpaces } from "@t3tools/client-runtime/avalon/engine/transfer";
import {
  avalonImportBase64,
  avalonImportTooBig,
} from "@t3tools/client-runtime/avalon/avalonImport";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import {
  AVALON_ENGINE_TRANSFER_MAX_ROWS,
  type AvalonEngineTransferSource,
} from "@t3tools/contracts/avalonEngineTransfer";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useLocale, useMessages } from "gt-react";
import { CheckIcon, ClipboardPasteIcon, RotateCcwIcon, UploadIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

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
import { cn } from "../../lib/utils";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonHookApp } from "../avalonHookApp";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { EngineImportReview } from "./EngineImportReview";
import { EngineImportRuns, EngineImportUndone } from "./EngineImportRuns";
import { importCalls } from "./engineTransferCalls";
import { avalonEngineShownAtom } from "./avalonEngineHooks";

/**
 * Brings a spreadsheet's rows into one kind of record: checked whole, settled row by row, added all
 * or none, and taken back again from the list of earlier imports.
 */
export function EngineImportPanel(props: {
  readonly target: AvalonWorkTarget;
  readonly space: AvalonEngineCard;
  /** The one kind to bring in, when a list already says which. */
  readonly kind?: string | undefined;
  /** A file already in hand, checked as soon as this opens. */
  readonly given?: AvalonImportGiven | undefined;
  readonly online: boolean;
  readonly calls?: AvalonImportCalls | undefined;
  /** Whether closing now would lose pasted rows, or matches and fixes not imported yet. */
  readonly onTyped?: ((typed: boolean) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { online, target } = props;
  const all = useAtomValue(avalonEngineShownAtom(target)).spaces;
  const calls = props.calls ?? importCalls(target.environmentId);
  const importing = useAvalonImport({
    orgId: target.orgId,
    spaces: avalonImportSpaces(props.space, all),
    kind: props.kind,
    given: props.given,
    online,
    calls,
    newId: avalonHookApp.newId,
  });
  const {
    adds,
    applied,
    blocked,
    book,
    busy,
    canApply,
    kinds,
    locked,
    picked,
    recheckFailed,
    review,
    stale,
    undone,
  } = importing;
  const { into: space, problem, setProblem } = importing;
  const { paused } = space;
  const [asking, setAsking] = useState<{ readonly batch: string; readonly label: string } | null>(
    null,
  );
  const [pasted, setPasted] = useState("");
  const typed =
    busy !== "importing" &&
    (review !== null ||
      (book === null && applied === null && locked === null && pasted.trim() !== ""));
  const reportTyped = useEffectEvent((next: boolean) => props.onTyped?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- informs the enclosing sheet whether closing would lose an import in the making
  useEffect(() => {
    reportTyped(typed);
    return () => reportTyped(false);
  }, [typed]);
  const list = new Intl.ListFormat(useLocale());
  const said = (sums: ReturnType<typeof avalonImportSums>) =>
    list.format(sums.each.map(({ count, label }) => m(AVALON_IMPORT_FILE.sum(count, label))));
  const ready = review !== null && !stale && review.check.ready;
  const coming =
    review === null ? null : avalonImportSums({ ...review.check, added: review.check.willAdd });
  const leftOut = review === null || stale ? [] : avalonImportLeftOut(review.check);
  const kindName = kinds.find((one) => one.kind === picked)?.many ?? "";

  return (
    <div className="flex flex-col gap-6" data-engine-import aria-busy={busy !== null || undefined}>
      {online ? null : (
        <Alert variant="info">
          <AlertDescription>{m(AVALON_ENGINE_IMPORT_COPY.offline)}</AlertDescription>
        </Alert>
      )}
      {paused ? (
        <Alert variant="warning">
          <AlertDescription>{m(AVALON_ENGINE_IMPORT_COPY.paused)}</AlertDescription>
        </Alert>
      ) : null}
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription>
            {recheckFailed ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{problem}</span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => void importing.retryCheck()}
                >
                  {m(AVALON_RETRY)}
                </Button>
              </div>
            ) : (
              problem
            )}
          </AlertDescription>
        </Alert>
      )}
      {undone === null ? null : <EngineImportUndone undone={undone} />}

      {applied !== null ? (
        <SpaceSurface className="flex flex-col gap-4 p-4" data-engine-import-done>
          <SpaceHeading title={gt`Import finished`} />
          <p className="text-sm text-muted-foreground">
            {applied.skipped > 0
              ? gt`Added ${{ added: said(avalonImportSums(applied)) }}. Skipped ${{ skipped: applied.skipped }}.`
              : gt`Added ${{ added: said(avalonImportSums(applied)) }}.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => setAsking({ batch: applied.batch, label: applied.kindLabel })}
            >
              <RotateCcwIcon />
              {m(AVALON_ENGINE_IMPORT_COPY.undoThisImport)}
            </Button>
            <Button size="sm" variant="ghost" onClick={importing.startOver}>
              {gt`Import another`}
            </Button>
          </div>
        </SpaceSurface>
      ) : review === null && book === null ? (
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
                  if (typeof next === "string") importing.pickKind(next);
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
          {importing.given === null || locked !== null ? null : (
            <Button
              className="self-start"
              disabled={blocked}
              aria-busy={busy === "checking"}
              onClick={() => void importing.given?.take()}
            >
              {busy === "checking" ? <Spinner /> : null}
              <span className="min-w-0 truncate">
                {m(AVALON_IMPORT_FILE.use(importing.given.name))}
              </span>
            </Button>
          )}
          {locked === null ? (
            <Choose
              disabled={blocked}
              checking={busy === "checking"}
              text={pasted}
              onText={setPasted}
              onProblem={setProblem}
              onChoose={(source, label) => void importing.choose(source, label)}
            />
          ) : (
            <EngineUnlock
              name={locked.name}
              wrong={locked.wrong}
              disabled={blocked}
              checking={busy === "checking"}
              onOpen={(password) => void importing.unlock(password)}
              onCancel={importing.startOver}
            />
          )}
        </>
      ) : (
        <div className="flex flex-col gap-5" data-engine-import-review>
          <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {review?.label ?? book?.name ?? ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {review !== null
                  ? review.check.rows === 1
                    ? gt`1 row for ${{ kind: review.check.kindLabel }}`
                    : gt`${{ rows: review.check.rows }} rows for ${{ kind: review.check.kindLabel }}`
                  : busy === "checking"
                    ? gt`Checking…`
                    : m(AVALON_ENGINE_IMPORT_COPY.checkSheetAgain)}
              </p>
            </div>
            <Button
              size="xs"
              variant="ghost"
              disabled={busy !== null}
              onClick={importing.startOver}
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
                  if (typeof next === "string") void importing.pickSheet(next);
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
          {review === null ? null : (
            <EngineImportReview
              check={review.check}
              answers={review.answers}
              busy={blocked}
              stale={stale}
              onAnswer={(change) => void importing.answer(change)}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1 text-xs text-muted-foreground wrap-anywhere">
              {leftOut.length === 0 ? null : (
                <p className="font-medium text-foreground" data-engine-import-left-out>
                  {m(
                    AVALON_IMPORT_FILE.leftOut(
                      list.format(
                        leftOut.map(
                          (one) => one.header || m(AVALON_IMPORT_FILE.column(one.number)),
                        ),
                      ),
                      leftOut.length,
                    ),
                  )}
                </p>
              )}
              {ready && coming !== null && coming.each.length > 1 ? (
                <p>{gt`This adds ${{ added: said(coming) }}.`}</p>
              ) : null}
              {recheckFailed ? (
                <p>
                  {m(
                    review === null
                      ? AVALON_ENGINE_IMPORT_COPY.checkSheetAgain
                      : AVALON_ENGINE_IMPORT_COPY.checkChangesAgain,
                  )}
                </p>
              ) : ready ? null : (
                <p>{m(AVALON_ENGINE_IMPORT_COPY.addsWhenReady)}</p>
              )}
              {busy === "importing" ? (
                <p role="status">{m(AVALON_ENGINE_IMPORT_COPY.goesOn)}</p>
              ) : null}
            </div>
            <Button
              disabled={!canApply}
              aria-busy={busy === "importing"}
              onClick={() => void importing.apply()}
              data-engine-import-submit
            >
              {busy === null ? <CheckIcon /> : <Spinner />}
              {busy === "importing"
                ? gt`Importing…`
                : busy === "checking"
                  ? gt`Checking…`
                  : !ready || coming === null
                    ? gt`Import`
                    : coming.total === 1
                      ? gt`Import 1 record`
                      : gt`Import ${{ count: coming.total }} records`}
            </Button>
          </div>
        </div>
      )}

      {picked === "" ? null : (
        <EngineImportRuns
          key={picked}
          changes={importing.changes}
          besides={applied?.batch}
          target={target}
          space={space.space}
          kind={picked}
          calls={calls}
          online={online}
          disabled={blocked}
          onAgain={
            review === null && book === null ? (check) => void importing.again(check) : undefined
          }
          onUndo={(run) => setAsking({ batch: run.batch, label: run.file ?? run.kindLabel })}
        />
      )}

      <AvalonConfirm
        ask={
          asking === null
            ? null
            : {
                title: m(AVALON_ENGINE_IMPORT_COPY.undoAsk(asking.label)),
                detail: m(AVALON_ENGINE_IMPORT_COPY.undoDetail),
                action: gt`Undo import`,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (asking !== null) void importing.undo(asking.batch);
        }}
        onClose={() => setAsking(null)}
      />
    </div>
  );
}

/** Asks for the password a statement opens with. */
export function EngineUnlock(props: {
  readonly name: string;
  readonly wrong: boolean;
  readonly disabled: boolean;
  readonly checking: boolean;
  readonly onOpen: (password: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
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
            ? m(AVALON_ENGINE_IMPORT_COPY.wrongPassword(props.name))
            : m(AVALON_ENGINE_IMPORT_COPY.needsPassword(props.name))}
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
            {m(AVALON_ENGINE_IMPORT_COPY.chooseAnotherFile)}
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
  /** The pasted rows, held by the panel, which says they would be lost. */
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly onChoose: (source: AvalonEngineTransferSource, label: string) => void;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const most = new Intl.NumberFormat(useLocale()).format(AVALON_ENGINE_TRANSFER_MAX_ROWS);
  const { disabled, checking, text } = props;
  const [paste, setPaste] = useState(text !== "");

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
            onChange={(event) => props.onText(event.target.value)}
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
        <EngineFileDrop
          title={gt`Drop an Excel or CSV file here, or choose one`}
          hint={m(AVALON_ENGINE_IMPORT_COPY.firstRow(most))}
          busy={checking ? gt`Checking…` : null}
          disabled={disabled}
          onProblem={props.onProblem}
          onFile={(name, data) =>
            props.onChoose({ _tag: "file", name: name.slice(0, 200), data }, name)
          }
        />
      )}
    </SpaceSurface>
  );
}

/** Takes one file, dropped or chosen, into memory. */
export function EngineFileDrop(props: {
  readonly title?: string;
  readonly hint: string;
  /** What is being done with the last one. */
  readonly busy: string | null;
  readonly disabled: boolean;
  readonly onFile: (name: string, data: string) => void;
  readonly onProblem: (problem: string | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { busy, disabled } = props;
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const take = async (file: File | undefined) => {
    if (file === undefined || disabled) return;
    const tooBig = avalonImportTooBig(file.size);
    if (tooBig !== null) return props.onProblem(tooBig);
    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      return props.onProblem(m(AVALON_IMPORT_FILE.readFailed));
    }
    props.onFile(file.name, avalonImportBase64(new Uint8Array(bytes)));
  };

  return (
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
        {props.title === undefined ? null : (
          <p className="text-sm font-medium text-foreground">{props.title}</p>
        )}
        <p className="text-xs text-muted-foreground">{props.hint}</p>
      </div>
      <input
        ref={input}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,.pdf,.xls,.xlsx"
        className="sr-only"
        tabIndex={-1}
        aria-label={m(AVALON_ENGINE_IMPORT_COPY.chooseAFile)}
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
        aria-busy={busy !== null}
        onClick={() => input.current?.click()}
      >
        {busy === null ? <UploadIcon /> : <Spinner />}
        {busy ?? gt`Choose file`}
      </Button>
    </div>
  );
}
