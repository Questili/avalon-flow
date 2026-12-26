// oxlint-disable effecttsgo/global-date -- A chat's day cut, read in React render outside an Effect runtime.
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonChatId,
  AvalonChatMember,
  AvalonWaitingItem,
} from "@t3tools/contracts";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Exit from "effect/Exit";
import { useEffect, useRef, useState } from "react";

import {
  AVALON_CHAT_COPY,
  avalonActivePaging,
  avalonMarkReadRearms,
  avalonNextNewLineHold,
  avalonOwnReadSeq,
  avalonSeqToMarkRead,
  initialAvalonPaging,
  type AvalonFeedViewer,
  type AvalonNewLineHold,
  type AvalonPaging,
} from "../avalonChatFeed.ts";
import {
  AVALON_LAND_MARK_MS,
  avalonChatFeedFollow,
  avalonChatFeedRows,
  avalonFeedOpening,
  avalonRecentCut,
  type AvalonRecentCut,
} from "../avalonChatScreen.ts";
import {
  avalonFollowsEnd,
  initialAvalonFeedFollow,
  resolveAvalonFeedFollow,
  type AvalonFeedFollowEvent,
} from "../avalonFeedFollow.ts";
import { applyAvalonChatHistory, type AvalonChatState } from "../avalonInboxModel.ts";
import { avalonLatestReadableSeq } from "../avalonLive.ts";
import type { AvalonOutbox } from "../avalonOutbox.ts";
import { avalonViewerMemberId } from "../avalonReactions.ts";
import type { AvalonSynced } from "../avalonStreams.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** The start of the reader's day at `nowMs`, for day dividers and the first view's cut. */
function avalonDayStart(nowMs: number): Date {
  const day = new Date(nowMs);
  day.setHours(0, 0, 0, 0);
  return day;
}

export interface AvalonChatFeedStateInput {
  readonly environmentId: EnvironmentId;
  readonly chatId: AvalonChatId;
  readonly chat: AvalonSynced<AvalonChatState>;
  readonly connected: boolean;
  readonly viewer: AvalonFeedViewer;
  readonly members: ReadonlyArray<AvalonChatMember>;
  /** Undefined until the chat is read: its cards show their neutral form meanwhile. */
  readonly direct: boolean | undefined;
  readonly landOn: string | null;
  readonly ownsLead: boolean;
  readonly agentName: string | null;
  readonly retired: boolean;
  readonly readOnly: boolean;
  readonly waiting: ReadonlyArray<AvalonWaitingItem> | null;
  /** The inbox's unread for this chat (`avalonUnreadToMark`); null until read. */
  readonly unread: number | null;
  /** Marks read up to a seq; null until the chat is ready. */
  readonly markRead: ((seq: number) => Promise<boolean>) | null;
  /** Another view covers the chat (web's main view); nothing under it is read. */
  readonly covered: boolean;
  /** The page or app is in front. */
  readonly visible: boolean;
  /** Optional live check before firing or chaining a mark-read (e.g. `document.visibilityState === "visible"`). */
  readonly canMarkRead?: () => boolean;
  /** A minute clock. */
  readonly nowMs: number;
  readonly formatTime: (iso: string) => string;
}

/**
 * A chat feed's state apart from its list: paging, folds, the "New" line, where it follows, what
 * it marks read, and the outbox entries the stream now carries. The app owns its list ref and
 * scrolling; it reports scroll events through `transition`.
 */
export function makeAvalonChatFeedStateHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  outbox: Pick<AvalonOutbox, "chatAtom" | "forgetEchoed" | "settleUnseen">,
) {
  const { avalonClient } = app;

  function useAvalonChatFeedState(input: AvalonChatFeedStateInput) {
    const live = input.chat.value;
    const [heldPaging, setPaging] = useState<AvalonPaging>(initialAvalonPaging);
    // Opens on today's and yesterday's messages; "Load earlier activity" shows the rest held.
    const [allHeld, setAllHeld] = useState(false);
    const [follow, setFollow] = useState(() =>
      initialAvalonFeedFollow(avalonLatestReadableSeq(live.messages, live.presence)),
    );
    const lastRequest = useRef(0);
    const paging = avalonActivePaging(heldPaging, live);
    const entries = useAtomValue(outbox.chatAtom(input.environmentId, input.chatId));
    const dayStart = avalonDayStart(input.nowMs);
    const viewerMemberId = avalonViewerMemberId(input.members, input.viewer.personId);

    const [heldLine, setHeldLine] = useState<AvalonNewLineHold | null>(null);
    const [arrived, setArrived] = useState<string | null>(null);
    const [wasCovered, setWasCovered] = useState(input.covered);
    if (input.covered !== wasCovered) {
      setWasCovered(input.covered);
      // Back from what covered it, what came meanwhile is new, as on opening the chat.
      const latest = avalonLatestReadableSeq(live.messages, live.presence);
      if (!input.covered && heldLine !== null && latest > heldLine.upTo) {
        setHeldLine(null);
        if (arrived === "new-line") setArrived(null);
      }
    }
    const newLine = avalonNextNewLineHold(
      heldLine,
      input.chatId,
      avalonOwnReadSeq(live, viewerMemberId),
      heldLine?.upTo ?? avalonLatestReadableSeq(live.messages, live.presence),
    );
    if (newLine !== heldLine) setHeldLine(newLine);
    const [heldCut, setHeldCut] = useState<AvalonRecentCut | null>(null);
    const recentCut = avalonRecentCut(heldCut, dayStart, live.messages);
    if (recentCut !== heldCut) setHeldCut(recentCut);

    const feed = avalonChatFeedRows({
      chatId: input.chatId,
      live,
      earlier: paging.earlier,
      exhausted: paging.exhausted,
      outbox: entries,
      viewer: input.viewer,
      dayStart,
      direct: input.direct === true,
      formatTime: input.formatTime,
      landOn: input.landOn,
      caughtUp: input.chat.live,
      ownsLead: input.ownsLead,
      agentName: input.agentName,
      retired: input.retired,
      readOnly: input.readOnly,
      newLine,
      waiting: input.waiting,
      recentSince: allHeld ? null : (recentCut?.since ?? null),
      recentUpTo: recentCut?.upTo ?? null,
    });
    const { followsEnd, unseen } = avalonChatFeedFollow(
      feed.visibleMessages,
      follow,
      input.viewer.personId,
    );

    const echoedKey = feed.echoed.join("\n");
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees outbox entries once the stream carries their message
    useEffect(() => {
      if (echoedKey !== "") outbox.forgetEchoed(new Set(echoedKey.split("\n")));
    }, [echoedKey]);
    const hasWaitingRefusal = entries.some(
      (entry) => entry.state === "waiting" && entry.refusal !== undefined,
    );
    const streamedMessages = feed.streamed.messages;
    const { environmentId, chatId } = input;
    const caughtUp = input.chat.live;
    const savedAt = input.chat.savedAt;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles a refused send once a later live stream read doesn't carry it
    useEffect(() => {
      if (!caughtUp || !hasWaitingRefusal || savedAt === null) return;
      const readAt = new Date(savedAt);
      if (Number.isNaN(readAt.getTime())) return;
      const ids = new Set<string>();
      for (const message of streamedMessages)
        if (message.clientMessageId != null) ids.add(message.clientMessageId);
      void outbox.settleUnseen(environmentId, chatId, ids, readAt);
    }, [environmentId, chatId, caughtUp, savedAt, hasWaitingRefusal, streamedMessages]);

    // Read by scroll listeners in the same frame as the person's input, before React renders.
    const followRef = useRef(follow);
    const transition = (event: AvalonFeedFollowEvent) => {
      const next = resolveAvalonFeedFollow(followRef.current, event);
      if (next === followRef.current) return;
      followRef.current = next;
      setFollow(next);
    };

    const { earlierPage, latestSeq } = feed;
    const loading = paging.request !== null;
    const canLoadEarlier = input.connected && earlierPage !== null;
    const loadEarlier = () => {
      if (!canLoadEarlier || earlierPage === null || loading) return;
      const request = ++lastRequest.current;
      const seeking = input.landOn !== null && arrived !== input.landOn;
      // Starts from the paging that fits the stream, so pages dropped by a reset stay dropped.
      setPaging({
        ...paging,
        anchorSeq: paging.anchorSeq ?? live.messages[0]?.seq ?? null,
        request,
        error: null,
      });
      transition({ type: "page-start" });
      void avalonClient.readHistoryPage(input.environmentId, earlierPage).then((exit) => {
        if (lastRequest.current !== request) return;
        const added = Exit.isSuccess(exit) && exit.value.messages.length > 0;
        setPaging((current) =>
          Exit.isSuccess(exit)
            ? {
                ...current,
                earlier: applyAvalonChatHistory(current.earlier, exit.value),
                exhausted: !exit.value.hasMore,
                request: null,
              }
            : { ...current, request: null, error: AVALON_CHAT_COPY.earlierFailed },
        );
        transition({
          type: "page-settled",
          // A failed seek leaves the list sitting at the top where Retry is shown, not at the end.
          added: added || (seeking && Exit.isFailure(exit)),
        });
      });
    };
    const showHeld = () => {
      transition({ type: "page-start" });
      setAllHeld(true);
      transition({ type: "page-settled", added: true });
    };

    const pageFailed = paging.error !== null;
    const [wasLandPending, setWasLandPending] = useState(feed.landPending);
    const [seekToEnd, setSeekToEnd] = useState(false);
    if (feed.landPending !== wasLandPending) {
      setWasLandPending(feed.landPending);
      if (feed.landPending) {
        if (seekToEnd) setSeekToEnd(false);
      } else if (
        wasLandPending &&
        feed.openRow === null &&
        !pageFailed &&
        input.landOn !== null &&
        arrived !== input.landOn
      ) {
        setSeekToEnd(true);
      }
    }
    const finishSeekToEnd = () => {
      setSeekToEnd(false);
      if (input.landOn !== null) setArrived(input.landOn);
    };
    const opening =
      seekToEnd || avalonFeedOpening(feed, { landOn: input.landOn, landed: arrived, pageFailed });

    // Marks read what the reader has seen, one call in flight at a time.
    const markedSeq = useRef(0);
    const attemptedSeq = useRef(0);
    const marking = useRef(false);
    const mounted = useRef(true);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops an in-flight markRead from chaining another call after unmount
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
      };
    }, []);
    const { connected, unread, markRead, canMarkRead } = input;
    const focused = input.visible && !input.covered;
    const seesEnd = followsEnd && !opening && focused && connected && caughtUp;
    const reading = useRef({
      markRead,
      seesEnd,
      latestSeq,
      unread,
      connected,
      focused,
      opening,
      canMarkRead,
    });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what the reader has seen, one call in flight at a time
    useEffect(() => {
      const next = {
        markRead,
        seesEnd,
        latestSeq,
        unread,
        connected,
        focused,
        opening,
        canMarkRead,
      };
      if (avalonMarkReadRearms(reading.current, next)) attemptedSeq.current = markedSeq.current;
      reading.current = next;
      const send = () => {
        const current = reading.current;
        if (!mounted.current || marking.current || current.markRead === null) return;
        if (
          !avalonFollowsEnd(followRef.current) ||
          current.opening ||
          (current.canMarkRead !== undefined && !current.canMarkRead())
        ) {
          return;
        }
        const seq = avalonSeqToMarkRead({
          ...current,
          markedSeq: markedSeq.current,
          attemptedSeq: attemptedSeq.current,
        });
        if (seq === null) return;
        marking.current = true;
        attemptedSeq.current = seq;
        void current.markRead(seq).then((marked) => {
          marking.current = false;
          if (marked) markedSeq.current = Math.max(markedSeq.current, seq);
          send();
        });
      };
      send();
    }, [markRead, seesEnd, latestSeq, unread, connected, focused, opening, canMarkRead]);

    const seekBefore = feed.landPage?.beforeSeq ?? null;
    const { landOn } = input;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads back, a page at a time, to the message the chat was opened on; stops at the chat's start or a failed page
    useEffect(() => {
      if (seekBefore === null || pageFailed || loading || !canLoadEarlier) return;
      if (arrived === landOn) return;
      loadEarlier();
    }, [seekBefore, pageFailed, loading, canLoadEarlier, landOn, arrived]);

    // The message a row opened, tinted a moment once it has loaded so the eye lands on it.
    const [markDone, setMarkDone] = useState<string | null>(null);
    const marked = landOn !== null && feed.landIndex >= 0 && markDone !== landOn;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the mark on the message a row opened lasts a moment, then goes
    useEffect(() => {
      if (!marked || landOn === null) return;
      return scheduleAvalonBounded({ delayMs: AVALON_LAND_MARK_MS, maxRuns: 1 }, () =>
        setMarkDone(landOn),
      );
    }, [marked, landOn]);

    return {
      feed,
      outbox: entries,
      paging,
      loading,
      canLoadEarlier,
      loadEarlier,
      showHeld,
      follow,
      followRef,
      transition,
      followsEnd,
      unseen,
      newLine,
      viewerMemberId,
      dayStart,
      /** `latestSeq` as the scroll listeners read it, current in the same frame. */
      reading,
      /** Set once the list has landed on `landOn` (or the New line), by the app's scroll. */
      arrived,
      setArrived,
      opening,
      seekToEnd,
      finishSeekToEnd,
      seekBefore,
      /** The landed message is tinted until this matches `landOn`. */
      landMarked: marked,
      echoedKey,
    };
  }

  return { useAvalonChatFeedState };
}
