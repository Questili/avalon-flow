import {
  formatCompactRelativeTime,
  msUntilRelativeTimeChange,
} from "@t3tools/client-runtime/relative-time";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useMessages } from "gt-react-native";
import { useSyncExternalStore } from "react";

/** A row's time as T3's RelativeTime words it ("5m"), shown and spoken; one timer per row. */
export function useAvalonRowTime(sentAt: string | null): string | null {
  const messages = useMessages();
  const subscribe = (onChange: () => void) => {
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const delayMs = sentAt === null ? null : msUntilRelativeTimeChange(sentAt);
      if (delayMs === null) return;
      cancel = scheduleAvalonBounded({ delayMs, maxRuns: 1 }, () => {
        onChange();
        schedule();
      });
    };
    schedule();
    return () => cancel?.();
  };
  const read = () => (sentAt === null ? null : formatCompactRelativeTime(sentAt, messages));
  return useSyncExternalStore(subscribe, read, read);
}
