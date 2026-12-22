import { createKinRpcCommand } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinImportBase64, kinImportTooBig } from "@t3tools/client-runtime/kin/kinImport";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import {
  formatKinWhen,
  KIN_CURRENCY_CODES,
  type KinEngineCard,
  type KinEngineTransferApplied,
  type KinEngineTransferApplyInput,
  type KinEngineStatementTable,
  type KinEngineStatementTableInput,
  type KinEngineTransferCheck,
  type KinEngineTransferCheckInput,
  type KinEngineTransferMapping,
  type KinEngineTransferRowProblem,
  type KinEngineTransferRun,
  type KinEngineTransferRunsInput,
  type KinEngineTransferSource,
  type KinEngineTransferUndoInput,
  type KinEngineTransferUndone,
  type KinImportDateFormat,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { useGT, useLocale } from "gt-react";
import {
  CheckIcon,
  ClipboardPasteIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Spinner } from "../../components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { Textarea } from "../../components/ui/textarea";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { connectionAtomRuntime } from "../../connection/runtime";
import { cn, randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinConfirm } from "../KinConfirm";
import { SpaceHeading, SpaceNote, SpaceSurface } from "../space/surfaces";
import type { KinWorkTarget } from "../useKinWork";

const checkRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:transfer:check",
  tag: "kin.engine.transfer.check",
});
const applyRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:transfer:apply",
  tag: "kin.engine.transfer.apply",
});
const runsRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:transfer:runs",
  tag: "kin.engine.transfer.runs",
});
const undoRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:transfer:undo",
  tag: "kin.engine.transfer.undo",
});

const statementRpc = createKinRpcCommand(connectionAtomRuntime, {
  label: "kin:engine:statementTable",
  tag: "kin.engine.statementTable",
});
/** Files only a bank's statement reader opens; everything else is read as rows of text. */
const STATEMENT_FILE = /\.(?:pdf|xlsx?)$/iu;

const CURRENCIES = [...KIN_CURRENCY_CODES];

type CallResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly problem: string };

export interface EngineImportRunner {
  readonly check: (
    input: KinEngineTransferCheckInput,
  ) => Promise<CallResult<KinEngineTransferCheck>>;
  readonly apply: (
    input: KinEngineTransferApplyInput,
  ) => Promise<CallResult<KinEngineTransferApplied>>;
  readonly runs: (
    input: KinEngineTransferRunsInput,
  ) => Promise<CallResult<{ readonly runs: ReadonlyArray<KinEngineTransferRun> }>>;
  readonly undo: (
    input: KinEngineTransferUndoInput,
  ) => Promise<CallResult<KinEngineTransferUndone>>;
  readonly statement: (
    input: KinEngineStatementTableInput,
  ) => Promise<CallResult<KinEngineStatementTable>>;
}

const settleCall = async <T,>(
  promise: Promise<AtomCommandResult<T, unknown>>,
  what: string,
): Promise<CallResult<T>> => {
  const result = await promise;
  if (result._tag === "Success") return { ok: true, value: result.value };
  return { ok: false, problem: kinFailure(squashAtomCommandFailure(result), what).text };
};

export function useEngineImportRunner(target: KinWorkTarget): EngineImportRunner {
  const runCheck = useAtomCommand(checkRpc, {
    label: "kin:engine:transfer:check",
    reportFailure: false,
  });
  const runApply = useAtomCommand(applyRpc, {
    label: "kin:engine:transfer:apply",
    reportFailure: false,
  });
  const runRuns = useAtomCommand(runsRpc, {
    label: "kin:engine:transfer:runs",
    reportFailure: false,
  });
  const runUndo = useAtomCommand(undoRpc, {
    label: "kin:engine:transfer:undo",
    reportFailure: false,
  });
  const runStatement = useAtomCommand(statementRpc, {
    label: "kin:engine:statementTable",
    reportFailure: false,
  });

  return {
    statement: (input) =>
      settleCall(
        runStatement({ environmentId: target.environmentId, input }),
        "Couldn't read this statement.",
      ),
    check: (input) =>
      settleCall(
        runCheck({ environmentId: target.environmentId, input }),
        "Couldn't check this file.",
      ),
    apply: (input) =>
      settleCall(
        runApply({ environmentId: target.environmentId, input }),
        "Couldn't finish the import.",
      ),
    runs: (input) =>
      settleCall(
        runRuns({ environmentId: target.environmentId, input }),
        "Couldn't load earlier imports.",
      ),
    undo: (input) =>
      settleCall(
        runUndo({ environmentId: target.environmentId, input }),
        "Couldn't undo this import.",
      ),
  };
}

type InputMode = "file" | "paste";

