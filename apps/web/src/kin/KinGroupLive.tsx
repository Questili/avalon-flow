import { useAtomValue } from "@effect/atom-react";
import type { KinChatPeers } from "@t3tools/client-runtime/kin/kinChatQuiet";
import {
  kinSeenByNames,
  kinSeenByText,
  kinSeenByView,
  kinTypingNextLapse,
  kinTypingSender,
  kinTypingText,
  kinTypingView,
  type KinSeenByMember,
} from "@t3tools/client-runtime/kin/kinSeenBy";
import type { EnvironmentId, KinChatId } from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import type { Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { cn } from "../lib/utils";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";

type PeersAtom = Atom.Atom<KinChatPeers | null>;

/**
 * Who else is typing, one static line where the agents' working lines sit. It reads only the
 * chat's typing marks, so a mark coming or going redraws this line and nothing else, and it drops
 * a lapsed mark at that moment instead of ticking.
 */
export function KinTypingLine(props: {
  readonly peers: PeersAtom;
  readonly members: ReadonlyArray<KinSeenByMember>;
  readonly viewerMemberId: string | null;
}) {
  const m = useMessages();
  const typing = useAtomValue(props.peers)?.typing;
  // The time this line was last drawn for: when the marks changed, or when one lapsed.
  const [clock, setClock] = useState(() => ({ typing, now: kinNowMs() }));
  if (clock.typing !== typing) setClock({ typing, now: kinNowMs() });
  const lapse = kinTypingNextLapse(typing, clock.now);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a mark lapses with no event from the host; one timer per lapse, never a repeating clock
  useEffect(() => {
    if (lapse === null) return;
    return scheduleKinBounded({ delayMs: lapse + 1, maxRuns: 1 }, () =>
      setClock({ typing, now: kinNowMs() }),
    );
  }, [lapse, typing]);
  const text = kinTypingText(
    kinTypingView({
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
export function KinSeenByLine(props: {
  readonly peers: PeersAtom;
  readonly seq: number;
  readonly members: ReadonlyArray<KinSeenByMember>;
  readonly viewerMemberId: string | null;
}) {
  const m = useMessages();
  const seen = useAtomValue(props.peers)?.seen;
  const names = kinSeenByNames({
    seq: props.seq,
    seen,
    members: props.members,
    viewerMemberId: props.viewerMemberId,
  });
  const view = kinSeenByView(names);
  const text = kinSeenByText(view, m);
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
export function useKinTypingSender(input: {
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  /** Someone else could see it: another person in the chat, and the host reachable. */
  readonly enabled: boolean;
}) {
  const { environmentId, chatId, enabled } = input;
  const allowed = useAtomValue(kinClient.chatTyping.permissionAtom(environmentId));
  const [sender] = useState(() =>
    kinTypingSender(
      (typing) =>
        void runKinCommand(appAtomRegistry, kinClient.chatTyping, {
          environmentId,
          input: { chatId, typing },
        }),
      kinNowMs,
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
