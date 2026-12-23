import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinTaskPinView, kinTaskPinWords } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, type KinChatRecordRef, type KinChatTaskRef } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";

import { KIN_ENGINE_PATH } from "./kinPlaceSearch";
import { KinTaskChatFace } from "./KinWorkStateIcon";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/**
 * Under a task chat's header, which names the task: where it stands, who holds it, when it is due,
 * its steps and the next one,
 * kept current by the chat's stream. It opens the task in its Space.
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
  return task === undefined ? null : <KinChatTaskLine key={task.key} {...line} task={task} />;
}

/** Under a custom record's discussion header: a link back to the record it belongs to. */
export function KinChatRecordPin(props: Here & { readonly recordRef: KinChatRecordRef }) {
  const { recordRef } = props;
  const messages = useMessages();
  return (
    <div
      role="region"
      aria-label={messages(KIN_SPACE_COPY.openRecord)}
      className="flex min-w-0 items-center gap-1 border-b border-border px-4 py-1.5"
    >
      <Link
        to={KIN_ENGINE_PATH}
        params={{
          environmentId: props.environmentId,
          orgId: props.orgId,
          space: recordRef.space,
        }}
        search={{ record: recordRef.key }}
        aria-label={`${messages(KIN_SPACE_COPY.openRecord)}: ${recordRef.title}`}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs font-medium text-foreground">{recordRef.title}</span>
        <ChevronRightIcon aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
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
  const messages = useMessages();
  const view = kinTaskPinView(task, props.names, props.now);
  const words = kinTaskPinWords(view, messages);
  const { state, due, steps, holder, next } = words;
  return (
    <div
      role="region"
      aria-label={gt`The task this chat is about`}
      className="flex min-w-0 items-center gap-1 border-b border-border px-4 py-1.5"
    >
      <Link
        to={KIN_ENGINE_PATH}
        params={{ environmentId: props.environmentId, orgId: props.orgId, space: task.space }}
        search={{ record: task.key }}
        // The header names the task; the strip says what it doesn't, the title only for a reader.
        aria-label={[task.title, state, holder, due, steps, next]
          .filter((one) => one !== null)
          .join(" · ")}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            <span className="font-medium text-foreground">{state}</span>
            {holder === null ? null : `${state === null ? "" : " · "}${holder}`}
            {due === null ? null : (
              <>
                {state === null && holder === null ? null : " · "}
                <span className={view.late ? "text-destructive-foreground" : undefined}>{due}</span>
              </>
            )}
            {steps === null ? null : ` · ${steps}`}
          </span>
          {next === null ? null : (
            <span className="truncate text-xs text-muted-foreground">{next}</span>
          )}
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </div>
  );
}
