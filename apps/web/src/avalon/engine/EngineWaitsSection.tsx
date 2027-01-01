import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  type AvalonOpenBillBatch,
  avalonSpaceWaitName,
  avalonSpaceWaitParts,
  type AvalonSpaceWaitRow,
} from "@t3tools/client-runtime/avalon/engine/waits";
import {
  type AvalonWaitPressed,
  type AvalonWaitCalls,
  makeAvalonWaitCalls,
  useAvalonWaitSteps,
} from "@t3tools/client-runtime/avalon/engine/waitSteps";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { avalonHoldPlace } from "../avalonFocus";
import { avalonHookApp } from "../avalonHookApp";
import { AvalonNoticeMark } from "../AvalonNoticeMark";
import { AvalonPendingLabel } from "../AvalonPendingLabel";
import { AVALON_BILLS_PATH } from "../avalonPlaceSearch";
import { AVALON_TASK_LEAD_TONE, AvalonNumberedLine } from "../AvalonTaskRowParts";
import { avalonIsElsewhere, toastAvalonDone, toastAvalonUndo } from "../avalonUndoToast";
import { useAvalonHostAt } from "../useAvalonHost";
import { useAvalonWorkDirectory } from "../useAvalonWork";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";
import { avalonEngineHooks } from "./avalonEngineHooks";
import { ENGINE_UNDO_FOR, engineUndoPlace } from "./engineAddUndo";

const useAvalonWaitCalls = makeAvalonWaitCalls(avalonHookApp, avalonEngineHooks);
const EngineWaitForm = lazy(() => import("./EngineWaitForm"));

interface Waits {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly rows: ReadonlyArray<AvalonSpaceWaitRow>;
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
  readonly nowMs: number;
  readonly onUnfold: (key: string) => void;
}

/** Waiting records from live Spaces and scanned bills to decide on, as one list on Home. */
export function EngineWaitsSection(props: Waits) {
  const calls = useAvalonWaitCalls(props);
  const online = avalonHostLink(useAvalonHostAt(props.environmentId)) === "connected";
  const { names } = useAvalonWorkDirectory(props, true);
  return (
    <EngineWaits
      // A form opened over one company's list never carries on over another's.
      key={`${props.environmentId}:${props.orgId}`}
      {...props}
      me={names.me ?? ""}
      zone={names.zone ?? undefined}
      calls={calls}
      online={online}
    />
  );
}

