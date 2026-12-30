import type { AvalonChatState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import type { AvalonSynced } from "@t3tools/client-runtime/avalon/avalonStreams";
import type { AvalonChatTaskRef } from "@t3tools/contracts/avalonChat";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;

const sameExcept = (
  a: object,
  b: object,
  skip: string,
  inner: (x: unknown, y: unknown) => boolean,
) => {
  const before = a as Record<string, unknown>;
  const after = b as Record<string, unknown>;
  const keys = Object.keys(before);
  return (
    keys.length === Object.keys(after).length &&
    keys.every((key) =>
      key === skip
        ? inner(before[key], after[key])
        : key === "timestamp" || Object.is(before[key], after[key]),
    )
  );
};

const sameButTask = (a: ChatResult, b: ChatResult) =>
  a === b ||
  (a !== null &&
    b !== null &&
    sameExcept(a, b, "value", (x, y) =>
      typeof x !== "object" || x === null || typeof y !== "object" || y === null
        ? Object.is(x, y)
        : sameExcept(x, y, "value", (v, w) =>
            sameExcept(v as object, w as object, "task", () => true),
          ),
    ));

const sameTask = (a: AvalonChatTaskRef | undefined, b: AvalonChatTaskRef | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.key === b.key &&
    a.title === b.title &&
    a.state === b.state &&
    a.stage === b.stage &&
    a.dueAt === b.dueAt &&
    a.dueAllDay === b.dueAllDay &&
    a.late === b.late &&
    a.closedAt === b.closedAt &&
    a.steps?.done === b.steps?.done &&
    a.steps?.total === b.steps?.total &&
    a.holderName === b.holderName &&
    a.nextStep === b.nextStep);

const taskOf = (result: ChatResult) =>
  result === null ? undefined : Option.getOrNull(AsyncResult.value(result))?.value.task;

/**
 * A chat's stream, blind to its task: a task chat's stream also carries the task, and a change to
 * it alone must not draw the chat's messages again. What it holds of the task may be stale. A
 * result's `timestamp` (when it was written) is not read by the chat.
 */
export const avalonChatWithoutTask = Atom.family((source: Atom.Atom<ChatResult>) =>
  Atom.make((get) => get(source)).pipe(Atom.withEquality(sameButTask)),
);

/** The task a chat's stream carries, current; only the pin and the header's mark read it. */
export const avalonChatTaskOf = Atom.family((source: Atom.Atom<ChatResult>) =>
  Atom.make((get) => taskOf(get(source))).pipe(Atom.withEquality(sameTask)),
);

/** Whether the stream's task was dropped; null before it says. It changes the composer only. */
export const avalonChatTaskDropped = Atom.family((source: Atom.Atom<ChatResult>) =>
  Atom.make((get): boolean | null => {
    const task = taskOf(get(source));
    return task === undefined ? null : task.state === "dropped";
  }),
);
