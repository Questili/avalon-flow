import { KIN_CHECK_CONNECTION } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_SPACE_PROCESS_COPY as copy,
  kinSpaceProcessAction,
  kinSpaceProcessButtons,
  kinSpaceProcessOutcome,
  kinSpaceProcessRequests,
  kinSpaceProcessStatus,
  type KinSpaceProcess,
  type KinSpaceProcessButton,
} from "@t3tools/client-runtime/kin/kinSpaceProcesses";
import type { KinSpaceView } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useId, useState } from "react";

type KinSpaceProcessRequests = ReturnType<typeof kinSpaceProcessRequests>;

/** One set of request ids for a space's workflows, kept while the space is open. */
export const useKinSpaceProcessRequests = () =>
  useState(() => kinSpaceProcessRequests(randomUUID))[0];

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { randomUUID } from "../lib/utils";
import { toastKinDone } from "./kinUndoToast";
import type { Send } from "./space/kit";
import { SpaceSurface } from "./space/surfaces";

const TONE = { draft: "secondary", active: "success", paused: "warning" } as const;

/** A space's workflows on its home, when the host sends any to this reader. */
export function KinSpaceProcesses(props: {
  readonly processes: KinSpaceView["processes"];
  readonly send: Send;
  /** This device may press their buttons; without it they're shown, not offered. */
  readonly canAct: boolean;
  /** Held by the space, so a retry after switching sections still sends the same request. */
  readonly requests: KinSpaceProcessRequests;
}) {
  const { requests } = props;
  const m = useMessages();
  const headingId = useId();
  if (!props.processes?.length) return null;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 id={headingId} className="text-sm font-medium text-muted-foreground">
          {m(copy.section)}
        </h2>
        <p className="text-xs text-muted-foreground">{m(copy.askChief)}</p>
      </div>
      <ul className="grid min-w-0 gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {props.processes.map((process) => (
          <li
            key={`${process.id}:${process.rev}:${process.review?.run ?? ""}:${process.retry ?? ""}`}
            className="min-w-0"
          >
            <ProcessCard
              process={process}
              send={props.send}
              canAct={props.canAct}
              requests={requests}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ProcessCard(props: {
  readonly process: KinSpaceProcess;
  readonly send: Send;
  readonly canAct: boolean;
  readonly requests: KinSpaceProcessRequests;
}) {
  const { process, requests } = props;
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<KinSpaceProcessButton | null>(null);
  const buttons = props.canAct ? kinSpaceProcessButtons(process) : [];

  const press = async (button: KinSpaceProcessButton) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const action = kinSpaceProcessAction(
      process,
      button.action,
      requests.idFor(process, button.action),
    );
    const out = await props.send.shape({ processAction: action }).catch(() => null);
    const result = kinSpaceProcessOutcome(out);
    // An answer the host gave settles the id; a send that may not have arrived keeps it for the retry.
    if (result.done || !result.uncertain) requests.settle(process, button.action);
    setBusy(false);
    if (!result.done) return setProblem(result.problem ?? m(KIN_CHECK_CONNECTION));
    if (button.action === "run") toastKinDone(m(copy.started), null);
    if (button.action === "retry") toastKinDone(m(copy.retrying), null);
    if (button.action === "remove") toastKinDone(m(copy.removed), null);
  };

  return (
    <SpaceSurface
      className="flex h-full min-w-0 flex-col gap-3 px-4 py-3.5 sm:px-5"
      aria-busy={busy}
      data-kin-process={process.id}
    >
      <div className="flex min-w-0 items-start gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold break-words">{process.name}</h3>
        <Badge variant={TONE[process.status]} className="mt-0.5">
          {m(kinSpaceProcessStatus(process))}
        </Badge>
      </div>
      <details open={process.status === "draft"} className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">{m(copy.details)}</summary>
        <p className="pt-2 whitespace-pre-line break-words">{process.summary}</p>
      </details>
      {process.latest || process.figures?.length ? (
        <div className="flex flex-col gap-2 border-t border-border/70 pt-3 dark:border-foreground/[0.08]">
          {process.latest ? (
            <p className="text-sm break-words">
              <span className="text-muted-foreground">{m(copy.latest)}: </span>
              {process.latest}
            </p>
          ) : null}
          {process.figures?.length ? (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
              {process.figures.map((figure) => (
                <div key={figure.label} className="flex min-w-0 flex-col">
                  <dt className="text-xs break-words text-muted-foreground">{figure.label}</dt>
                  <dd className="text-sm font-medium break-words tabular-nums">{figure.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
      {process.review ? (
        <div className="flex flex-col gap-1 rounded-lg bg-info/8 px-3 py-2.5 dark:bg-info/16">
          <p className="text-xs font-medium text-info-foreground">{m(copy.review)}</p>
          <p className="text-sm break-words">{process.review.question}</p>
        </div>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem}
        </p>
      )}
      {buttons.length ? (
        <div className="mt-auto flex flex-wrap gap-2">
          {buttons.map((button) => (
            <Button
              key={button.action}
              size="sm"
              variant={button.primary ? "default" : "outline"}
              disabled={busy}
              aria-busy={busy}
              onClick={() => (button.confirm ? setAsking(button) : void press(button))}
            >
              {m(button.label)}
            </Button>
          ))}
        </div>
      ) : null}
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        {asking?.confirm ? (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{m(asking.confirm.title)}</AlertDialogTitle>
              <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
                <span className="font-medium text-foreground">{process.name}</span>
                <span className="max-h-[50vh] overflow-y-auto text-left whitespace-pre-line break-words">
                  {asking.confirm.detail === "question"
                    ? process.review?.question
                    : process.summary}
                </span>
                {asking.confirm.note ? <span>{m(asking.confirm.note)}</span> : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                {m(copy.cancel)}
              </AlertDialogClose>
              <Button
                disabled={busy}
                onClick={() => {
                  const chosen = asking;
                  setAsking(null);
                  void press(chosen);
                }}
              >
                {m(asking.label)}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        ) : null}
      </AlertDialog>
    </SpaceSurface>
  );
}
