import { useAtomValue } from "@effect/atom-react";
import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type * as Atom from "effect/reactivity/Atom";
import type { M } from "gt-i18n";
import { useEffect, useState } from "react";

import type { AvalonChatPeers } from "../avalonChatQuiet.ts";
import { avalonNowMs } from "../avalonNow.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import {
  avalonSeenByNames,
  avalonSeenByText,
  avalonSeenByView,
  avalonTypingNextLapse,
  avalonTypingSender,
  avalonTypingText,
  avalonTypingView,
  type AvalonSeenByMember,
} from "../avalonSeenBy.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** One chat's typing and read marks, and who they can belong to. */
export interface AvalonGroupLive {
  readonly peers: Atom.Atom<AvalonChatPeers | null>;
  readonly members: ReadonlyArray<AvalonSeenByMember>;
  readonly viewerMemberId: string | null;
}

/**
 * Who else is typing, in words; empty for nobody. It reads only the chat's typing marks, so a mark
 * coming or going redraws its line alone, and a lapsed mark goes at that moment, without ticking.
 */
export function useAvalonTypingText(live: AvalonGroupLive, resolve: M) {
  const typing = useAtomValue(live.peers)?.typing;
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
  const { members, viewerMemberId } = live;
  return avalonTypingText(
    avalonTypingView({ typing, members, now: clock.now, viewerMemberId }),
    resolve,
  );
}

/** "Seen by" for the message at `seq`: its words, and every name when the words only count them. */
export function useAvalonSeenBy(live: AvalonGroupLive, seq: number, resolve: M) {
  const seen = useAtomValue(live.peers)?.seen;
  const { members, viewerMemberId } = live;
  const names = avalonSeenByNames({ seq, seen, members, viewerMemberId });
  const view = avalonSeenByView(names);
  return {
    text: avalonSeenByText(view, resolve),
    names: view.kind === "count" ? names.join(", ") : null,
  };
}

export function makeAvalonTypingSenderHook<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient, registry } = app;
  /**
   * Tells the others in a chat that this person is typing, at most every few seconds, and that they
   * stopped on send, on leaving the box, or when the box empties. Nothing goes while offline.
   */
  function useAvalonTypingSender(input: {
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
          void runAvalonCommand(registry, avalonClient.chatTyping, {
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
  return { useAvalonTypingSender };
}
