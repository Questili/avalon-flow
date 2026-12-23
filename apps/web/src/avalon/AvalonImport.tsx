import { useMessages } from "gt-react";
import {
  AVALON_IMPORT,
  AVALON_IMPORT_DATE_FORMATS,
  AVALON_IMPORT_NO_CHOICES,
  AVALON_IMPORT_TARGET_LABELS,
  AVALON_IMPORT_TARGETS,
  avalonImportBase64,
  avalonImportCheckButton,
  avalonImportChooseClient,
  avalonImportChooseStage,
  avalonImportClientChoice,
  avalonImportClientOptions,
  avalonImportCurrencies,
  avalonImportCandidate,
  avalonImportDecimalChoice,
  avalonImportDecisions,
  avalonImportDoneLine,
  avalonImportFileLine,
  avalonImportKeptLine,
  avalonImportLeftOutLine,
  avalonImportMatchedBy,
  avalonImportMatchName,
  avalonImportMoreLine,
  avalonImportOtherIssues,
  avalonImportNoticed,
  avalonImportOwnersLine,
  avalonImportProgress,
  avalonImportReady,
  avalonImportRemap,
  avalonImportRunLine,
  avalonImportRunningByLine,
  avalonImportRunningLine,
  avalonImportRunningOf,
  avalonImportStageChoice,
  avalonImportStageLine,
  avalonImportStagePick,
  avalonImportStoppedLines,
  avalonImportTiles,
  avalonImportTooBig,
  avalonImportUndoneLine,
  avalonImportUndoneLines,
  avalonImportWriting,
  type AvalonImportChoices,
} from "@t3tools/client-runtime/avalon/avalonImport";
import { avalonCurrencyName } from "@t3tools/client-runtime/avalon/avalonCurrency";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type {
  AvalonImportApplied,
  AvalonImportCheck,
  AvalonImportClientDecision,
  AvalonImportFile,
  AvalonImportMapping,
  AvalonImportTarget,
  AvalonImportUndone,
} from "@t3tools/contracts";
import { FileTextIcon, TriangleAlertIcon, UploadIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Radio, RadioGroup } from "../components/ui/radio-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { AvalonLoadFailed, AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { useAvalonImportRuns, useAvalonImportSend } from "./useAvalonImport";
import { useAvalonSectionNamed, useAvalonShell } from "./useAvalonShell";
import type { AvalonWorkTarget } from "./useAvalonWork";

type Busy = { readonly doing: "reading" | "checking" | "importing"; readonly rows: number };
type Picked = AvalonImportFile & { readonly size: number };