/**
 * Interactive CSV and spreadsheet-paste importer for any Space kind: guesses columns, flags
 * row-by-row problems with inline editing, resolves ambiguous links and look-alikes, commits
 * all-or-nothing, and supports undoing any batch.
 */
export function EngineImportPanel(props: {
  readonly target: KinWorkTarget;
  readonly space: KinEngineCard;
  readonly kind?: string | undefined;
  readonly online: boolean;
  readonly zone?: string | undefined;
  readonly runner?: EngineImportRunner | undefined;
  readonly onChanged?: (() => void) | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const liveRunner = useEngineImportRunner(props.target);
  const runner = props.runner ?? liveRunner;

  const [kind, setKind] = useState(props.kind ?? props.space.kinds[0]?.kind ?? "");
  const [inputMode, setInputMode] = useState<InputMode>("file");
  const [pasteText, setPasteText] = useState("");
  const [source, setSource] = useState<KinEngineTransferSource | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>("");
  const [checked, setChecked] = useState<KinEngineTransferCheck | null>(null);
  const [mapping, setMapping] = useState<KinEngineTransferMapping | null>(null);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [skipRows, setSkipRows] = useState<ReadonlyArray<number>>([]);
  const [links, setLinks] = useState<Record<string, Record<string, string>>>({});
  const [lookAlikes, setLookAlikes] = useState<Record<string, "add" | "skip">>({});
  const [busy, setBusy] = useState<"checking" | "applying" | "undoing" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [applied, setApplied] = useState<KinEngineTransferApplied | null>(null);
  const [undone, setUndone] = useState<KinEngineTransferUndone | null>(null);
  const [runs, setRuns] = useState<ReadonlyArray<KinEngineTransferRun>>([]);
  const [undoAsk, setUndoAsk] = useState<{ readonly batch: string; readonly label: string } | null>(
    null,
  );
  /** A statement that opens with a password, kept here only until it is read. */
  const [locked, setLocked] = useState<{
    readonly name: string;
    readonly data: string;
    readonly wrong: boolean;
  } | null>(null);
  const [password, setPassword] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const writing = useRef(false);

  const kindInfo = props.space.kinds.find((one) => one.kind === kind);

  const fetchRuns = useEffectEvent(
    (
      online: boolean,
      orgId: KinWorkTarget["orgId"],
      spaceName: string,
      targetKind: string,
      isCancelled: () => boolean = () => false,
    ) => {
      if (!online || targetKind === "") return;
      void runner.runs({ orgId, space: spaceName, kind: targetKind }).then((outcome) => {
        if (!isCancelled() && outcome.ok) setRuns(outcome.value.runs);
      });
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads recent import runs from the host for the selected kind.
  useEffect(() => {
    let cancelled = false;
    fetchRuns(props.online, props.target.orgId, props.space.space, kind, () => cancelled);
    return () => {
      cancelled = true;
    };
  }, [kind, props.online, props.space.space, props.target.orgId]);

  const resetSession = () => {
    setSource(null);
    setSourceLabel("");
    setLocked(null);
    setPassword("");
    setSaid(null);
    setChecked(null);
    setMapping(null);
    setEdits({});
    setSkipRows([]);
    setLinks({});
    setLookAlikes({});
    setApplied(null);
    setProblem(null);
  };

  const runCheck = async (params: {
    readonly targetKind?: string;
    readonly nextSource: KinEngineTransferSource;
    readonly nextMapping?: KinEngineTransferMapping | undefined;
    readonly nextEdits: Record<string, Record<string, string>>;
    readonly nextSkipRows: ReadonlyArray<number>;
    readonly nextLinks: Record<string, Record<string, string>>;
    readonly nextLookAlikes: Record<string, "add" | "skip">;
  }) => {
    const activeKind = params.targetKind ?? kind;
    if (!props.online || activeKind === "") return;
    setBusy("checking");
    setProblem(null);
    const outcome = await runner.check({
      orgId: props.target.orgId,
      space: props.space.space,
      kind: activeKind,
      source: params.nextSource,
      ...(params.nextMapping === undefined ? {} : { mapping: params.nextMapping }),
      ...(Object.keys(params.nextEdits).length === 0 ? {} : { edits: params.nextEdits }),
      ...(params.nextSkipRows.length === 0 ? {} : { skipRows: params.nextSkipRows }),
      ...(Object.keys(params.nextLinks).length === 0 ? {} : { links: params.nextLinks }),
      ...(Object.keys(params.nextLookAlikes).length === 0
        ? {}
        : { lookAlikes: params.nextLookAlikes }),
    });
    setBusy(null);
    if (!outcome.ok) {
      setProblem(outcome.problem);
      return;
    }
    const nextCheck = outcome.value;
    setChecked(nextCheck);
    setMapping(nextCheck.mapping);
    if (nextCheck.upload !== undefined && params.nextSource._tag === "file") {
      setSource({ _tag: "upload", name: params.nextSource.name, upload: nextCheck.upload });
    }
  };

  const checkNew = async (nextSource: KinEngineTransferSource, label: string) => {
    setSource(nextSource);
    setSourceLabel(label);
    setEdits({});
    setSkipRows([]);
    setLinks({});
    setLookAlikes({});
    setApplied(null);
    setUndone(null);
    await runCheck({
      nextSource,
      nextMapping: undefined,
      nextEdits: {},
      nextSkipRows: [],
      nextLinks: {},
      nextLookAlikes: {},
    });
  };

  const handleFile = async (file: File) => {
    const tooBig = kinImportTooBig(file.size);
    if (tooBig !== null) {
      setProblem(tooBig);
      return;
    }
    const data = kinImportBase64(new Uint8Array(await file.arrayBuffer()));
    const name = file.name.slice(0, 200);
    setLocked(null);
    setSaid(null);
    await (STATEMENT_FILE.test(name)
      ? readStatement(name, data)
      : checkNew({ _tag: "file", name, data }, name));
  };

  /** The bank's rows as a table, which is then mapped and checked like any other. */
  const readStatement = async (name: string, data: string, opens?: string) => {
    setBusy("checking");
    setProblem(null);
    const outcome = await runner.statement({
      orgId: props.target.orgId,
      name,
      data,
      ...(opens === undefined ? {} : { password: Redacted.make(opens) }),
    });
    setBusy(null);
    setPassword("");
    if (!outcome.ok) {
      setProblem(outcome.problem);
      return;
    }
    if (outcome.value._tag === "password") {
      setLocked({ name, data, wrong: outcome.value.wrong });
      return;
    }
    setLocked(null);
    setSaid(outcome.value.said);
    await checkNew({ _tag: "paste", text: outcome.value.csv }, name);
  };

  const handlePasteCheck = async () => {
    if (pasteText.trim() === "") {
      setProblem(gt`Paste spreadsheet rows with a header line first.`);
      return;
    }
    setSaid(null);
    await checkNew({ _tag: "paste", text: pasteText }, gt`Pasted rows`);
  };

  const updateMapping = (nextMapping: KinEngineTransferMapping) => {
    if (source === null || busy !== null) return;
    setMapping(nextMapping);
    void runCheck({
      nextSource: source,
      nextMapping,
      nextEdits: edits,
      nextSkipRows: skipRows,
      nextLinks: links,
      nextLookAlikes: lookAlikes,
    });
  };

  const applyRowEdit = (row: number, field: string, value: string) => {
    if (source === null || mapping === null || busy !== null) return;
    const key = String(row);
    const nextEdits = {
      ...edits,
      [key]: { ...edits[key], [field]: value },
    };
    setEdits(nextEdits);
    void runCheck({
      nextSource: source,
      nextMapping: mapping,
      nextEdits,
      nextSkipRows: skipRows,
      nextLinks: links,
      nextLookAlikes: lookAlikes,
    });
  };

  const toggleSkipRow = (row: number) => {
    if (source === null || mapping === null || busy !== null) return;
    const nextSkipRows = skipRows.includes(row)
      ? skipRows.filter((one) => one !== row)
      : [...skipRows, row];
    setSkipRows(nextSkipRows);
    void runCheck({
      nextSource: source,
      nextMapping: mapping,
      nextEdits: edits,
      nextSkipRows,
      nextLinks: links,
      nextLookAlikes: lookAlikes,
    });
  };

  const pickLink = (row: number, field: string, recordId: string) => {
    if (source === null || mapping === null || busy !== null) return;
    const key = String(row);
    const nextLinks = {
      ...links,
      [key]: { ...links[key], [field]: recordId },
    };
    setLinks(nextLinks);
    void runCheck({
      nextSource: source,
      nextMapping: mapping,
      nextEdits: edits,
      nextSkipRows: skipRows,
      nextLinks,
      nextLookAlikes: lookAlikes,
    });
  };

  const decideLookAlike = (row: number, decision: "add" | "skip") => {
    if (source === null || mapping === null || busy !== null) return;
    const nextLookAlikes = { ...lookAlikes, [String(row)]: decision };
    setLookAlikes(nextLookAlikes);
    void runCheck({
      nextSource: source,
      nextMapping: mapping,
      nextEdits: edits,
      nextSkipRows: skipRows,
      nextLinks: links,
      nextLookAlikes,
    });
  };

  const handleApply = async () => {
    if (
      writing.current ||
      busy !== null ||
      !props.online ||
      source === null ||
      checked === null ||
      mapping === null ||
      !checked.ready
    ) {
      return;
    }
    writing.current = true;
    setBusy("applying");
    setProblem(null);
    const outcome = await runner.apply({
      orgId: props.target.orgId,
      space: props.space.space,
      kind,
      batch: checked.batch,
      fingerprint: checked.fingerprint,
      requestId: randomUUID(),
      source,
      mapping,
      ...(Object.keys(edits).length === 0 ? {} : { edits }),
      ...(skipRows.length === 0 ? {} : { skipRows }),
      ...(Object.keys(links).length === 0 ? {} : { links }),
      ...(Object.keys(lookAlikes).length === 0 ? {} : { lookAlikes }),
    });
    writing.current = false;
    setBusy(null);
    if (!outcome.ok) {
      setProblem(outcome.problem);
      return;
    }
    setApplied(outcome.value);
    setChecked(null);
    setSource(null);
    props.onChanged?.();
    fetchRuns(props.online, props.target.orgId, props.space.space, kind);
  };

  const handleUndo = async (batch: string) => {
    if (busy !== null || !props.online) return;
    setBusy("undoing");
    setProblem(null);
    const outcome = await runner.undo({ orgId: props.target.orgId, batch });
    setBusy(null);
    if (!outcome.ok) {
      setProblem(outcome.problem);
      return;
    }
    setUndone(outcome.value);
    if (applied?.batch === batch) setApplied(null);
    props.onChanged?.();
    fetchRuns(props.online, props.target.orgId, props.space.space, kind);
  };

  const paused = props.space.paused;

  return (
    <div className="flex flex-col gap-6" data-engine-import>
      {props.online ? null : (
        <Alert variant="info">
          <AlertDescription>{gt`You're offline. Importing needs a connection.`}</AlertDescription>
        </Alert>
      )}
      {paused ? (
        <Alert variant="warning">
          <AlertDescription>
            {gt`This Space is paused. Turn it back on before importing.`}
          </AlertDescription>
        </Alert>
      ) : null}
      {problem === null ? null : (
        <Alert variant="error" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      {undone === null ? null : (
        <Alert variant={undone.kept.length > 0 ? "warning" : "info"} data-engine-import-undone>
          <AlertDescription>
            <div className="flex flex-col gap-1.5">
              <span>
                {undone.alreadyUndone
                  ? gt`That import was already undone.`
                  : gt`Removed ${{ removed: undone.removed }} imported records.${
                      undone.kept.length > 0
                        ? ` ${gt`Kept ${{ kept: undone.kept.length }} that changed or are linked.`}`
                        : ""
                    }`}
              </span>
              {undone.kept.length === 0 ? null : (
                <ul className="list-disc ps-4 text-xs">
                  {undone.kept.slice(0, 10).map((item) => (
                    <li key={item.id} className="wrap-anywhere">
                      <span className="font-medium">{item.title}</span>: {item.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {props.kind === undefined &&
      props.space.kinds.length > 1 &&
      checked === null &&
      applied === null ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="engine-import-kind" className="text-xs font-medium text-muted-foreground">
            {gt`Import into`}
          </label>
          <Select
            value={kind}
            onValueChange={(next) => {
              if (typeof next === "string") {
                setKind(next);
                resetSession();
              }
            }}
          >
            <SelectTrigger id="engine-import-kind" size="sm" className="w-full sm:w-64">
              <SelectValue>{kindInfo?.many ?? ""}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {props.space.kinds.map((one) => (
                <SelectItem key={one.kind} value={one.kind}>
                  {one.many}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}

      {applied !== null ? (
        <SpaceSurface className="flex flex-col gap-4 p-4" data-engine-import-done>
          <SpaceHeading
            title={gt`Import finished`}
            aside={
              <Badge variant="success">
                <CheckIcon />
                {gt`${{ count: applied.added }} added`}
              </Badge>
            }
          />
          <p className="text-sm text-muted-foreground">
            {applied.skipped > 0
              ? gt`Added ${{ added: applied.added }} to ${{ kind: applied.kindLabel }} and skipped ${{ skipped: applied.skipped }}.`
              : gt`Added ${{ added: applied.added }} to ${{ kind: applied.kindLabel }}.`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy !== null || !props.online || paused}
              onClick={() => setUndoAsk({ batch: applied.batch, label: applied.kindLabel })}
            >
              <RotateCcwIcon />
              {gt`Undo this import`}
            </Button>
            <Button size="sm" variant="ghost" onClick={resetSession}>
              {gt`Import another`}
            </Button>
          </div>
        </SpaceSurface>
      ) : checked === null ? (
        <SpaceSurface className="flex flex-col gap-4 p-4">
          <ToggleGroup
            variant="segmented"
            aria-label={gt`How to bring rows in`}
            value={[inputMode]}
            onValueChange={(values) => {
              if (values[0] === "file" || values[0] === "paste") {
                setInputMode(values[0]);
                setProblem(null);
              }
            }}
          >
            <Toggle value="file">
              <UploadIcon />
              {gt`Upload a file`}
            </Toggle>
            <Toggle value="paste">
              <ClipboardPasteIcon />
              {gt`Paste rows`}
            </Toggle>
          </ToggleGroup>

          {inputMode === "file" && locked !== null ? (
            <form
              className="flex flex-col gap-2"
              data-engine-import-password
              onSubmit={(event) => {
                event.preventDefault();
                if (password !== "" && busy === null)
                  void readStatement(locked.name, locked.data, password);
              }}
            >
              <label htmlFor="engine-import-password" className="text-sm text-foreground">
                {locked.wrong
                  ? gt`That password didn't open ${{ file: locked.name }}. Check it and type it once more.`
                  : gt`${{ file: locked.name }} opens with a password. It is used once and not kept.`}
              </label>
              <Input
                id="engine-import-password"
                type="password"
                autoComplete="off"
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <div className="flex gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={!props.online || busy !== null || password === ""}
                  aria-busy={busy === "checking"}
                >
                  {busy === "checking" ? <Spinner /> : null}
                  {gt`Open it`}
                </Button>
                <Button size="sm" variant="ghost" onClick={resetSession}>
                  {gt`Choose another file`}
                </Button>
              </div>
            </form>
          ) : inputMode === "file" ? (
            <div
              className={cn(
                "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
                dragOver ? "border-primary bg-primary/5" : "border-border",
              )}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                const file = event.dataTransfer.files[0];
                if (file !== undefined) void handleFile(file);
              }}
            >
              <UploadIcon className="size-5 text-muted-foreground" />
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium text-foreground">
                  {gt`Drop a CSV file or a bank statement here, or choose one`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {gt`A CSV needs column headers in its first row. A statement can be a PDF or an Excel file from the bank. Nothing is saved until every row checks out.`}
                </p>
              </div>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,.pdf,.xls,.xlsx"
                className="sr-only"
                aria-label={gt`Choose a file`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file !== undefined) void handleFile(file);
                }}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!props.online || paused || busy !== null}
                onClick={() => fileInput.current?.click()}
              >
                {busy === "checking" ? <Spinner /> : <UploadIcon />}
                {busy === "checking" ? gt`Checking…` : gt`Choose file`}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <label
                htmlFor="engine-import-paste"
                className="text-xs font-medium text-muted-foreground"
              >
                {gt`Paste from Excel, Google Sheets, or CSV`}
              </label>
              <Textarea
                id="engine-import-paste"
                rows={6}
                disabled={!props.online || paused || busy !== null}
                placeholder={gt`Copy cells including the header row and paste them here…`}
                value={pasteText}
                onChange={(event) => setPasteText(event.target.value)}
              />
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  disabled={!props.online || paused || busy !== null || pasteText.trim() === ""}
                  aria-busy={busy === "checking"}
                  onClick={() => void handlePasteCheck()}
                >
                  {busy === "checking" ? <Spinner /> : <ClipboardPasteIcon />}
                  {busy === "checking" ? gt`Checking…` : gt`Check rows`}
                </Button>
              </div>
            </div>
          )}
        </SpaceSurface>
      ) : (
        <div className="flex flex-col gap-5" data-engine-import-review>
          {said === null ? null : (
            <Alert variant="info">
              <AlertDescription className="wrap-anywhere">{said}</AlertDescription>
            </Alert>
          )}
          <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {sourceLabel} · {checked.kindLabel}
              </p>
              <p className="text-xs text-muted-foreground">
                {gt`${{ rows: checked.rows }} rows · Will add ${{ add: checked.willAdd }}${
                  checked.skippedCount > 0
                    ? ` · ${gt`Skipped ${{ skipped: checked.skippedCount }}`}`
                    : ""
                }`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={checked.ready ? "success" : "warning"}>
                {checked.ready ? gt`Ready to import` : gt`Needs a look`}
              </Badge>
              <Button size="xs" variant="ghost" onClick={resetSession}>
                {gt`Start over`}
              </Button>
            </div>
          </SpaceSurface>

          <SpaceSurface className="flex flex-col gap-3 p-4">
            <SpaceHeading title={gt`Match columns`} count={checked.columns.length} />
            <p className="text-xs text-muted-foreground">
              {gt`Columns were matched from their headers. Change any that don't line up.`}
            </p>
            <ul className="flex flex-col divide-y divide-border/70">
              {checked.columns.map((col) => {
                const targetField = checked.fields.find((one) => one.name === col.target);
                return (
                  <li
                    key={col.index}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">
                          {col.header || gt`(no header)`}
                        </span>
                        {col.guessed && col.target !== "skip" ? (
                          <Badge size="sm" variant="secondary">
                            {gt`Guessed`}
                          </Badge>
                        ) : null}
                      </div>
                      {col.sample === "" ? null : (
                        <p className="truncate text-xs text-muted-foreground">{col.sample}</p>
                      )}
                    </div>
                    <Select
                      disabled={busy !== null}
                      value={col.target}
                      onValueChange={(next) => {
                        if (typeof next !== "string" || mapping === null) return;
                        const cols = [...mapping.columns];
                        cols[col.index] = next;
                        updateMapping({ ...mapping, columns: cols });
                      }}
                    >
                      <SelectTrigger
                        aria-label={gt`Column ${{ header: col.header || String(col.index + 1) }}`}
                        size="sm"
                        className="w-full sm:w-52"
                      >
                        <SelectValue>
                          {col.target === "skip"
                            ? gt`Skip column`
                            : `${targetField?.label ?? col.target}${targetField?.need ? " *" : ""}`}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        <SelectItem value="skip">{gt`Skip column`}</SelectItem>
                        {checked.fields.map((field) => (
                          <SelectItem key={field.name} value={field.name}>
                            {field.label}
                            {field.need && !field.hasStart ? " *" : ""}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </li>
                );
              })}
            </ul>
          </SpaceSurface>

          {checked.asks.dateFormat === true && mapping !== null ? (
            <SpaceSurface className="flex flex-col gap-3 p-4">
              <SpaceHeading title={gt`Date order`} />
              <p className="text-sm text-muted-foreground">
                {gt`Dates like ${{ examples: (checked.asks.dateExamples ?? []).join(", ") }} can be read two ways. Which comes first?`}
              </p>
              <ToggleGroup
                variant="segmented"
                aria-label={gt`Date format`}
                value={mapping.dateFormat === undefined ? [] : [mapping.dateFormat]}
                onValueChange={(values) => {
                  const next = values[0] as KinImportDateFormat | undefined;
                  if (next === "dmy" || next === "mdy") {
                    updateMapping({ ...mapping, dateFormat: next });
                  }
                }}
              >
                <Toggle value="dmy">{gt`Day first (DD/MM)`}</Toggle>
                <Toggle value="mdy">{gt`Month first (MM/DD)`}</Toggle>
              </ToggleGroup>
            </SpaceSurface>
          ) : null}

          {checked.asks.currency === true && mapping !== null ? (
            <SpaceSurface className="flex flex-col gap-3 p-4">
              <SpaceHeading title={gt`Currency`} />
              <p className="text-sm text-muted-foreground">
                {gt`Choose the currency for amounts written without one.`}
              </p>
              <Select
                value={mapping.currency ?? ""}
                onValueChange={(next) => {
                  if (typeof next === "string" && next !== "") {
                    updateMapping({ ...mapping, currency: next });
                  }
                }}
              >
                <SelectTrigger aria-label={gt`Currency`} size="sm" className="w-full sm:w-48">
                  <SelectValue>{mapping.currency ?? gt`Pick currency`}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  {CURRENCIES.map((code) => (
                    <SelectItem key={code} value={code}>
                      {code}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </SpaceSurface>
          ) : null}

          {checked.asks.decimalMark === true && mapping !== null ? (
            <SpaceSurface className="flex flex-col gap-3 p-4">
              <SpaceHeading title={gt`Decimal separator`} />
              <p className="text-sm text-muted-foreground">
                {gt`Choose how numbers in this file mark decimals.`}
              </p>
              <ToggleGroup
                variant="segmented"
                aria-label={gt`Decimal mark`}
                value={mapping.decimalMark === undefined ? [] : [mapping.decimalMark]}
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === "." || next === ",") {
                    updateMapping({ ...mapping, decimalMark: next });
                  }
                }}
              >
                <Toggle value=".">{gt`Dot (1,234.50)`}</Toggle>
                <Toggle value=",">{gt`Comma (1.234,50)`}</Toggle>
              </ToggleGroup>
            </SpaceSurface>
          ) : null}

          {checked.asks.links.length === 0 ? null : (
            <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-links>
              <SpaceHeading
                title={gt`Choose which record each link means`}
                count={checked.asks.links.length}
              />
              <ul className="flex flex-col divide-y divide-border/70">
                {checked.asks.links.map((ask) => (
                  <li
                    key={`${ask.row}:${ask.field}`}
                    className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
                  >
                    <p className="text-sm text-foreground">
                      <span className="font-medium">{gt`Row ${{ row: ask.row }}`}</span> ·{" "}
                      {ask.fieldLabel}: <span className="text-muted-foreground">"{ask.typed}"</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        disabled={busy !== null}
                        value={links[String(ask.row)]?.[ask.field] ?? ""}
                        onValueChange={(next) => {
                          if (typeof next === "string" && next !== "") {
                            pickLink(ask.row, ask.field, next);
                          }
                        }}
                      >
                        <SelectTrigger
                          aria-label={gt`Row ${{ row: ask.row }} ${{ field: ask.fieldLabel }}`}
                          size="sm"
                          className="w-full sm:w-60"
                        >
                          <SelectValue>{gt`Choose match`}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup alignItemWithTrigger={false}>
                          {ask.candidates.map((cand) => (
                            <SelectItem key={cand.id} value={cand.id}>
                              {cand.title}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => toggleSkipRow(ask.row)}
                      >
                        {gt`Skip row`}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </SpaceSurface>
          )}

          {checked.asks.lookAlikes.length === 0 ? null : (
            <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-lookalikes>
              <SpaceHeading
                title={gt`Looks like existing records`}
                count={checked.asks.lookAlikes.length}
              />
              <ul className="flex flex-col divide-y divide-border/70">
                {checked.asks.lookAlikes.map((item) => (
                  <li key={item.row} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-col gap-0.5">
                      <p className="text-sm font-medium text-foreground wrap-anywhere">
                        {gt`Row ${{ row: item.row }}`}: {item.incoming}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.reason}
                        {item.existing.length > 0
                          ? ` (${item.existing.map((e) => e.title).join(", ")})`
                          : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.uniqueBlock ? null : (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => decideLookAlike(item.row, "add")}
                        >
                          {gt`Keep both`}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant={item.uniqueBlock ? "outline" : "ghost"}
                        disabled={busy !== null}
                        onClick={() => decideLookAlike(item.row, "skip")}
                      >
                        {gt`Skip row`}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </SpaceSurface>
          )}

          {checked.problems.length === 0 ? null : (
            <SpaceSurface className="flex flex-col gap-3 p-4" data-engine-import-problems>
              <SpaceHeading
                title={gt`Fix rows that don't fit`}
                count={checked.problems.length + checked.moreProblems}
              />
              <ul className="flex flex-col divide-y divide-border/70">
                {checked.problems.map((item) => (
                  <ProblemRowFix
                    key={`${item.row}:${item.field ?? "row"}:${item.say}`}
                    item={item}
                    busy={busy !== null}
                    onFix={(field, value) => applyRowEdit(item.row, field, value)}
                    onSkip={() => toggleSkipRow(item.row)}
                  />
                ))}
              </ul>
              {checked.moreProblems > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {gt`And ${{ count: checked.moreProblems }} more rows with issues.`}
                </p>
              ) : null}
            </SpaceSurface>
          )}

          {skipRows.length === 0 ? null : (
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{gt`${{ count: skipRows.length }} rows skipped.`}</span>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => {
                  if (source === null || mapping === null) return;
                  setSkipRows([]);
                  void runCheck({
                    nextSource: source,
                    nextMapping: mapping,
                    nextEdits: edits,
                    nextSkipRows: [],
                    nextLinks: links,
                    nextLookAlikes: lookAlikes,
                  });
                }}
              >
                {gt`Restore skipped rows`}
              </Button>
            </div>
          )}

          {checked.preview.length === 0 ? null : (
            <SpaceSurface className="flex flex-col gap-3 p-4">
              <SpaceHeading title={gt`Preview`} count={checked.rows} />
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{gt`Row`}</TableHead>
                    <TableHead>{gt`Status`}</TableHead>
                    {Object.keys(checked.preview[0]!.values).map((fieldName) => {
                      const label =
                        checked.fields.find((one) => one.name === fieldName)?.label ?? fieldName;
                      return <TableHead key={fieldName}>{label}</TableHead>;
                    })}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {checked.preview.map((row) => (
                    <TableRow key={row.row}>
                      <TableCell>
                        <span className="tabular-nums text-muted-foreground">{row.row}</span>
                      </TableCell>
                      <TableCell>
                        <Badge
                          size="sm"
                          variant={
                            row.status === "ok"
                              ? "success"
                              : row.status === "skipped"
                                ? "secondary"
                                : row.status === "ask"
                                  ? "warning"
                                  : "error"
                          }
                        >
                          {row.status === "ok"
                            ? gt`Ready`
                            : row.status === "skipped"
                              ? gt`Skipped`
                              : row.status === "ask"
                                ? gt`Choose`
                                : gt`Fix`}
                        </Badge>
                      </TableCell>
                      {Object.entries(row.values).map(([fieldName, val]) => (
                        <TableCell key={fieldName}>
                          <span className="block max-w-44 truncate">{val || "-"}</span>
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SpaceSurface>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-muted-foreground">
              {gt`All or none: nothing is saved unless every row passes all rules.`}
            </p>
            <Button
              disabled={!checked.ready || !props.online || paused || busy !== null}
              aria-busy={busy === "applying"}
              onClick={() => void handleApply()}
              data-engine-import-submit
            >
              {busy === "applying" ? <Spinner /> : <CheckIcon />}
              {busy === "applying"
                ? gt`Importing…`
                : checked.willAdd === 1
                  ? gt`Import 1 record`
                  : gt`Import ${{ count: checked.willAdd }} records`}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <SpaceHeading title={gt`Recent imports`} count={runs.length} />
        {runs.length === 0 ? (
          <SpaceNote>{gt`Nothing imported here yet.`}</SpaceNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.map((run) => {
              const when = formatKinWhen(run.at, "dateTimeYear", { zone: props.zone, locale });
              return (
                <li key={run.batch}>
                  <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {run.file ?? run.kindLabel}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {gt`${{ added: run.added }} added by ${{ by: run.byName }} · ${{ when }}`}
                      </p>
                    </div>
                    {run.undone !== null ? (
                      <Badge variant="secondary">
                        {gt`Undone (${{ removed: run.undone.removed }} removed)`}
                      </Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy !== null || !props.online || paused}
                        onClick={() =>
                          setUndoAsk({ batch: run.batch, label: run.file ?? run.kindLabel })
                        }
                      >
                        <RotateCcwIcon />
                        {gt`Undo`}
                      </Button>
                    )}
                  </SpaceSurface>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <KinConfirm
        ask={
          undoAsk === null
            ? null
            : {
                title: gt`Undo import "${{ label: undoAsk.label }}"?`,
                detail: gt`Removes untouched records from this batch. Records someone edited or linked to since the import are kept.`,
                action: gt`Undo import`,
                destructive: true,
              }
        }
        onConfirm={() => {
          if (undoAsk !== null) void handleUndo(undoAsk.batch);
        }}
        onClose={() => setUndoAsk(null)}
      />
    </div>
  );
}

function ProblemRowFix(props: {
  readonly item: KinEngineTransferRowProblem;
  readonly busy: boolean;
  readonly onFix: (field: string, value: string) => void;
  readonly onSkip: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const [draft, setDraft] = useState(item.value);
  const canEdit = item.field !== undefined && item.field !== "skip";

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            {gt`Row ${{ row: item.row }}`}
            {item.fieldLabel === undefined ? "" : ` · ${item.fieldLabel}`}
          </p>
          <p className="text-xs text-muted-foreground wrap-anywhere">{item.say}</p>
        </div>
      </div>

      {canEdit ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            props.onFix(item.field!, draft);
          }}
        >
          <Input
            size="sm"
            className="min-w-0 flex-1 sm:max-w-64"
            aria-label={gt`Fix row ${{ row: item.row }} ${{ field: item.fieldLabel ?? item.field! }}`}
            disabled={props.busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button size="xs" variant="outline" type="submit" disabled={props.busy}>
            {gt`Apply fix`}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            type="button"
            disabled={props.busy}
            onClick={props.onSkip}
          >
            {gt`Skip row`}
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" disabled={props.busy} onClick={props.onSkip}>
            {gt`Skip row`}
          </Button>
        </div>
      )}

      {item.fits !== undefined && item.fits.length > 0 && canEdit ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{gt`Try:`}</span>
          {item.fits.slice(0, 5).map((suggestion) => (
            <Button
              key={suggestion}
              size="xs"
              variant="secondary"
              type="button"
              disabled={props.busy}
              onClick={() => {
                setDraft(suggestion);
                props.onFix(item.field!, suggestion);
              }}
            >
              {suggestion}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}

/** Button + slide-over sheet to import CSV or pasted rows into a Space kind. */
export function EngineImportSheet(props: {
  readonly target: KinWorkTarget;
  readonly space: KinEngineCard;
  readonly kind?: string | undefined;
  readonly online: boolean;
  readonly zone?: string | undefined;
  readonly label?: string | undefined;
  readonly runner?: EngineImportRunner | undefined;
  readonly onChanged?: (() => void) | undefined;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={trigger}
        size="sm"
        variant="outline"
        disabled={!props.online || props.space.paused}
        onClick={() => setOpen(true)}
        data-engine-import-trigger
      >
        <UploadIcon />
        {props.label ?? gt`Import CSV`}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="right" className="sm:max-w-2xl" finalFocus={trigger}>
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {gt`Import into ${{ name: props.space.name }}`}
            </SheetTitle>
            <SheetDescription>
              {gt`Upload a CSV file or a bank statement, or paste rows from a spreadsheet.`}
            </SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 pb-8">
            <EngineImportPanel
              target={props.target}
              space={props.space}
              kind={props.kind}
              online={props.online}
              zone={props.zone}
              runner={props.runner}
              onChanged={props.onChanged}
            />
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
