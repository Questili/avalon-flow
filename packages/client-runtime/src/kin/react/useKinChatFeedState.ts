// oxlint-disable effecttsgo/global-date -- A chat's day cut, read in React render outside an Effect runtime.
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinChatId, KinChatMember, KinWaitingItem } from "@t3tools/contracts";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import * as Exit from "effect/Exit";
import { useEffect, useRef, useState } from "react";

import {
  KIN_CHAT_COPY,
  kinActivePaging,
  kinMarkReadRearms,
  kinNextNewLineHold,
  kinOwnReadSeq,
  kinSeqToMarkRead,
  initialKinPaging,
  type KinFeedViewer,
  type KinNewLineHold,
  type KinPaging,
} from "../kinChatFeed.ts";
import {
  KIN_LAND_MARK_MS,
  kinChatFeedFollow,
  kinChatFeedRows,
  kinRecentCut,
  type KinRecentCut,
} from "../kinChatScreen.ts";
import {
  initialKinFeedFollow,
  resolveKinFeedFollow,
  type KinFeedFollowEvent,
} from "../kinFeedFollow.ts";
import { applyKinChatHistory, type KinChatState } from "../kinInboxModel.ts";
import { kinLatestReadableSeq } from "../kinLive.ts";
import type { KinOutbox } from "../kinOutbox.ts";
import { kinViewerMemberId } from "../kinReactions.ts";
import type { KinSynced } from "../kinStreams.ts";
import type { KinHookApp } from "./kinHookApp.ts";

/** The start of the reader's day at `nowMs`, for day dividers and the first view's cut. */
export function kinDayStart(nowMs: number): Date {
  const day = new Date(nowMs);
  day.setHours(0, 0, 0, 0);
  return day;
}

export interface KinChatFeedStateInput {
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  readonly chat: KinSynced<KinChatState>;
  readonly connected: boolean;
  readonly viewer: KinFeedViewer;
  readonly members: ReadonlyArray<KinChatMember>;
  readonly teamRoomId: KinChatId | null;
  /** Undefined until the chat is read: its cards show their neutral form meanwhile. */
  readonly direct: boolean | undefined;
  readonly landOn: string | null;
  readonly ownsLead: boolean;
  readonly agentName: string | null;
  readonly retired: boolean;
  readonly readOnly: boolean;
  readonly waiting: ReadonlyArray<KinWaitingItem> | null;
  /** The inbox's unread for this chat (`kinUnreadToMark`); null until read. */
  readonly unread: number | null;
  /** Marks read up to a seq; null until the chat is ready. */
  readonly markRead: ((seq: number) => Promise<boolean>) | null;
  /** Another view covers the chat (web's main view); nothing under it is read. */
  readonly covered: boolean;
  /** The page or app is in front. */
  readonly visible: boolean;
  /** A minute clock. */
  readonly nowMs: number;
  readonly formatTime: (iso: string) => string;
}

/**
 * A chat feed's state apart from its list: paging, folds, the "New" line, where it follows, what
 * it marks read, and the outbox entries the stream now carries. The app owns its list ref and
 * scrolling; it reports scroll events through `transition`.
 */
