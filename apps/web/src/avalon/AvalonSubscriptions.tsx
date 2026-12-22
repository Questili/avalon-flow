import { useAtomValue } from "@effect/atom-react";
import { avalonRateDay, type AvalonRates } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_SUBSCRIPTIONS,
  avalonSubscriptionActions,
  avalonSubscriptionsList,
  type AvalonFigureLine,
  type AvalonSubscriptionRow,
  type AvalonSubscriptionUndo,
} from "@t3tools/client-runtime/avalon/avalonSubscriptions";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import type { AvalonListDefinition, AvalonRecordKey } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { MessageSquareIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonEstimateText, AvalonSetRateButton } from "./AvalonMoneyEstimate";
import {
  AvalonWorkNotice,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
  AvalonLoadFailed,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import { SpaceEntryNewDialog } from "./space/SpaceEntryNew";
import { avalonHostConnected } from "./useAvalonHost";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonLists,
  useAvalonRates,
  useAvalonSubscriptions,
} from "./useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

const OPENS =
  "rounded-md outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/** A figure with a line per currency, each foreign one with its estimate under it. */
function Lines(props: {
  readonly label: string;
  readonly lines: ReadonlyArray<AvalonFigureLine>;
  readonly basis: ReadonlyArray<string>;
  readonly note?: string;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5 px-2 py-1.5">
      <span className="text-xs text-muted-foreground">{props.label}</span>
      {props.lines.length === 0 ? (
        <span className="text-xl font-semibold tracking-tight text-foreground">Nothing</span>
      ) : (
        props.lines.map((line) => (
          <span key={line.currency} className="flex flex-col items-start">
            <span className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
              {line.text}
            </span>
            {line.estimate === null ? null : (
              <AvalonEstimateText text={line.estimate} basis={props.basis} />
            )}
          </span>
        ))
      )}
      {props.note === undefined ? null : (
        <span className="text-xs text-muted-foreground">{props.note}</span>
      )}
    </div>
  );
}

/** One subscription: what and what for on the left; its amount, estimate and renewal on the right. */
function SubscriptionRow(props: {
  readonly row: AvalonSubscriptionRow;
  readonly busy: boolean;
  readonly canChange: boolean;
  readonly onOpen: () => void;
  readonly onCancel?: () => void;
  readonly onUndo?: () => void;
}) {
  const { row } = props;
  return (
    <div className="flex items-center gap-2 border-b border-border/60 py-1 last:border-b-0">
      <button
        type="button"
        aria-label={row.accessibilityLabel}
        onClick={props.onOpen}
        className={cn("flex min-w-0 flex-1 items-start gap-3 px-2 py-1.5 text-start", OPENS)}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span
            className={cn(
              "truncate text-sm",
              row.cancelled ? "text-muted-foreground" : "text-foreground",
            )}
          >
            {row.title}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {[row.purpose, row.cycle, row.who].filter(Boolean).join(" · ")}
          </span>
          <span
            className={cn(
              "truncate text-xs font-medium",
              row.cancelled ? "text-destructive-foreground" : "text-muted-foreground",
            )}
          >
            {row.cancelled ? `${AVALON_SUBSCRIPTIONS.cancelled} · ${row.when}` : row.when}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end text-sm text-foreground tabular-nums">
          {row.amount}
          {row.estimate === null ? null : (
            <span className="text-xs text-muted-foreground">{row.estimate}</span>
          )}
        </span>
      </button>
      {props.canChange && props.onUndo !== undefined ? (
        <Button size="xs" variant="outline" disabled={props.busy} onClick={props.onUndo}>
          {AVALON_SUBSCRIPTIONS.undoCancel}
        </Button>
      ) : null}
      {props.canChange && props.onCancel !== undefined ? (
        <Button
          size="xs"
          variant="ghost"
          aria-label={`${AVALON_SUBSCRIPTIONS.cancel}: ${row.title}`}
          disabled={props.busy}
          onClick={props.onCancel}
        >
          Cancel
        </Button>
      ) : null}
    </div>
  );
}

/** Money's Subscriptions: one line of what they cost a month, opening the full view. */
export function AvalonSubscriptionsSection(
  props: AvalonWorkTarget & {
    readonly lists: ReadonlyArray<AvalonListDefinition>;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly rates: AvalonRates | null;
    readonly onOpen: () => void;
  },
) {
  const agent = useAvalonAskAgent(props);
  const def = avalonSubscriptionsList(props.lists);
  if (def !== null) return <AvalonSubscriptionsLine {...props} def={def} />;
  // Before there is a list, only the way to ask an agent to start one.
  if (agent === null) return null;
  return (
    <AvalonWorkSection
      title={AVALON_SUBSCRIPTIONS.title}
      action={
        <Button
          size="xs"
          variant="ghost"
          onClick={() => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)}
        >
          <PlusIcon />
          {AVALON_SUBSCRIPTIONS.add}
        </Button>
      }
    >
      {null}
    </AvalonWorkSection>
  );
}

