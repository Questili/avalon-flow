import type { AvalonReadState } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonWorkRow, type AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkListsMark } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type { AvalonRecord } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleCheckIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { retryAvalonAccess } from "./avalonClient";
import { AvalonNeedsYou } from "./AvalonNeedsYou";
import { pressAvalonTask, useAvalonNextTaskCode, useAvalonOpenTaskRow } from "./avalonNextCode";
import { avalonPlaceOfRecord } from "./avalonPlaces";
import { AvalonReadProblem } from "./AvalonReadProblem";
import {
  SPACE_CANVAS,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SPACE_VARS,
  SpaceHeading,
} from "./space/surfaces";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonMyDueTasks } from "./useAvalonPlaces";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";

const WAITING_FOR_WORK = { records: null, state: { _tag: "loading" }, retry: () => {} } as const;

export interface AvalonTodayDue {
  readonly tasks: ReadonlyArray<AvalonRecord>;
  readonly names: AvalonWorkNames;
  readonly read: AvalonReadState;
  readonly retry: () => void;
  /** False only once it is known that nothing is due. */
  readonly shows: boolean;
}

/** The viewer's own open tasks due by the end of today (late first), for `/avalon`'s landing view. */
export function useAvalonTodayDue(props: AvalonWorkTarget): AvalonTodayDue {
  const state = useAvalonWork(props);
  const ready = state._tag === "ready";
  const directory = useAvalonWorkDirectory(props, ready);
  const mine = useAvalonMyDueTasks(
    props,
    ready ? directory.names.me : null,
    ready && !state.stale ? avalonWorkListsMark(state.live, ["work"]) : null,
  );
  useAvalonNextTaskCode(ready && !state.stale);
  const records = ready && mine.records !== null ? mine.records : [];
  const tasks =
    records.length <= 1
      ? records
      : [...records.filter((record) => record.late), ...records.filter((record) => !record.late)];
  // Someone kept from Work has nothing due here; Work held but stale can't start this read.
  const keptOut = state._tag === "refused" && state.device !== true;
  const blocked = ready && state.stale && mine.records === null;
  const read: AvalonReadState = keptOut
    ? { _tag: "ready" }
    : !ready
      ? state
      : blocked
        ? { _tag: "failed" }
        : mine.state;
  return {
    tasks,
    names: directory.names,
    read,
    retry:
      ready && !blocked
        ? mine.retry
        : () => {
            retryAvalonAccess(props.environmentId);
            appAtomRegistry.refresh(avalonWorkLiveAtom(props));
          },
    shows: tasks.length > 0 || read._tag !== "ready",
  };
}

/** Due today below Waiting on you on `/avalon`: the tasks, or where their read stands. */
export function AvalonTodayDueSection(props: AvalonWorkTarget & { readonly due: AvalonTodayDue }) {
  const { environmentId, orgId } = props;
  const { tasks, names, read, retry } = props.due;
  const gt = useGT();
  const navigate = useNavigate();
  const openRow = useAvalonOpenTaskRow();
  const now = new Date(useNowMinuteMs());
  if (read._tag !== "ready")
    return (
      <AvalonReadProblem
        environmentId={environmentId}
        state={read}
        words={{
          what: gt`Couldn't load your tasks due today.`,
          loading: gt`Checking what is due today…`,
        }}
        placeholder={<></>}
        onRetry={retry}
      />
    );
  if (tasks.length === 0) return null;
  const params = { environmentId, orgId };
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading className="px-1" title={gt`Due today`} count={tasks.length} />
      <ul className={cn("flex flex-col gap-0.5 rounded-xl p-1", SPACE_RAISED)}>
        {tasks.map((record) => {
          const row = avalonWorkRow(record, names, now);
          const detail = [row.about, row.late ? gt`Late` : null, row.due]
            .filter((part) => part !== null)
            .join(" · ");
          return (
            <li key={record.key}>
              <button
                type="button"
                onPointerDown={pressAvalonTask}
                onClick={() =>
                  openRow(
                    record.key,
                    record.title,
                    () =>
                      void navigate({
                        to: "/avalon/$environmentId/$orgId/tasks",
                        params,
                        search: { task: record.key },
                      }),
                  )
                }
                className={cn(
                  "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start",
                  SPACE_ROW_STATES,
                )}
              >
                <CircleCheckIcon
                  aria-hidden
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    row.late ? "text-destructive-foreground" : "text-muted-foreground",
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm text-foreground">{record.title}</span>
                  <span
                    className={cn(
                      "truncate text-xs",
                      row.late ? "text-destructive-foreground" : "text-muted-foreground",
                    )}
                  >
                    {detail}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Avalon with no chat open: what needs you today, above the chat list on a phone. For a teammate
 * that is what is on them. Until Work answers it says where the read stands, with Try
 * again; the fallback stands in only where this person can't read Work.
 */
export function AvalonToday(props: AvalonWorkTarget & { readonly fallback: React.ReactNode }) {
  const { environmentId, orgId } = props;
  const navigate = useNavigate();
  const state = useAvalonWork(props);
  const ready = state._tag === "ready";
  const directory = useAvalonWorkDirectory(props, ready);
  const mine = useAvalonMyDueTasks(
    props,
    ready ? directory.names.me : null,
    ready && !state.stale ? avalonWorkListsMark(state.live, ["work"]) : null,
  );
  useAvalonNextTaskCode(ready && !state.stale);
  // Someone the host keeps from Work gets the fallback; a device whose sign-in can't read it is told.
  if (state._tag === "refused" && state.device !== true) return props.fallback;
  const params = { environmentId, orgId };
  // A held Work that can't be brought up to date can't start your due tasks' first read: that
  // waits on Work, so Work's failure shows and its Try again is the one that helps.
  const blocked = ready && state.stale && mine.records === null;
  const workState: AvalonReadState = !ready
    ? state
    : blocked
      ? { _tag: "failed" }
      : { _tag: "ready" };
  return (
    <div className={cn("w-full self-start md:min-h-full", SPACE_CANVAS)} style={SPACE_VARS}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2.5 px-3 py-3 md:px-5 md:py-4">
        <AvalonNeedsYou
          environmentId={environmentId}
          orgId={orgId}
          directory={directory}
          // Nothing else is read until Work is.
          mine={ready && !blocked ? mine : WAITING_FOR_WORK}
          work={{
            state: workState,
            retry: () => {
              retryAvalonAccess(environmentId);
              appAtomRegistry.refresh(avalonWorkLiveAtom({ environmentId, orgId }));
            },
          }}
          onOpenTask={(task) =>
            void navigate({ to: "/avalon/$environmentId/$orgId/tasks", params, search: { task } })
          }
          onOpenList={(open) =>
            avalonPlaceOfRecord({ list: open.list }) === "money"
              ? void navigate({
                  to: "/avalon/$environmentId/$orgId/money",
                  params,
                  search: { list: open.list },
                })
              : void navigate({
                  to: "/avalon/$environmentId/$orgId/list/$list",
                  params: { ...params, list: open.list },
                })
          }
          // The count row goes straight to what Money wants looked at; Back comes back here.
          onOpenMoney={(look) =>
            void navigate({
              to: "/avalon/$environmentId/$orgId/money",
              params,
              search: look ? { money: "look" } : {},
            })
          }
        />
      </div>
    </div>
  );
}
