import { kinTaskPinView } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import type { EnvironmentId, KinChatTaskRef, KinRecordKey } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { select, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { kinRecordPlace } from "./kinPlaces";
import { useKinChatOpen } from "./KinSidePanel";
import { KinWorkStateIcon } from "./KinWorkStateIcon";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/**
 * The task a task's chat is about, on top of it and kept current by the chat's stream: where it
 * stands, when it is due and its steps. It opens the task where the person keeps what a chat opens.
 */
export function KinChatTaskPin(
  props: Here & {
    readonly task: KinChatTaskRef;
    readonly names: Pick<KinWorkNames, "zone" | "readerZone">;
    readonly now: Date;
  },
) {
  const { task } = props;
  const gt = useGT();
  const open = useKinChatOpen(props);
  const view = kinTaskPinView(task, props.names, props.now);
  const place = kinRecordPlace({ kind: "task", key: task.key as KinRecordKey });
  const state = gt`${select(
    { state: view.state },
    {
      open: "Not started",
      doing: "In progress",
      waiting: "Waiting",
      done: "Done",
      other: "Dropped",
    },
  )}`;
  const due =
    view.due === null
      ? null
      : view.late
        ? gt`Late, due ${{ day: view.due }}`
        : gt`Due ${{ day: view.due }}`;
  const steps =
    view.steps === null
      ? null
      : gt`${{ done: view.steps.done }} of ${{ total: view.steps.total }} steps`;
  return (
    <div
      role="region"
      aria-label={gt`The task this chat is about`}
      className="flex min-w-0 border-b border-border px-4 py-1.5"
    >
      <Link
        to={place.to}
        params={{ environmentId: props.environmentId, orgId: props.orgId }}
        search={place.search}
        onClick={(event) => open({ kind: "task", key: task.key }, task.title, event)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <KinWorkStateIcon state={task.state} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{view.title}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {state}
            {due === null ? null : (
              <>
                {" · "}
                <span className={view.late ? "text-destructive-foreground" : undefined}>{due}</span>
              </>
            )}
            {steps === null ? null : ` · ${steps}`}
          </span>
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