function AvalonSubscriptionsLine(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly rates: AvalonRates | null;
    readonly onOpen: () => void;
  },
) {
  const { view, state } = useAvalonSubscriptions(
    props,
    props.def,
    props.directory,
    props.seq,
    props.rates,
  );
  return (
    <AvalonWorkSection
      title={AVALON_SUBSCRIPTIONS.title}
      fold={{
        summary: state.loading && state.records.length === 0 ? null : view.summary,
        onOpen: props.onOpen,
      }}
    >
      {null}
    </AvalonWorkSection>
  );
}

/** Subscriptions as their own view beside Money: figures per currency, what renews, every one. */
export function AvalonSubscriptionsPage(
  props: AvalonWorkTarget & {
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const seq = props.stale ? null : props.live.seq;
  const lists = useAvalonLists(props, { enabled: true });
  const rates = useAvalonRates(props);
  const agent = useAvalonAskAgent(props);
  const def = avalonSubscriptionsList(avalonListsOf(lists));
  if (lists.state._tag === "refused") return <AvalonWorkNotice {...AVALON_MONEY.onlyOwner} />;
  if (lists.state._tag !== "ready")
    return lists.state._tag === "loading" ? (
      <div
        className="mx-auto w-full max-w-3xl p-4"
        role="status"
        aria-label="Loading subscriptions"
      >
        <AvalonWorkRowSkeletons />
      </div>
    ) : (
      <AvalonLoadFailed
        what={AVALON_SUBSCRIPTIONS.loadFailed}
        cause={lists.state._tag === "failed" ? lists.state.cause : null}
        onRetry={lists.refresh}
        className="mx-auto w-full max-w-3xl p-4"
      />
    );
  if (def === null)
    return (
      <AvalonWorkNotice
        {...AVALON_SUBSCRIPTIONS.none}
        action={
          agent === null ? undefined : (
            <Button size="sm" onClick={() => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)}>
              <PlusIcon />
              {AVALON_SUBSCRIPTIONS.add}
            </Button>
          )
        }
      />
    );
  return <AvalonSubscriptionsBody {...props} def={def} seq={seq} rates={rates} />;
}