/** The same with its calls to the host given, so it can stand without one. */
export function EngineWaits(
  props: Waits & {
    readonly me: string;
    /** The company's, which says what day it is. */
    readonly zone?: string | undefined;
    readonly calls: AvalonWaitCalls;
    readonly online: boolean;
  },
) {
  const m = useMessages();
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const { rows, stepOf } = useAvalonWaitSteps(target, props.rows, props.calls);
  const [opened, setOpened] = useState<Extract<
    AvalonWaitPressed,
    { readonly _tag: "form" }
  > | null>(null);
  const press = async (
    item: AvalonEngineWaitItem,
    run: () => Promise<AvalonWaitPressed | null>,
  ) => {
    const refocus = avalonHoldPlace(item.recordId);
    const place = engineUndoPlace({ target, me: props.me });
    const came = await run();
    if (came === null) return;
    // Only a save is still told of over another company; nothing opens there.
    if ((came._tag === "form" || came._tag === "open") && avalonIsElsewhere(place)) return;
    if (came._tag === "form") return setOpened(came);
    if (came._tag === "open")
      return void navigate({
        to: "/avalon/$environmentId/$orgId/engine/$space",
        params: { environmentId, orgId, space: item.space },
        search: { record: item.recordId },
      });
    refocus();
    if (came._tag === "failed") return toastAvalonDone("", came.say);
    toastAvalonUndo({
      title: `${came.did}: ${came.to}`,
      timeout: ENGINE_UNDO_FOR,
      place,
      undone: gt`Put back`,
      undo: () => came.undo(m),
    });
  };
  const dialog =
    opened === null ? null : (
      <Suspense>
        <EngineWaitForm
          target={target}
          form={opened.form}
          about={opened.about}
          calls={props.calls}
          online={props.online}
          onClose={() => setOpened(null)}
        />
      </Suspense>
    );
  if (rows.length === 0 && props.batches.length === 0) return <>{dialog}</>;
  const now = new Date(props.nowMs);
  const look = { now: props.nowMs, zone: props.zone, locale, m };
  return (
    <>
      {dialog}
      <SpaceSurface className="overflow-hidden">
        <ul
          className={cn("flex flex-col divide-y", SPACE_HAIRLINE)}
          data-avalon-engine-waits=""
          data-avalon-block=""
        >
          {rows.map((row) => {
            if (row._tag === "alike")
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-start",
                      SPACE_ROW_STATES,
                    )}
                    onClick={() => props.onUnfold(row.key)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium text-foreground">
                        {row.title}
                      </span>
                      <span className="truncate text-xs text-muted-foreground">{row.detail}</span>
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground/60"
                    />
                  </button>
                </li>
              );
            if (row._tag === "rest")
              return (
                <li key={row.key}>
                  <button
                    type="button"
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-start text-sm text-muted-foreground",
                      SPACE_ROW_STATES,
                    )}
                    onClick={() => props.onUnfold(row.key)}
                  >
                    <span className="min-w-0 flex-1">
                      {row.count === null
                        ? m(AVALON_ENGINE_PAGE_COPY.moreIn(row.spaceName))
                        : m(AVALON_ENGINE_PAGE_COPY.countMoreIn(row.count, row.spaceName))}
                    </span>
                    <ChevronDownIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground/60"
                    />
                  </button>
                </li>
              );
            const { item } = row;
            const { title, number } = avalonSpaceWaitName(item);
            const { late, due, rest } = avalonSpaceWaitParts(item, look);
            const quiet = [due, rest].filter(Boolean).join(" · ");
            const step = stepOf(item);
            return (
              <li key={row.key} className="flex flex-col sm:flex-row sm:items-center">
                <Link
                  data-avalon-row={item.recordId}
                  to="/avalon/$environmentId/$orgId/engine/$space"
                  params={{
                    environmentId: props.environmentId,
                    orgId: props.orgId,
                    space: item.space,
                  }}
                  search={{ record: item.recordId }}
                  className={cn(
                    "flex min-h-12 min-w-0 flex-1 items-center gap-3 px-4 py-2 sm:self-stretch",
                    SPACE_ROW_STATES,
                  )}
                >
                  <AvalonNoticeMark kind="reminder" late={late !== null} />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="line-clamp-2 text-sm font-medium text-foreground wrap-anywhere">
                      {title}
                    </span>
                    <span className="line-clamp-2 min-w-0 text-xs text-muted-foreground wrap-anywhere max-[24rem]:line-clamp-3">
                      {late === null ? null : (
                        <span className={cn("font-medium", AVALON_TASK_LEAD_TONE.late)}>
                          {late}
                        </span>
                      )}
                      {late === null || quiet === "" ? null : " · "}
                      <AvalonNumberedLine line={quiet} number={number} />
                    </span>
                  </div>
                  {item.amount === undefined ? null : (
                    <span className="shrink-0 text-sm font-medium text-foreground tabular-nums">
                      {avalonMoneyText(item.amount)}
                    </span>
                  )}
                  {step !== undefined ? null : (
                    <ChevronRightIcon
                      aria-hidden
                      className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                    />
                  )}
                </Link>
                {step === undefined ? null : (
                  <span className="shrink-0 px-4 pb-3 sm:ps-0 sm:pe-3 sm:pb-0" data-avalon-tick="">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`${step.label}: ${item.title}`}
                      disabled={step.busy}
                      aria-busy={step.busy}
                      onClick={() => void press(item, step.press)}
                    >
                      <AvalonPendingLabel pending={step.busy}>{step.label}</AvalonPendingLabel>
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
          {props.batches.map((batch) => (
            <li key={batch.batchId}>
              <Link
                to={AVALON_BILLS_PATH}
                params={{ environmentId: props.environmentId, orgId: props.orgId }}
                search={{ batch: batch.batchId }}
                className={cn("flex min-h-12 items-center gap-3 px-4 py-2", SPACE_ROW_STATES)}
              >
                <AvalonNoticeMark kind="bill" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="line-clamp-2 text-sm font-medium text-foreground">
                    {AVALON_BILLS.batchTitle(batch.addedAt, now)}
                  </span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {AVALON_BILLS.toLookAt(batch.bills)}
                  </span>
                </div>
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                />
              </Link>
            </li>
          ))}
        </ul>
      </SpaceSurface>
    </>
  );
}
