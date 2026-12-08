import { kinTaskPinView } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinChatTaskRef, KinRecordKey } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { Link } from "@tanstack/react-router";
import { select, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { kinRecordPlace } from "./kinPlaces";
import { useKinChatOpen } from "./KinSidePanel";
import { KinTaskChatFace } from "./KinWorkStateIcon";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/**
 * Under a task chat's header, which names the task: where it stands, when it is due and its steps,
 * kept current by the chat's stream. It opens the task where the person keeps what a chat opens.
 */
export function KinChatTaskPin(
  props: Here & {
    /** The task as the chat's stream carries it, current; `held` until the stream says. */
    readonly taskAtom: Atom.Atom<KinChatTaskRef | undefined>;
    readonly held: KinChatTaskRef | undefined;
    readonly names: Pick<KinWorkNames, "zone" | "readerZone">;
    readonly now: Date;
  },
) {
  const { taskAtom, held, ...line } = props;
  const task = useAtomValue(taskAtom) ?? held;
  return task === undefined ? null : <KinChatTaskLine {...line} task={task} />;
}

/** The header's mark for a task's chat: the task's state, current. */
export function KinChatTaskFace(props: {
  readonly taskAtom: Atom.Atom<KinChatTaskRef | undefined>;
  readonly held: KinChatTaskRef | undefined;
}) {
  const task = useAtomValue(props.taskAtom) ?? props.held;
  return task === undefined ? null : <KinTaskChatFace state={task.state} />;
}

function KinChatTaskLine(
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
        // The header names the task; the strip says what it doesn't, the title only for a reader.
        aria-label={[task.title, state, due, steps].filter((one) => one !== null).join(" · ")}
        onClick={(event) => open({ kind: "task", key: task.key }, task.title, event)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{task.key}</span>
          {` · ${state}`}
          {due === null ? null : (
            <>
              {" · "}
              <span className={view.late ? "text-destructive-foreground" : undefined}>{due}</span>
            </>
          )}
          {steps === null ? null : ` · ${steps}`}
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
