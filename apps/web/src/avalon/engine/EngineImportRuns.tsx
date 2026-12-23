import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  formatAvalonWhen,
  type AvalonEngineTransferRun,
  type AvalonEngineTransferUndone,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { SpaceHeading, SpaceNote, SpaceRowSkeletons, SpaceSurface } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";
import type { EngineImportCalls } from "./engineTransferCalls";

const SHOWN = 10;

interface Held {
  readonly runs: ReadonlyArray<AvalonEngineTransferRun>;
  readonly next: string | undefined;
}

/** What was imported here before, newest first, and the way to take each back. Keyed by its kind. */
export function EngineImportRuns(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly calls: Pick<EngineImportCalls, "runs">;
  readonly online: boolean;
  readonly zone: string | undefined;
  readonly disabled: boolean;
  readonly onUndo: (run: AvalonEngineTransferRun) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [held, setHeld] = useState<Held | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const { orgId } = props.target;
  const { space, kind, online } = props;

  const ask = (before: string | undefined) =>
    props.calls.runs({ orgId, space, kind, ...(before === undefined ? {} : { before }) });
  const take = (
    before: string | undefined,
    answer: Awaited<ReturnType<EngineImportCalls["runs"]>>,
  ) => {
    setReading(false);
    setProblem(answer.ok ? null : answer.problem);
    if (answer.ok)
      setHeld((had) => ({
        runs:
          before === undefined ? answer.value.runs : [...(had?.runs ?? []), ...answer.value.runs],
        next: answer.value.next,
      }));
  };
  const again = (before: string | undefined) => {
    setReading(true);
    void ask(before).then((answer) => take(before, answer));
  };
  const first = useEffectEvent((current: () => boolean) => {
    void ask(undefined).then((answer) => {
      if (current()) take(undefined, answer);
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the earlier imports from the host when this opens and when it is back
  useEffect(() => {
    if (!online) return;
    let current = true;
    first(() => current);
    return () => {
      current = false;
    };
  }, [online]);

  if (held === null && problem === null && !online) return null;
  return (
    <div className="flex flex-col gap-3" data-engine-import-runs>
      <SpaceHeading title={gt`Earlier imports`} />
      {problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {problem}
              <Button
                size="xs"
                variant="outline"
                disabled={reading || !online}
                onClick={() => again(held?.next)}
              >
                {m(AVALON_RETRY)}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {held === null ? (
        problem === null ? (
          <SpaceRowSkeletons rows={2} />
        ) : null
      ) : held.runs.length === 0 ? (
        <SpaceNote>{gt`Nothing imported here yet.`}</SpaceNote>
      ) : (
        <ul className="flex flex-col gap-2">
          {held.runs.map((run) => (
            <li key={run.batch}>
              <SpaceSurface className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {run.file ?? run.kindLabel}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {gt`${{ added: run.added }} added by ${{ name: run.byName }}, ${{ when: formatAvalonWhen(run.at, "dateTimeYear", { zone: props.zone, locale }) }}`}
                  </p>
                  {run.undone === null ? null : (
                    <p className="text-xs text-muted-foreground">
                      {run.undone.left === 0
                        ? gt`Undone by ${{ name: run.undone.byName }}`
                        : gt`Undone by ${{ name: run.undone.byName }}, ${{ left: run.undone.left }} still here`}
                    </p>
                  )}
                </div>
                {run.undone?.left === 0 ? null : (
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
      {held?.next === undefined || problem !== null ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={reading || !online}
          onClick={() => again(held.next)}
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
  const shown = undone.kept.slice(0, SHOWN);
  const rest = undone.left - shown.length;
  return (
    <Alert variant={undone.left > 0 ? "warning" : "info"} data-engine-import-undone>
      <AlertDescription>
        <div className="flex flex-col gap-1.5">
          <span>
            {undone.removed === 1
              ? gt`Removed 1 imported record.`
              : gt`Removed ${{ count: undone.removed }} imported records.`}{" "}
            {undone.left === 0
              ? null
              : undone.left === 1
                ? gt`1 is still here:`
                : gt`${{ count: undone.left }} are still here:`}
          </span>
          {shown.length === 0 ? null : (
            <ul className="list-disc ps-4 text-xs">
              {shown.map((one) => (
                <li key={one.id} className="wrap-anywhere">
                  <span className="font-medium">{one.title}</span>: {one.reason}
                </li>
              ))}
            </ul>
          )}
          {rest <= 0 ? null : (
            <span className="text-xs">
              {shown.length === 0 ? gt`You can't open them.` : gt`And ${{ count: rest }} more.`}
            </span>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}
