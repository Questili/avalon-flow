import {
  AVALON_RAIL_MIN_ITEMS,
  avalonRailItems,
} from "@t3tools/client-runtime/avalon/avalonChatRail";
import type { AvalonChatRow } from "@t3tools/client-runtime/avalon/avalonChatScreen";
import type { LegendListRef } from "@legendapp/list/react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState, type ComponentRef, type RefObject } from "react";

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
import { observeResize } from "../lib/observeResize";

// The chat's rows sit in a centred column this wide (`max-w-4xl`); the rail lives in the gutter.
const COLUMN = 896;

/**
 * T3's message rail on an Avalon chat: a mark per message of the reader's, with its reply on hover.
 * It shows from `AVALON_RAIL_MIN_ITEMS` marks and only where the pane leaves a gutter to point at:
 * a narrow pane has no rail rather than one no one can reach.
 */
export function useAvalonChatRail(
  environmentId: EnvironmentId,
  rows: ReadonlyArray<AvalonChatRow>,
  listRef: RefObject<LegendListRef | null>,
  /** Lets go of the chat's end, so its pin to the newest message doesn't pull the jump back. */
  onNavigate: () => void,
) {
  const items = avalonRailItems(rows);
  const [strips] = useState(() => new Map<string, HTMLSpanElement>());
  const [gutter, setGutter] = useState(0);
  const [scrollNode, setScrollNode] = useState<HTMLElement | null>(null);
  // The rail holds its own place and end, so a scroll re-renders only the rail.
  const minimap = useRef<ComponentRef<typeof TimelineMinimap>>(null);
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
    minimap.current?.setCurrentIndex(next);
    minimap.current?.setAtEnd(
      viewport !== undefined &&
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 1,
    );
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
    setScrollNode(listRef.current?.getScrollableNode() ?? null);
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

  const shown = items.length >= AVALON_RAIL_MIN_ITEMS && gutter >= 1;
  // The measuring layer stays so a pane that widens brings the rail back.
  const rail = (
    // The rail's hit area sizes itself to this layer.
    <div ref={measure} className="pointer-events-none absolute inset-0 @container-size">
      {!shown || scrollNode === null ? null : (
        <TimelineMinimap
          // A rail that just came back reads its place again.
          ref={(handle) => {
            minimap.current = handle;
            if (handle) onScroll();
          }}
          environmentId={environmentId}
          scrollNode={scrollNode}
          items={items}
          hasPersistentGutter={resolveTimelineMinimapHasPersistentGutter(gutter)}
          hitStrip={resolveTimelineMinimapHitStrip(gutter)}
          stripMap={strips}
          onMarksRegroup={onScroll}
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