function AvalonSubscriptionsBody(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly stale: boolean;
    readonly rates: AvalonRates | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const { environmentId, orgId } = props;
  const m = useMessages();
  const { view, state, entries } = useAvalonSubscriptions(
    props,
    props.def,
    props.directory,
    props.seq,
    props.rates,
  );
  const agent = useAvalonAskAgent(props);
  const update = useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
  const canChange = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<AvalonSubscriptionUndo | null>(null);
  const canAddDirect = canCreate && props.def.archivedAt === null;
  const onAdd = canAddDirect
    ? () => setAdding(true)
    : agent !== null
      ? () => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)
      : undefined;
  const actions = avalonSubscriptionActions({
    environmentId,
    orgId,
    def: props.def,
    online: () => avalonHostConnected(environmentId),
    update,
    refresh: entries.refresh,
    set: { busy: setBusy, problem: setProblem, undo: setUndo },
  });
  const basis = (props.rates?.rates ?? []).map(
    (rate) =>
      `${rate.currency}: ${props.rates?.home} ${rate.rate} as of ${avalonRateDay(rate.asOf)}`,
  );
  const rows = (list: ReadonlyArray<AvalonSubscriptionRow>, cancelled: boolean) =>
    list.map((row) => (
      <SubscriptionRow
        key={row.key}
        row={row}
        busy={busy !== null}
        canChange={canChange && actions.cancellable}
        onOpen={() => props.onOpenKey(row.key as AvalonRecordKey)}
        {...(cancelled
          ? { onUndo: () => void actions.restore(row) }
          : { onCancel: () => void actions.cancel(row) })}
      />
    ));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both">
      <div
        className={cn(
          "mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 pt-4",
          state.refreshing && "opacity-70",
        )}
      >
        <div className="flex flex-wrap items-center gap-2 px-2">
          <h2 className="text-sm font-medium text-foreground">{AVALON_SUBSCRIPTIONS.title}</h2>
          {agent !== null || onAdd !== undefined ? (
            <div className="ms-auto flex items-center gap-1">
              {agent === null ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => agent.ask(AVALON_SUBSCRIPTIONS.askAbout)}
                >
                  <MessageSquareIcon />
                  Ask {agent.name}
                </Button>
              )}
              {onAdd === undefined ? null : (
                <Button size="xs" variant="outline" onClick={onAdd}>
                  <PlusIcon />
                  {AVALON_SUBSCRIPTIONS.add}
                </Button>
              )}
            </div>
          ) : null}
        </div>
        {props.stale || state.stale ? (
          <div className="px-2">
            <AvalonWorkStaleLine environmentId={environmentId} onRetry={entries.refresh} />
          </div>
        ) : null}
        {problem === null ? null : (
          <Alert variant="error">
            <AlertDescription>{problem}</AlertDescription>
            <AlertAction>
              <Button size="xs" variant="outline" onClick={() => setProblem(null)}>
                Dismiss
              </Button>
            </AlertAction>
          </Alert>
        )}
        {undo === null ? null : (
          <Alert variant="success">
            <AlertDescription>Marked {undo.title} cancelled.</AlertDescription>
            <AlertAction>
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => actions.undo(undo, view.cancelled)}
              >
                Undo
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setUndo(null)}>
                Dismiss
              </Button>
            </AlertAction>
          </Alert>
        )}
        {state.loading && state.records.length === 0 ? (
          <div role="status" aria-label="Loading subscriptions">
            <AvalonWorkRowSkeletons />
          </div>
        ) : state.records.length === 0 ? (
          <AvalonWorkNotice
            {...AVALON_SUBSCRIPTIONS.none}
            action={
              onAdd === undefined ? undefined : (
                <Button size="sm" onClick={onAdd}>
                  <PlusIcon />
                  {AVALON_SUBSCRIPTIONS.add}
                </Button>
              )
            }
          />
        ) : (
          <>
            <section className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                <Lines
                  label={AVALON_SUBSCRIPTIONS.monthly}
                  lines={view.monthly}
                  basis={basis}
                  note={AVALON_SUBSCRIPTIONS.monthlyNote}
                />
                <Lines label={AVALON_SUBSCRIPTIONS.runRate} lines={view.runRate} basis={basis} />
                <Lines
                  label={AVALON_SUBSCRIPTIONS.thisMonth}
                  lines={view.thisMonth}
                  basis={basis}
                />
                <Lines
                  label={AVALON_SUBSCRIPTIONS.yearSoFar}
                  lines={view.yearSoFar}
                  basis={basis}
                />
              </div>
              <div className="flex flex-col items-start gap-1 px-2">
                {view.monthlyAll === null ? null : (
                  <AvalonEstimateText
                    text={`${view.monthlyAll} a month (estimate)`}
                    basis={basis}
                  />
                )}
                <AvalonSetRateButton {...props} currencies={view.missingRates} />
                {view.uncounted === 0 ? null : (
                  <p className="text-xs text-muted-foreground">
                    {view.uncounted === 1
                      ? "1 has no cycle set, so it isn't in these figures."
                      : `${view.uncounted} have no cycle set, so they aren't in these figures.`}
                  </p>
                )}
              </div>
            </section>
            <AvalonWorkSection title={AVALON_SUBSCRIPTIONS.renewing}>
              {view.renewing.length === 0 ? (
                <p className="px-2 text-sm text-muted-foreground">
                  {AVALON_SUBSCRIPTIONS.nothingRenewing}
                </p>
              ) : (
                <div className="flex flex-col">{rows(view.renewing, false)}</div>
              )}
            </AvalonWorkSection>
            <AvalonWorkSection title={`${AVALON_SUBSCRIPTIONS.active} · ${view.active.length}`}>
              {view.active.length === 0 ? (
                <p className="px-2 text-sm text-muted-foreground">Nothing active.</p>
              ) : (
                <div className="flex flex-col">{rows(view.active, false)}</div>
              )}
            </AvalonWorkSection>
            {view.cancelled.length === 0 ? null : (
              <AvalonWorkSection
                title={`${AVALON_SUBSCRIPTIONS.cancelled} · ${view.cancelled.length}`}
              >
                <div className="flex flex-col">{rows(view.cancelled, true)}</div>
              </AvalonWorkSection>
            )}
          </>
        )}
        {state.loading && state.records.length === 0 ? null : (
          <p className="px-2 text-pretty text-xs text-muted-foreground">
            {m(AVALON_MODEL_COST.signIns)}
          </p>
        )}
      </div>
      {adding && canAddDirect ? (
        <SpaceEntryNewDialog
          kit={{ target: props }}
          list={props.def.list}
          onAdded={(key) => {
            setAdding(false);
            entries.refresh();
            props.onOpenKey(key);
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}
