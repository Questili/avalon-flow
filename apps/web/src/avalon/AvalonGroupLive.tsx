import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatPeers } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import {
  avalonSeenByNames,
  avalonSeenByText,
  avalonSeenByView,
  avalonTypingNextLapse,
  avalonTypingSender,
  avalonTypingText,
  avalonTypingView,
  type AvalonSeenByMember,
} from "@t3tools/client-runtime/avalon/avalonSeenBy";
import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { cn } from "../lib/utils";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";

type PeersAtom = Atom.Atom<AvalonChatPeers | null>;

/**
 * Who else is typing, one static line where the agents' working lines sit. It reads only the
 * chat's typing marks, so a mark coming or going redraws this line and nothing else, and it drops
 * a lapsed mark at that moment instead of ticking.
 */
export function AvalonTypingLine(props: {
  readonly peers: PeersAtom;
  readonly members: ReadonlyArray<AvalonSeenByMember>;
  readonly viewerMemberId: string | null;
}) {
  const m = useMessages();
  const typing = useAtomValue(props.peers)?.typing;
  // The time this line was last drawn for: when the marks changed, or when one lapsed.
  const [clock, setClock] = useState(() => ({ typing, now: avalonNowMs() }));
  if (clock.typing !== typing) setClock({ typing, now: avalonNowMs() });
  const lapse = avalonTypingNextLapse(typing, clock.now);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a mark lapses with no event from the host; one timer per lapse, never a repeating clock
  useEffect(() => {
    if (lapse === null) return;
    return scheduleAvalonBounded({ delayMs: lapse + 1, maxRuns: 1 }, () =>
      setClock({ typing, now: avalonNowMs() }),
    );
  }, [lapse, typing]);
  const text = avalonTypingText(
    avalonTypingView({
      typing,
      members: props.members,
      now: clock.now,
      viewerMemberId: props.viewerMemberId,
    }),
    m,
  );
  if (text === "") return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className="mx-auto flex h-7 w-full max-w-4xl items-center truncate px-5 text-muted-foreground text-xs"
    >
      {text}
    </p>
  );
}

/**
 * "Seen by" under the viewer's own latest message: one or two names, else a count, with every
 * name a hover or tap away. Reads only the chat's read marks, so a batch redraws this line alone.
 */
export function AvalonSeenByLine(props: {
  readonly peers: PeersAtom;
  readonly seq: number;
  readonly members: ReadonlyArray<AvalonSeenByMember>;
  readonly viewerMemberId: string | null;
}) {
  const m = useMessages();
  const seen = useAtomValue(props.peers)?.seen;
  const names = avalonSeenByNames({
    seq: props.seq,
    seen,
    members: props.members,
    viewerMemberId: props.viewerMemberId,
  });
  const view = avalonSeenByView(names);
  const text = avalonSeenByText(view, m);
  if (text === "") return null;
  const line = "px-1 text-xs text-muted-foreground";
  // One or two names say it all; a count keeps the names a hover or tap away.
  if (view.kind !== "count") return <p className={line}>{text}</p>;
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={150}
        render={
          <button
            type="button"
            className={cn(
              line,
              "rounded-md outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
            )}
          />
        }
      >
        {text}
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" padding="compact" touchBackdrop>
        <p className="max-h-60 max-w-72 overflow-y-auto text-sm">{names.join(", ")}</p>
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Tells the others in a chat that this person is typing, at most every few seconds, and that they
 * stopped on send, on leaving the box, or when the box empties. Nothing goes while offline.
 */
export function useAvalonTypingSender(input: {
  readonly environmentId: EnvironmentId;
  readonly chatId: AvalonChatId;
  /** Someone else could see it: another person in the chat, and the host reachable. */
  readonly enabled: boolean;
}) {
  const { environmentId, chatId, enabled } = input;
  const allowed = useAtomValue(avalonClient.chatTyping.permissionAtom(environmentId));
  const [sender] = useState(() =>
    avalonTypingSender(
      (typing) =>
        void runAvalonCommand(appAtomRegistry, avalonClient.chatTyping, {
          environmentId,
          input: { chatId, typing },
        }),
      avalonNowMs,
    ),
  );
  const on = enabled && allowed;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the chat or going offline must clear this person's mark on the others' screens
  useEffect(() => {
    if (!on) sender.stopped();
    return () => sender.stopped();
  }, [on, sender]);
  return {
    typed: (text: string) => {
      if (on) sender.typed(text.trim().length > 0);
    },
    stopped: () => sender.stopped(),
  };
}
