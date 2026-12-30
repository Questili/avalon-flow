import { avalonDocCardView } from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_FACE_NOTICE_MS } from "@t3tools/client-runtime/avalon/avalonFaces";
import type { AvalonChatState } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import type { AvalonWidget, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD } from "@t3tools/contracts/avalonDocs";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { createContext, useEffect, useState, type ReactNode } from "react";
import {
  cancelAnimation,
  Easing,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

export const AvalonDocArrival = createContext<{
  readonly widgetId: AvalonWidgetId;
  readonly agentId: string;
  readonly unfold: SharedValue<number>;
} | null>(null);

/** The feed owns this beat, not a recycled card. Message and widget arrive separately. */
export function AvalonDocHandoff(props: {
  readonly chat: AvalonChatState;
  readonly widgets: ReadonlyMap<AvalonWidgetId, AvalonWidget>;
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const { chat } = props;
  const enabled = props.enabled && !chat.needsHistoryReload;
  const last = chat.messages.at(-1);
  const seq = Math.max(chat.contiguousSeq, last?.seq ?? 0);
  const [watch, setWatch] = useState({ seq, enabled });
  const [incoming, setIncoming] = useState<AvalonWidgetId | null>(null);
  if (seq > watch.seq || enabled !== watch.enabled) {
    setWatch({ seq: Math.max(seq, watch.seq), enabled });
    if (!enabled || !watch.enabled) setIncoming(null);
    else {
      // A reply can arrive in the same render as its card. Inspect only the new tail.
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        const message = chat.messages[i]!;
        if (message.seq <= watch.seq) break;
        // A backlog advances the change cursor through its messages. A live post is beyond it.
        if (
          message.widgetId !== null &&
          message.author._tag === "agent" &&
          message.status === "posted" &&
          !message.progress &&
          (message.changeSeq ?? message.seq) > chat.changeSeq
        ) {
          setIncoming(message.widgetId);
          break;
        }
      }
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire even if the card never arrives
  useEffect(() => {
    if (incoming === null) return;
    return scheduleAvalonBounded({ delayMs: AVALON_FACE_NOTICE_MS, maxRuns: 1 }, () =>
      setIncoming(null),
    );
  }, [incoming]);

  const widget = incoming === null ? undefined : props.widgets.get(incoming);
  const anchor =
    widget?.type === AVALON_DOC_CARD && avalonDocCardView(widget) !== null
      ? chat.messages.findLast((message) => message.messageId === widget.messageId)
      : undefined;
  const doc =
    anchor?.status === "posted" &&
    (anchor.changeSeq ?? anchor.seq) > chat.changeSeq &&
    anchor.author._tag === "agent" &&
    anchor.widgetId !== null &&
    anchor.widgetId === incoming
      ? { widgetId: anchor.widgetId, agentId: anchor.author.agentId }
      : null;
  const unfold = useSharedValue(1);
  const widgetId = doc?.widgetId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- share a single native animation across cell recycling
  useEffect(() => {
    if (widgetId === undefined) return;
    unfold.set(0);
    unfold.set(withTiming(1, { duration: 200, easing: Easing.bezier(0.25, 1, 0.5, 1) }));
    return () => cancelAnimation(unfold);
  }, [unfold, widgetId]);
  return (
    <AvalonDocArrival value={doc === null ? null : { ...doc, unfold }}>
      {props.children}
    </AvalonDocArrival>
  );
}
