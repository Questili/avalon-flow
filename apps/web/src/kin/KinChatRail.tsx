import { KIN_RAIL_MIN_ITEMS, kinRailItems } from "@t3tools/client-runtime/kin/kinChatRail";
import type { KinChatRow } from "@t3tools/client-runtime/kin/kinChatScreen";
import type { LegendListRef } from "@legendapp/list/react";
import { useRef, useState, type RefObject } from "react";

import { useStableCallback } from "../hooks/useStableCallback";

import {
  isTimelineMinimapTurnVisible,
  resolveTimelineMinimapCurrentIndex,
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapHitStrip,
  resolveTimelineMinimapVisibleRange,
  TIMELINE_MINIMAP_TARGET_OFFSET,
} from "../components/chat/MessagesTimeline.logic";
import { TimelineMinimap } from "../components/chat/TimelineMinimap";
import { forwardWheelToTimeline } from "../components/chat/timelineMinimapWheel";
import { observeResize } from "../lib/observeResize";

// The chat's rows sit in a centred column this wide (`max-w-4xl`); the rail lives in the gutter.
const COLUMN = 896;

/**
 * T3's message rail on a Kin chat: a mark per message of the reader's, with its reply on hover.
 * It shows from `KIN_RAIL_MIN_ITEMS` marks and only where the pane leaves a gutter to point at:
 * a narrow pane has no rail rather than one no one can reach.
 */
export function useKinChatRail(
  rows: ReadonlyArray<KinChatRow>,
  listRef: RefObject<LegendListRef | null>,
  /** Lets go of the chat's end, so its pin to the newest message doesn't pull the jump back. */
  onNavigate: () => void,
) {
  const items = kinRailItems(rows);
  const [strips] = useState(() => new Map<string, HTMLSpanElement>());
  const [gutter, setGutter] = useState(0);
  const [current, setCurrent] = useState<number | null>(null);
  const [atEnd, setAtEnd] = useState(true);
  const frame = useRef<number | null>(null);

  // Always this render's rows: a frame scheduled before paging must not read old row indices.
  const refresh = useStableCallback(() => {
    const state = listRef.current?.getState?.();
    if (state === undefined || state.data !== rows || items.length === 0) return;
    const viewport = listRef.current?.getScrollableNode() ?? undefined;
    // Cached row positions leave out pending scroll adjustments; read the first row's real top.
    const firstIndex = state.startBuffered;
    const firstRow: HTMLElement | undefined =
      firstIndex == null ? undefined : state.elementAtIndex(firstIndex);
    const firstTop = firstIndex == null ? undefined : state.positionAtIndex(firstIndex);
    const scroll =
      firstRow && viewport && firstTop !== undefined
        ? firstTop + viewport.getBoundingClientRect().top - firstRow.getBoundingClientRect().top
        : state.scroll;
    const visible = resolveTimelineMinimapVisibleRange({ ...state, scroll });
    const lit = new Map<HTMLSpanElement, boolean>();
    for (const [index, item] of items.entries()) {
      const strip = strips.get(item.id);
      if (strip === undefined) continue;
      const inView = isTimelineMinimapTurnVisible(
        item.rowIndex,
        items[index + 1]?.rowIndex,
        visible.start,
        visible.end,
      );
      lit.set(strip, inView || lit.get(strip) === true);
    }
    for (const [strip, inView] of lit) {
      const next = inView ? "true" : "false";
      if (strip.dataset.inView !== next) strip.dataset.inView = next;
    }
    const inset = TIMELINE_MINIMAP_TARGET_OFFSET + 1;
    const range = resolveTimelineMinimapVisibleRange({
      ...state,
      scroll: scroll + inset,
      scrollLength: state.scrollLength - inset,
    });
    const next = resolveTimelineMinimapCurrentIndex({
      visibleStart: range.start,
      visibleEnd: range.end,
      rowIndices: items.map((item) => item.rowIndex),
    });
    setCurrent((was) => (was === next ? was : next));
    const end =
      viewport !== undefined &&
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1;
    setAtEnd((was) => (was === end ? was : end));
  });
  const onScroll = useStableCallback(() => {
    if (frame.current !== null) return;
    // LegendList recycles row containers before React commits their positions.
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      refresh();
    });
  });

  const measure = (node: HTMLDivElement | null) => {
    if (!node) return;
    const set = (width: number) => setGutter(Math.max(0, (width - COLUMN) / 2));
    set(node.getBoundingClientRect().width);
    // Rows laid out (a new message, Load earlier) move the marks in view as a scroll does.
    const stopSize = listRef.current?.getState?.().listen("totalSize", onScroll);
    onScroll();
    const stopResize = observeResize(node, ([entry]) => {
      if (entry) set(entry.contentRect.width);
    });
    return () => {
      stopSize?.();
      stopResize();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  };

  const hitStrip = resolveTimelineMinimapHitStrip(gutter);
  const shown = items.length >= KIN_RAIL_MIN_ITEMS && hitStrip.width > 0;
  // The measuring layer stays so a pane that widens brings the rail back.
  const rail = (
    <div ref={measure} className="pointer-events-none absolute inset-0">
      {!shown ? null : (
        <TimelineMinimap
          items={items}
          hasPersistentGutter={resolveTimelineMinimapHasPersistentGutter(gutter)}
          hitStrip={hitStrip}
          currentIndex={current}
          atEnd={atEnd}
          stripMap={strips}
          onWheel={(event) => {
            const node = listRef.current?.getScrollableNode();
            if (node) forwardWheelToTimeline(event, node);
          }}
          onSelect={(item) => {
            onNavigate();
            void listRef.current?.scrollToIndex({
              index: item.rowIndex,
              animated: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
              viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
            });
          }}
        />
      )}
    </div>
  );
  return { rail, onScroll };
}
