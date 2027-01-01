import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonTaskPinView,
  avalonTaskPinWords,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatRecordRef, AvalonChatTaskRef } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as Atom from "effect/reactivity/Atom";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";

import { AVALON_ENGINE_PATH } from "./avalonPlaceSearch";
import { AvalonTaskChatFace } from "./AvalonWorkStateIcon";

type Here = { readonly environmentId: EnvironmentId; readonly orgId: string };

/**
 * Under a task chat's header, which names the task: where it stands, who holds it, when it is due,
 * its steps and the next one,
 * kept current by the chat's stream. It opens the task in its Space.
 */
export function AvalonChatTaskPin(
  props: Here & {
    /** The task as the chat's stream carries it, current; `held` until the stream says. */
    readonly taskAtom: Atom.Atom<AvalonChatTaskRef | undefined>;
    readonly held: AvalonChatTaskRef | undefined;
    readonly names: Pick<AvalonWorkNames, "zone" | "readerZone">;
    readonly now: Date;
  },
) {
  const { taskAtom, held, ...line } = props;
  const task = useAtomValue(taskAtom) ?? held;
  return task === undefined ? null : <AvalonChatTaskLine key={task.key} {...line} task={task} />;
}

/** Under a custom record's discussion header: a link back to the record it belongs to. */
export function AvalonChatRecordPin(props: Here & { readonly recordRef: AvalonChatRecordRef }) {
  const { recordRef } = props;
  const messages = useMessages();
  return (
    <div
      role="region"
      aria-label={messages(AVALON_SPACE_COPY.openRecord)}
      className="flex min-w-0 items-center gap-1 border-b border-border px-4 py-1.5"
    >
      <Link
        to={AVALON_ENGINE_PATH}
        params={{
          environmentId: props.environmentId,
          orgId: props.orgId,
          space: recordRef.space,
        }}
        search={{ record: recordRef.key }}
        aria-label={`${messages(AVALON_SPACE_COPY.openRecord)}: ${recordRef.title}`}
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
export function AvalonChatTaskFace(props: {
  readonly taskAtom: Atom.Atom<AvalonChatTaskRef | undefined>;
  readonly held: AvalonChatTaskRef | undefined;
}) {
  const task = useAtomValue(props.taskAtom) ?? props.held;
  return task === undefined ? null : <AvalonTaskChatFace state={task.state} />;
}

function AvalonChatTaskLine(
  props: Here & {
    readonly task: AvalonChatTaskRef;
    readonly names: Pick<AvalonWorkNames, "zone" | "readerZone">;
    readonly now: Date;
  },
) {
  const { task } = props;
  const gt = useGT();
  const messages = useMessages();
  const view = avalonTaskPinView(task, props.names, props.now, messages);
  const words = avalonTaskPinWords(view, messages);
  const { state, due, steps, holder, next } = words;
  return (
    <div
      role="region"
      aria-label={gt`The task this chat is about`}
      className="flex min-w-0 items-center gap-1 border-b border-border px-4 py-1.5"
    >
      <Link
        to={AVALON_ENGINE_PATH}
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