/** One small picker: a column's destination, a decision, a stage, a currency or a day format. */
function Pick(props: {
  readonly label: string;
  readonly value: string | null;
  readonly options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Select value={props.value ?? ""} onValueChange={(value) => props.onChange(String(value))}>
      <SelectTrigger aria-label={props.label} size="sm" className="w-48 min-w-0">
        <SelectValue>
          {props.options.find((one) => one.id === props.value)?.label ?? props.placeholder ?? ""}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false}>
        {props.options.map((one) => (
          <SelectItem key={one.id} value={one.id}>
            {one.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function Steps(props: { readonly at: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {AVALON_IMPORT.steps.map((name, index) => (
        <li
          key={name}
          aria-current={index === props.at ? "step" : undefined}
          className={index === props.at ? "font-semibold text-foreground" : undefined}
        >
          {index + 1} {name}
          {index < AVALON_IMPORT.steps.length - 1 ? <span className="ms-2">›</span> : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * Clients, Add, Import a file: pick a file, see where its columns go, check it and decide what
 * Avalon can't, import it, and take it away again. The owner level only; the host decides too.
 */
export function AvalonImportView(
  props: AvalonWorkTarget & {
    readonly directory: AvalonWorkNames;
    /** Null while Deals is off, or not this person's. */
    readonly onOpenDeals: (() => void) | null;
  },
) {
  const host = useAvalonImportSend(props);
  const { state: runs, refresh: rereadRuns } = useAvalonImportRuns(props);
  const shell = useAvalonShell(props.environmentId);
  const named = useAvalonSectionNamed(props.environmentId);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [checked, setChecked] = useState<AvalonImportCheck | null>(null);
  const m = useMessages();
  const decimal = avalonImportDecimalChoice(checked, m);
  const [mapping, setMapping] = useState<AvalonImportMapping | null>(null);
  const [choices, setChoices] = useState<AvalonImportChoices>(AVALON_IMPORT_NO_CHOICES);
  const [applied, setApplied] = useState<AvalonImportApplied | null>(null);
  const [undone, setUndone] = useState<AvalonImportUndone | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const writing = useRef(false);
  const nameOf = (personId: string) => props.directory.people.get(personId) ?? "Someone";
  const step = applied !== null ? 3 : checked?.checked === true ? 2 : checked !== null ? 1 : 0;

  const send = async (
    file: AvalonImportFile,
    nextMapping: AvalonImportMapping | undefined,
    nextChoices: AvalonImportChoices,
    rows: number,
  ) => {
    setProblem(null);
    setBusy({ doing: nextMapping === undefined ? "reading" : "checking", rows });
    const outcome = await host.check({
      file: { name: file.name, data: file.data },
      ...(nextMapping === undefined ? {} : { mapping: nextMapping }),
      decisions: avalonImportDecisions(nextChoices),
    });
    setBusy(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setChecked(outcome.value);
    setMapping(outcome.value.mapping);
  };

  const choose = async (file: File) => {
    const tooBig = avalonImportTooBig(file.size);
    if (tooBig !== null) return setProblem(tooBig);
    setBusy({ doing: "reading", rows: 0 });
    const data = avalonImportBase64(new Uint8Array(await file.arrayBuffer()));
    const next = { name: file.name.slice(0, 200), data, size: file.size };
    setPicked(next);
    setChoices(AVALON_IMPORT_NO_CHOICES);
    setApplied(null);
    setUndone(null);
    await send(next, undefined, AVALON_IMPORT_NO_CHOICES, 0);
  };

  const recheck = (next: AvalonImportMapping, nextChoices = choices) => {
    if (busy !== null) return;
    setMapping(next);
    setChoices(nextChoices);
    if (picked !== null && checked !== null) void send(picked, next, nextChoices, checked.rows);
  };

  const importNow = async () => {
    // A second press before the first re-renders would otherwise send the file twice.
    if (
      picked === null ||
      checked === null ||
      mapping === null ||
      writing.current ||
      busy !== null ||
      !avalonImportReady(checked, choices, mapping)
    )
      return;
    writing.current = true;
    setProblem(null);
    setBusy({ doing: "importing", rows: checked.rows });
    const outcome = await host.apply({
      file: { name: picked.name, data: picked.data },
      mapping,
      decisions: avalonImportDecisions(choices),
      batch: checked.batch,
      clientReview: checked.clientReview,
      ...(checked.rowReview ? { rowReview: checked.rowReview } : {}),
    });
    writing.current = false;
    setBusy(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setApplied(outcome.value);
  };

  const undoBatch = async (batch: string) => {
    if (writing.current) return;
    writing.current = true;
    setProblem(null);
    setUndoing(batch);
    const outcome = await host.undo(batch);
    writing.current = false;
    setUndoing(null);
    if (!outcome.ok) return setProblem(outcome.problem);
    setUndone(outcome.value);
  };

  const startOver = () => {
    setPicked(null);
    setChecked(null);
    setMapping(null);
    setApplied(null);
    setUndone(null);
    setChoices(AVALON_IMPORT_NO_CHOICES);
  };

  // The host's own count of each run, live on the imports topic; this screen's own runs first.
  const running = runs._tag === "ready" ? runs.value.running : undefined;
  const mine =
    busy?.doing === "checking"
      ? avalonImportRunningOf(running, "check", checked?.batch ?? null)
      : busy?.doing === "importing"
        ? avalonImportRunningOf(running, "apply", checked?.batch ?? null)
        : undoing !== null
          ? avalonImportRunningOf(running, "undo", undoing)
          : null;
  const others = (running ?? []).filter((one) => one !== mine);
  // Someone's import or undo, or this one's from before a reload: a second waits for it.
  const othersWriting = avalonImportWriting(others);
  const mineLine = mine === null ? null : avalonImportRunningLine(mine);
  const status = (
    <>
      {busy !== null ? (
        <p role="status" className="text-sm text-muted-foreground">
          {mineLine ?? avalonImportProgress(busy.doing, busy.rows)}
        </p>
      ) : undoing !== null ? (
        <p role="status" className="text-sm text-muted-foreground">
          {mineLine ?? AVALON_IMPORT.undoing}
        </p>
      ) : null}
      {others.map((one) => (
        <p
          key={`${one.action}:${one.batch}:${one.by}:${one.at}`}
          role="status"
          className="text-sm text-muted-foreground"
        >
          {avalonImportRunningByLine(one, nameOf(one.by))}
        </p>
      ))}
    </>
  );
  const problemLine =
    problem === null ? null : (
      <p role="alert" className="text-sm text-destructive-foreground">
        {problem}
      </p>
    );
  const undoneBlock =
    undone === null ? null : (
      <section aria-label={AVALON_IMPORT.undone} className="flex flex-col gap-1 text-sm">
        {avalonImportUndoneLines(undone, shell).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </section>
    );

  const earlier = (
    <section aria-label={AVALON_IMPORT.earlier} className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{AVALON_IMPORT.earlier}</h3>
      {runs._tag === "loading" ? (
        <AvalonWorkRowSkeletons />
      ) : runs._tag === "failed" ? (
        <AvalonLoadFailed what={AVALON_IMPORT.earlier} cause={null} onRetry={rereadRuns} />
      ) : runs._tag === "refused" ? (
        <p className="text-sm text-muted-foreground">{AVALON_IMPORT.onlyOwner}</p>
      ) : runs._tag === "gone" || runs.value.runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{AVALON_IMPORT.noneEarlier}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {runs.value.runs.map((run) => {
            const why = avalonImportUndoneLine(run, nameOf);
            return (
              <li
                key={run.batch}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
              >
                <FileTextIcon className="size-4 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  {avalonImportRunLine(run, nameOf(run.by), shell)}
                  {avalonImportStoppedLines(run).map((line) => (
                    <span key={line} className="block text-xs text-muted-foreground">
                      {line}
                    </span>
                  ))}
                </span>
                {why === null ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={undoing !== null || busy !== null || othersWriting}
                    onClick={() => void undoBatch(run.batch)}
                  >
                    {AVALON_IMPORT.undo}
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">{why}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const fileStep = (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">{named(AVALON_IMPORT.title)}</h2>
        <p className="text-sm text-muted-foreground">{AVALON_IMPORT.intro}</p>
      </div>
      <div
        data-over={over}
        className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm data-[over=true]:bg-accent"
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          const file = event.dataTransfer.files[0];
          if (file !== undefined) void choose(file);
        }}
      >
        <UploadIcon className="size-5" aria-hidden />
        <p>
          {AVALON_IMPORT.drop}{" "}
          <Button
            variant="link"
            size="xs"
            disabled={busy !== null}
            onClick={() => input.current?.click()}
          >
            {AVALON_IMPORT.choose}
          </Button>
        </p>
        <p className="text-xs text-muted-foreground">{AVALON_IMPORT.limits}</p>
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain"
          aria-label={AVALON_IMPORT.chooseFile}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file !== undefined) void choose(file);
          }}
        />
      </div>
      {status}
      {problemLine}
      {undoneBlock}
      {earlier}
    </div>
  );

  const columnsStep =
    checked === null || mapping === null || picked === null ? null : (
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">
            {avalonImportFileLine(picked.name, checked.rows)}
          </h2>
          <p className="text-sm text-muted-foreground">{AVALON_IMPORT.columnsIntro}</p>
        </div>
        <ul
          aria-label={AVALON_IMPORT.goesTo}
          className="flex flex-col divide-y divide-border text-sm"
        >
          <li className="hidden gap-3 pb-2 text-xs text-muted-foreground sm:grid sm:grid-cols-[10rem_12rem_auto_1fr]">
            <span>{AVALON_IMPORT.yourColumn}</span>
            <span>{AVALON_IMPORT.firstValue}</span>
            <span>{AVALON_IMPORT.goesTo}</span>
          </li>
          {checked.columns
            .map((column, at) => ({ ...column, at }))
            .map((column) => {
              const index = column.at;
              const target = mapping.columns[index] ?? "skip";
              return (
                <li
                  key={`column-${column.at}`}
                  className="flex flex-col gap-1 py-2 sm:grid sm:grid-cols-[10rem_12rem_auto_1fr] sm:items-center sm:gap-3"
                >
                  <span className="font-medium">{column.header || AVALON_IMPORT.unnamed}</span>
                  <span className="truncate text-muted-foreground">{column.sample}</span>
                  <Pick
                    label={`${column.header} ${AVALON_IMPORT.goesTo}`}
                    value={target}
                    options={AVALON_IMPORT_TARGETS.map((id) => ({
                      id,
                      label: named(AVALON_IMPORT_TARGET_LABELS[id]),
                    }))}
                    onChange={(value) =>
                      setMapping(
                        avalonImportRemap(mapping, { index, target: value as AvalonImportTarget }),
                      )
                    }
                  />
                  <span className="text-xs text-muted-foreground">
                    {column.note ?? (target === "client.kind" ? named(AVALON_IMPORT.kindHint) : "")}
                  </span>
                </li>
              );
            })}
        </ul>
        {status}
        {problemLine}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={startOver} disabled={busy !== null}>
            {AVALON_IMPORT.back}
          </Button>
          <Button
            disabled={busy !== null}
            onClick={() => void send(picked, mapping, choices, checked.rows)}
          >
            {avalonImportCheckButton(checked.rows)}
          </Button>
        </div>
      </div>
    );

  const checkStep =
    checked === null || mapping === null || picked === null ? null : (
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-semibold">{AVALON_IMPORT.whatWillHappen}</h2>
        {checked.asks.currency || checked.asks.dateFormat || mapping.currency !== undefined ? (
          <div className="flex flex-col gap-2 text-sm">
            {checked.asks.currency || mapping.currency !== undefined ? (
              <label className="flex flex-wrap items-center gap-2">
                {AVALON_IMPORT.currencyAsk}
                <Pick
                  label={AVALON_IMPORT.currencyAsk}
                  value={mapping.currency ?? null}
                  placeholder={AVALON_IMPORT.currencyPick}
                  options={avalonImportCurrencies(checked.homeCurrency).map((id) => ({
                    id,
                    label: avalonCurrencyName(id),
                  }))}
                  onChange={(value) => recheck(avalonImportRemap(mapping, { currency: value }))}
                />
              </label>
            ) : null}
            {checked.asks.dateFormat || mapping.dateFormat !== undefined ? (
              <label className="flex flex-wrap items-center gap-2">
                {AVALON_IMPORT.dateAsk} {checked.asks.dateExamples.join(", ")}{" "}
                {AVALON_IMPORT.dateAskAfter}
                <Pick
                  label={AVALON_IMPORT.dateAsk}
                  value={mapping.dateFormat ?? null}
                  placeholder={AVALON_IMPORT.decide}
                  options={AVALON_IMPORT_DATE_FORMATS}
                  onChange={(value) =>
                    recheck({ ...mapping, dateFormat: value === "mdy" ? "mdy" : "dmy" })
                  }
                />
              </label>
            ) : null}
          </div>
        ) : null}
        {decimal ? (
          <section className="flex flex-col gap-1 text-sm">
            <h3 className="font-medium wrap-anywhere">{decimal.title}</h3>
            <RadioGroup
              aria-label={decimal.title}
              className="sm:flex-row sm:flex-wrap"
              disabled={busy !== null}
              value={checked.mapping.decimalMark ?? ""}
              onValueChange={(value) => {
                if (value === "." || value === ",") recheck({ ...mapping, decimalMark: value });
              }}
            >
              {decimal.options.map((option) => (
                <label
                  key={option.id}
                  className="flex min-h-11 cursor-pointer items-center gap-2 sm:min-w-44"
                >
                  <Radio value={option.id} />
                  <span className="flex flex-col">
                    <span className="wrap-anywhere tabular-nums">{option.label}</span>
                    {option.note ? (
                      <span className="text-xs text-muted-foreground">{option.note}</span>
                    ) : null}
                  </span>
                </label>
              ))}
            </RadioGroup>
            <p className="text-xs whitespace-pre-line wrap-anywhere text-muted-foreground">
              {decimal.detail}
            </p>
          </section>
        ) : null}
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {avalonImportTiles(checked, shell).map((tile) => (
            <li key={tile.id} className="rounded-lg border border-border px-3 py-2">
              <p
                className={
                  tile.alert
                    ? "text-xl font-semibold text-warning-foreground"
                    : "text-xl font-semibold"
                }
              >
                {tile.value.toLocaleString()}
              </p>
              <p className="text-xs text-muted-foreground">{tile.label}</p>
            </li>
          ))}
        </ul>
        {checked.matches.length + checked.decide.length === 0 ? null : (
          <section aria-label={AVALON_IMPORT.matchesTitle} className="flex flex-col gap-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">
                {AVALON_IMPORT.matchesTitle} · {checked.matches.length + checked.decide.length}
              </h3>
              <p className="text-xs text-muted-foreground">{m(AVALON_IMPORT.matchesHint)}</p>
            </div>
            <ul className="flex flex-col divide-y divide-border">
              {checked.matches.map((match) => (
                <li
                  key={match.source}
                  className="flex flex-col gap-1 py-2 wrap-anywhere sm:grid sm:grid-cols-[1fr_1fr_auto] sm:items-center sm:gap-3"
                >
                  <span className="font-medium">{avalonImportMatchName(match)}</span>
                  <span className="text-muted-foreground">
                    {avalonImportMatchedBy(match)}
                    {match.kept.length === 0 ? null : (
                      <span className="block text-xs">{avalonImportKeptLine(match.kept)}</span>
                    )}
                  </span>
                  <Pick
                    label={`${match.name} ${AVALON_IMPORT.matchedBy}`}
                    value={avalonImportClientChoice(match, choices)}
                    options={avalonImportClientOptions(match)}
                    onChange={(value) =>
                      recheck(
                        mapping,
                        avalonImportChooseClient(
                          choices,
                          match.source,
                          value as AvalonImportClientDecision,
                        ),
                      )
                    }
                  />
                </li>
              ))}
              {checked.decide.map((near) => (
                <li
                  key={near.source}
                  className="flex flex-col gap-1 py-2 wrap-anywhere sm:grid sm:grid-cols-[1fr_1fr_auto] sm:items-center sm:gap-3"
                >
                  <span className="font-medium">{near.name}</span>
                  <span className="text-muted-foreground">
                    {near.candidates.map(avalonImportCandidate).join(", ")}
                  </span>
                  <Pick
                    label={`${near.name} ${AVALON_IMPORT.decide}`}
                    value={avalonImportClientChoice(near, choices)}
                    placeholder={AVALON_IMPORT.decide}
                    options={avalonImportClientOptions(near)}
                    onChange={(value) =>
                      recheck(
                        mapping,
                        avalonImportChooseClient(
                          choices,
                          near.source,
                          value as AvalonImportClientDecision,
                        ),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        {avalonImportOtherIssues(checked) === 0 ? null : (
          <section aria-label={AVALON_IMPORT.needLook} className="flex flex-col gap-2 text-sm">
            <h3 className="font-semibold">
              {AVALON_IMPORT.needLook} · {avalonImportOtherIssues(checked)}
            </h3>
            {checked.stages.map((stage) => (
              <div key={stage.value} className="flex flex-wrap items-center gap-2">
                <TriangleAlertIcon className="size-4 text-warning-foreground" aria-hidden />
                <span>{avalonImportStageLine(stage)}</span>
                <Pick
                  label={avalonImportStageLine(stage)}
                  value={avalonImportStageChoice(checked, choices, stage.value)}
                  placeholder={AVALON_IMPORT.decide}
                  options={[
                    ...checked.companyStages.map((one) => ({
                      id: one.id,
                      label: avalonImportStagePick(one),
                    })),
                    { id: "skip", label: AVALON_IMPORT.leaveOut },
                  ]}
                  onChange={(value) =>
                    setChoices(avalonImportChooseStage(choices, stage.value, value))
                  }
                />
              </div>
            ))}
            {checked.ownersUnknown === 0 ? null : (
              <p className="flex items-center gap-2">
                <TriangleAlertIcon className="size-4 text-warning-foreground" aria-hidden />
                {avalonImportOwnersLine(checked.ownersUnknown)}
              </p>
            )}
          </section>
        )}
        {checked.leftOut.length + checked.notImported.length === 0 ? null : (
          <section aria-label={AVALON_IMPORT.leftOut} className="flex flex-col gap-1 text-sm">
            <h3 className="font-semibold">{AVALON_IMPORT.leftOut}</h3>
            {checked.notImported.map((one) => (
              <p key={one.header} className="text-muted-foreground">
                {one.header}: {one.reason}
              </p>
            ))}
            {checked.leftOut.slice(0, 50).map((one) => (
              <p key={`${one.line}:${one.reason}`} className="text-muted-foreground">
                {avalonImportLeftOutLine(one)}
              </p>
            ))}
            {avalonImportMoreLine(checked.more + Math.max(0, checked.leftOut.length - 50)) ?? null}
          </section>
        )}
        {status}
        {problemLine}
        {checked.asks.decimalMark || avalonImportReady(checked, choices, mapping) ? null : (
          <p className="text-sm text-muted-foreground">
            {checked.clientReview ? AVALON_IMPORT.decideFirst : AVALON_IMPORT.updateHost}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => {
              setChoices(AVALON_IMPORT_NO_CHOICES);
              setChecked({ ...checked, checked: false });
            }}
          >
            {AVALON_IMPORT.back}
          </Button>
          <Button
            disabled={
              busy !== null || othersWriting || !avalonImportReady(checked, choices, mapping)
            }
            onClick={() => void importNow()}
          >
            {AVALON_IMPORT.import}
          </Button>
        </div>
      </div>
    );

  const doneStep =
    applied === null ? null : (
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">{AVALON_IMPORT.imported}</h2>
          <p className="text-sm text-muted-foreground">{avalonImportDoneLine(applied, shell)}</p>
        </div>
        {avalonImportNoticed(applied, shell).length === 0 ? null : (
          <section
            aria-label={AVALON_IMPORT.noticed}
            className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2 text-sm"
          >
            <h3 className="font-semibold">{AVALON_IMPORT.noticed}</h3>
            {avalonImportNoticed(applied, shell).map((line) => (
              <p key={line} className="flex items-start gap-2">
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                {line}
              </p>
            ))}
          </section>
        )}
        {applied.leftOut.length === 0 ? null : (
          <section aria-label={AVALON_IMPORT.leftOut} className="flex flex-col gap-1 text-sm">
            <h3 className="font-semibold">{AVALON_IMPORT.leftOut}</h3>
            {applied.leftOut.slice(0, 50).map((one) => (
              <p key={`${one.line}:${one.reason}`} className="text-muted-foreground">
                {avalonImportLeftOutLine(one)}
              </p>
            ))}
            {avalonImportMoreLine(applied.more + Math.max(0, applied.leftOut.length - 50)) ?? null}
          </section>
        )}
        {status}
        {problemLine}
        {undoneBlock}
        <div className="flex flex-wrap gap-2">
          {applied.added.deals === 0 || props.onOpenDeals === null ? null : (
            <Button onClick={props.onOpenDeals}>{AVALON_IMPORT.openDeals}</Button>
          )}
          {undone === null ? (
            <Button
              variant="outline"
              disabled={undoing !== null || othersWriting}
              onClick={() => void undoBatch(applied.batch)}
            >
              {AVALON_IMPORT.undo}
            </Button>
          ) : (
            <Button variant="outline" onClick={startOver}>
              {AVALON_IMPORT.another}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{named(AVALON_IMPORT.undoAfter)}</p>
      </div>
    );

  return (
    <div className="scrollbar-gutter-both flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4">
        <Steps at={step} />
        {step === 0 ? fileStep : step === 1 ? columnsStep : step === 2 ? checkStep : doneStep}
      </div>
    </div>
  );
}
