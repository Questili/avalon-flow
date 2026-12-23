import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useMessages } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { msUntilRelativeTimeChange, relativeTime } from "../../../lib/time";

/** A row's time as T3's RelativeTime words it ("5m"), shown and spoken; one timer per row. */
export function useKinRowTime(sentAt: string | null): string | null {
  const messages = useMessages();
  const subscribe = (onChange: () => void) => {
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const delayMs = sentAt === null ? null : msUntilRelativeTimeChange(sentAt);
      if (delayMs === null) return;
      cancel = scheduleKinBounded({ delayMs, maxRuns: 1 }, () => {
        onChange();
        schedule();
      });
    };
    schedule();
    return () => cancel?.();
  };
  const read = () => (sentAt === null ? null : relativeTime(sentAt, Date.now(), messages));
  return useSyncExternalStore(subscribe, read, read);
}
