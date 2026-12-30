import { AVALON_ENGINE_IMPORT_COPY } from "@t3tools/client-runtime/avalon/engine/importCopy";
import { avalonImportSums } from "@t3tools/client-runtime/avalon/engine/importFile";
import {
  useAvalonImportRuns,
  type AvalonImportCalls,
} from "@t3tools/client-runtime/avalon/engine/importing";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type {
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferRun,
  AvalonEngineTransferUndone,
} from "@t3tools/contracts/avalonEngineTransfer";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";

const SHOWN = 10;

/** What was imported here before, newest first, and the way to take each back. */
export function EngineImportRuns(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly calls: Pick<AvalonImportCalls, "runs">;
  /** Goes up after each import or undo here. */
  readonly changes: number;
  readonly besides: string | undefined;
  readonly online: boolean;
  readonly disabled: boolean;
  readonly onUndo: (run: AvalonEngineTransferRun) => void;
  /** Absent while another file is being settled. */
  readonly onAgain: ((check: AvalonEngineTransferCheckInput) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { onAgain, online } = props;
  const { earlier, lost, problem, reading, retry, running, runs } = useAvalonImportRuns(props);

  const none =
    runs === null || (runs.length + running.length + lost.length === 0 && earlier === null);
  if (problem === null && none) return null;
  return (
    <div className="flex flex-col gap-3" data-engine-import-runs>
      <SpaceHeading title={gt`Earlier imports`} />
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {problem}
              <Button size="xs" variant="outline" disabled={reading || !online} onClick={retry}>
                {m(AVALON_RETRY)}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {runs === null ? null : (
        <ul className="flex flex-col gap-2">
          {running.map((file) => (
            <li key={file ?? ""} role="status">
              <SpaceSurface className="flex items-center gap-3 px-4 py-3 text-sm text-foreground">
                <Spinner className="size-4 shrink-0" />
                <span className="truncate">{m(AVALON_ENGINE_IMPORT_COPY.stillAdding(file))}</span>
              </SpaceSurface>
            </li>
          ))}
          {lost.map(({ again, batch, file }) => (
            <li key={batch}>
              <SpaceSurface className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-foreground">
                <span className="truncate">{m(AVALON_ENGINE_IMPORT_COPY.notAdded(file))}</span>
                {again === undefined || onAgain === undefined ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={m(AVALON_ENGINE_IMPORT_COPY.tryAgainNamed(file))}
                    disabled={props.disabled}
                    onClick={() => onAgain(again)}
                  >
                    {m(AVALON_RETRY)}
                  </Button>
                )}
              </SpaceSurface>
            </li>
          ))}
          {runs.map((run) => (
            <li key={run.batch}>
              <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {run.file ?? run.kindLabel}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {gt`${{ added: avalonImportSums(run).total }} added by ${{ name: run.byName }}, ${{ when: formatAvalonWhen(run.at, "dateTimeYear", { locale }) }}`}
                  </p>
                  {run.undone === null ? null : (
                    <p className="text-xs text-muted-foreground">
                      {run.undone.left === 0
                        ? gt`Undone by ${{ name: run.undone.byName }}`
                        : gt`Undone by ${{ name: run.undone.byName }}, ${{ left: run.undone.left }} still here`}
                    </p>
                  )}
                  {run.undone?.stayed === undefined ? null : (
                    <p className="text-xs text-muted-foreground">{m(run.undone.stayed)}</p>
                  )}
                </div>
                {run.undone?.left === 0 && run.undone.stayed === undefined ? null : (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={props.disabled}
                    onClick={() => props.onUndo(run)}
                  >
                    <RotateCcwIcon />
                    {run.undone === null ? gt`Undo` : gt`Undo the rest`}
                  </Button>
                )}
              </SpaceSurface>
            </li>
          ))}
        </ul>
      )}
      {earlier === null || problem !== null ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={reading || !online}
          onClick={earlier}
        >
          {gt`Show earlier`}
        </Button>
      )}
    </div>
  );
}

/** What an undo took back, and what it had to leave, with why. */
export function EngineImportUndone({ undone }: { readonly undone: AvalonEngineTransferUndone }) {
  const gt = useGT();
  const m = useMessages();
  const { stayed } = undone;
  const shown = undone.kept.slice(0, SHOWN);
  const rest = undone.left - shown.length;
  return (
    <Alert
      variant={undone.left > 0 || stayed !== undefined ? "warning" : "info"}
      data-engine-import-undone
    >
      <AlertDescription>
        <div className="flex flex-col gap-1.5">
          {undone.left === 0 && stayed !== undefined ? null : (
            <span>
              {stayed !== undefined
                ? null
                : undone.removed === 1
                  ? gt`Removed 1 imported record.`
                  : gt`Removed ${{ count: undone.removed }} imported records.`}{" "}
              {undone.left === 0
                ? null
                : undone.left === 1
                  ? gt`1 is still here:`
                  : gt`${{ count: undone.left }} are still here:`}
            </span>
          )}
          {shown.length === 0 ? null : (
            <ul className="list-disc ps-4 text-xs">
              {shown.map((one) => (
                <li key={one.id} className="wrap-anywhere">
                  <span className="font-medium">{one.title}</span>: {one.reason}
                </li>
              ))}
            </ul>
          )}
          {rest <= 0 ? null : <span className="text-xs">{gt`And ${{ count: rest }} more.`}</span>}
          {stayed === undefined ? null : <span>{m(stayed)}</span>}
        </div>
      </AlertDescription>
    </Alert>
  );
}