export function makeKinChatFeedStateHooks<R, ER>(
  app: KinHookApp<R, ER>,
  outbox: Pick<KinOutbox, "chatAtom" | "forgetEchoed" | "settleUnseen">,
) {
  const { kinClient } = app;

  function useKinChatFeedState(input: KinChatFeedStateInput) {
    const live = input.chat.value;
    const [heldPaging, setPaging] = useState<KinPaging>(initialKinPaging);
    const [expandedRuns, setExpandedRuns] = useState<ReadonlySet<string>>(new Set());
    // Opens on today's and yesterday's messages; "Load earlier activity" shows the rest held.
    const [allHeld, setAllHeld] = useState(false);
    const [follow, setFollow] = useState(() =>
      initialKinFeedFollow(kinLatestReadableSeq(live.messages, live.presence)),
    );
    const lastRequest = useRef(0);
    const paging = kinActivePaging(heldPaging, live);
    const entries = useAtomValue(outbox.chatAtom(input.environmentId, input.chatId));
    const dayStart = kinDayStart(input.nowMs);
    const viewerMemberId = kinViewerMemberId(input.members, input.viewer.personId);

    const [heldLine, setHeldLine] = useState<KinNewLineHold | null>(null);
    const [wasCovered, setWasCovered] = useState(input.covered);
    if (input.covered !== wasCovered) {
      setWasCovered(input.covered);
      // Back from what covered it, what came meanwhile is new, as on opening the chat.
      const latest = kinLatestReadableSeq(live.messages, live.presence);
      if (!input.covered && heldLine !== null && latest > heldLine.upTo) setHeldLine(null);
    }
    const newLine = kinNextNewLineHold(
      heldLine,
      input.chatId,
      kinOwnReadSeq(live, viewerMemberId),
      heldLine?.upTo ?? kinLatestReadableSeq(live.messages, live.presence),
    );
    if (newLine !== heldLine) setHeldLine(newLine);
    const [heldCut, setHeldCut] = useState<KinRecentCut | null>(null);
    const recentCut = kinRecentCut(heldCut, dayStart, live.messages);
    if (recentCut !== heldCut) setHeldCut(recentCut);

    const feed = kinChatFeedRows({
      chatId: input.chatId,
      live,
      earlier: paging.earlier,
      exhausted: paging.exhausted,
      outbox: entries,
      viewer: input.viewer,
      expandedRuns,
      dayStart,
      teamRoomId: input.teamRoomId,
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
    const { followsEnd, unseen } = kinChatFeedFollow(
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
    const transition = (event: KinFeedFollowEvent) => {
      const next = resolveKinFeedFollow(followRef.current, event);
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
      // Starts from the paging that fits the stream, so pages dropped by a reset stay dropped.
      setPaging({
        ...paging,
        anchorSeq: paging.anchorSeq ?? live.messages[0]?.seq ?? null,
        request,
        error: null,
      });
      transition({ type: "page-start" });
      void kinClient.readHistoryPage(input.environmentId, earlierPage).then((exit) => {
        if (lastRequest.current !== request) return;
        setPaging((current) =>
          Exit.isSuccess(exit)
            ? {
                ...current,
                earlier: applyKinChatHistory(current.earlier, exit.value),
                exhausted: !exit.value.hasMore,
                request: null,
              }
            : { ...current, request: null, error: KIN_CHAT_COPY.earlierFailed },
        );
        transition({
          type: "page-settled",
          added: Exit.isSuccess(exit) && exit.value.messages.length > 0,
        });
      });
    };
    const showHeld = () => {
      transition({ type: "page-start" });
      setAllHeld(true);
      transition({ type: "page-settled", added: true });
    };
    const toggleRun = (runId: string) =>
      setExpandedRuns((current) => {
        const next = new Set(current);
        if (!next.delete(runId)) next.add(runId);
        return next;
      });

    // Marks read what the reader has seen, one call in flight at a time.
    const markedSeq = useRef(0);
    const attemptedSeq = useRef(0);
    const marking = useRef(false);
    const { connected, unread, markRead } = input;
    const focused = input.visible && !input.covered;
    const seesEnd = followsEnd && focused && connected && caughtUp;
    const reading = useRef({ markRead, seesEnd, latestSeq, unread, connected, focused });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what the reader has seen, one call in flight at a time
    useEffect(() => {
      const next = { markRead, seesEnd, latestSeq, unread, connected, focused };
      if (kinMarkReadRearms(reading.current, next)) attemptedSeq.current = markedSeq.current;
      reading.current = next;
      const send = () => {
        const current = reading.current;
        if (marking.current || current.markRead === null) return;
        const seq = kinSeqToMarkRead({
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
    }, [seesEnd, latestSeq, unread, connected, focused]);

    // Reads back, a page at a time, to the message the chat was opened on.
    const landed = useRef<string | null>(null);
    const seekBefore = feed.landPage?.beforeSeq ?? null;
    const pageFailed = paging.error !== null;
    const { landOn } = input;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads back, a page at a time, to the message the chat was opened on; stops at the chat's start or a failed page
    useEffect(() => {
      if (seekBefore === null || pageFailed || loading || !canLoadEarlier) return;
      if (landed.current === landOn) return;
      loadEarlier();
    }, [seekBefore, pageFailed, loading, canLoadEarlier, landOn]);

    // The message a row opened, tinted a moment once it has loaded so the eye lands on it.
    const [markDone, setMarkDone] = useState<string | null>(null);
    const marked = landOn !== null && feed.landIndex >= 0 && markDone !== landOn;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the mark on the message a row opened lasts a moment, then goes
    useEffect(() => {
      if (!marked || landOn === null) return;
      return scheduleKinBounded({ delayMs: KIN_LAND_MARK_MS, maxRuns: 1 }, () =>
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
      expandedRuns,
      toggleRun,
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
      landed,
      seekBefore,
      /** The landed message is tinted until this matches `landOn`. */
      landMarked: marked,
      echoedKey,
    };
  }

  return { useKinChatFeedState };
}
