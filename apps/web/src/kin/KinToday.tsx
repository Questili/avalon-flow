import type { KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinWorkRow, type KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { kinWorkListsMark } from "@t3tools/client-runtime/kin/kinWorkStream";
import type { KinRecord } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleCheckIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { retryKinAccess } from "./kinClient";
import { KinNeedsYou } from "./KinNeedsYou";
import { pressKinTask, useKinNextTaskCode, useKinOpenTaskRow } from "./kinNextCode";
import { kinPlaceOfRecord } from "./kinPlaces";
import { KinReadProblem } from "./KinReadProblem";
import {
  SPACE_CANVAS,
  SPACE_RAISED,
  SPACE_ROW_STATES,
  SPACE_VARS,
  SpaceHeading,
} from "./space/surfaces";
import { useNowMinuteMs } from "./useKinClock";
import { useKinMyDueTasks } from "./useKinPlaces";
import { kinWorkLiveAtom, useKinWork, useKinWorkDirectory, type KinWorkTarget } from "./useKinWork";

const WAITING_FOR_WORK = { records: null, state: { _tag: "loading" }, retry: () => {} } as const;

export interface KinTodayDue {
  readonly tasks: ReadonlyArray<KinRecord>;
  readonly names: KinWorkNames;
  readonly read: KinReadState;
  readonly retry: () => void;
  /** False only once it is known that nothing is due. */
  readonly shows: boolean;
}

/** The viewer's own open tasks due by the end of today (late first), for `/kin`'s landing view. */
export function useKinTodayDue(props: KinWorkTarget): KinTodayDue {
  const state = useKinWork(props);
  const ready = state._tag === "ready";
  const directory = useKinWorkDirectory(props, ready);
  const mine = useKinMyDueTasks(
    props,
    ready ? directory.names.me : null,
    ready && !state.stale ? kinWorkListsMark(state.live, ["work"]) : null,
  );
  useKinNextTaskCode(ready && !state.stale);
  const records = ready && mine.records !== null ? mine.records : [];
  const tasks =
    records.length <= 1
      ? records
      : [...records.filter((record) => record.late), ...records.filter((record) => !record.late)];
  // Someone kept from Work has nothing due here; Work held but stale can't start this read.
  const keptOut = state._tag === "refused" && state.device !== true;
  const blocked = ready && state.stale && mine.records === null;
  const read: KinReadState = keptOut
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
            retryKinAccess(props.environmentId);
            appAtomRegistry.refresh(kinWorkLiveAtom(props));
          },
    shows: tasks.length > 0 || read._tag !== "ready",
  };
}

/** Due today below Waiting on you on `/kin`: the tasks, or where their read stands. */
export function KinTodayDueSection(props: KinWorkTarget & { readonly due: KinTodayDue }) {
  const { environmentId, orgId } = props;
  const { tasks, names, read, retry } = props.due;
  const gt = useGT();
  const navigate = useNavigate();
  const openRow = useKinOpenTaskRow();
  const now = new Date(useNowMinuteMs());
  if (read._tag !== "ready")
    return (
      <KinReadProblem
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
          const row = kinWorkRow(record, names, now);
          const detail = [row.about, row.late ? gt`Late` : null, row.due]
            .filter((part) => part !== null)
            .join(" · ");
          return (
            <li key={record.key}>
              <button
                type="button"
                onPointerDown={pressKinTask}
                onClick={() =>
                  openRow(
                    record.key,
                    record.title,
                    () =>
                      void navigate({
                        to: "/kin/$environmentId/$orgId/tasks",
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
 * Kin with no chat open: what needs you today, above the chat list on a phone. For a teammate
 * that is what is on them. Until Work answers it says where the read stands, with Try
 * again; the fallback stands in only where this person can't read Work.
 */
export function KinToday(props: KinWorkTarget & { readonly fallback: React.ReactNode }) {
  const { environmentId, orgId } = props;
  const navigate = useNavigate();
  const state = useKinWork(props);
  const ready = state._tag === "ready";
  const directory = useKinWorkDirectory(props, ready);
  const mine = useKinMyDueTasks(
    props,
    ready ? directory.names.me : null,
    ready && !state.stale ? kinWorkListsMark(state.live, ["work"]) : null,
  );
  useKinNextTaskCode(ready && !state.stale);
  // Someone the host keeps from Work gets the fallback; a device whose sign-in can't read it is told.
  if (state._tag === "refused" && state.device !== true) return props.fallback;
  const params = { environmentId, orgId };
  // A held Work that can't be brought up to date can't start your due tasks' first read: that
  // waits on Work, so Work's failure shows and its Try again is the one that helps.
  const blocked = ready && state.stale && mine.records === null;
  const workState: KinReadState = !ready ? state : blocked ? { _tag: "failed" } : { _tag: "ready" };
  return (
    <div className={cn("w-full self-start md:min-h-full", SPACE_CANVAS)} style={SPACE_VARS}>
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2.5 px-3 py-3 md:px-5 md:py-4">
        <KinNeedsYou
          environmentId={environmentId}
          orgId={orgId}
          directory={directory}
          // Nothing else is read until Work is.
          mine={ready && !blocked ? mine : WAITING_FOR_WORK}
          work={{
            state: workState,
            retry: () => {
              retryKinAccess(environmentId);
              appAtomRegistry.refresh(kinWorkLiveAtom({ environmentId, orgId }));
            },
          }}
          onOpenTask={(task) =>
            void navigate({ to: "/kin/$environmentId/$orgId/tasks", params, search: { task } })
          }
          onOpenList={(open) =>
            kinPlaceOfRecord({ list: open.list }) === "money"
              ? void navigate({
                  to: "/kin/$environmentId/$orgId/money",
                  params,
                  search: { list: open.list },
                })
              : void navigate({
                  to: "/kin/$environmentId/$orgId/list/$list",
                  params: { ...params, list: open.list },
                })
          }
          // The count row goes straight to what Money wants looked at; Back comes back here.
          onOpenMoney={(look) =>
            void navigate({
              to: "/kin/$environmentId/$orgId/money",
              params,
              search: look ? { money: "look" } : {},
            })
          }
        />
      </div>
    </div>
  );
}
