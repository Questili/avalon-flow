import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import type { NotificationResponse } from "expo-notifications";

import type { AvalonAnswer } from "./avalonAnswerDelivery";
import { avalonNotificationRoute } from "./avalonPushPayload";

/** One consumer for the native response listener and the cold-start read. */
export function createAvalonNotificationResponses(options: {
  readonly post: (answer: AvalonAnswer) => Promise<void>;
  readonly whenReady: (open: () => void) => void;
  readonly settled: (notification: unknown) => Promise<boolean>;
  readonly navigate: (paths: readonly string[]) => void;
}) {
  const taps = new Map<string, "pending" | "opened" | "retry">();
  let latest = 0;
  let disposed = false;

  const handleResponse = (response: NotificationResponse) => {
    if (disposed) return;
    const route = avalonNotificationRoute(response);
    if (!route) return;
    const { environmentId, responseKey, act, chatId } = route;
    const { sessionId } = avalonSessionEnds.namespaceOf(environmentId);
    const key = JSON.stringify([sessionId, responseKey]);
    const previous = taps.get(key);
    if (previous && previous !== "retry") return;
    taps.set(key, "pending");
    const sequence = ++latest;

    // The host validates the revision. Neither UI readiness nor a slow read should delay
    // handing the answer to the durable queue, even if another tap takes over navigation.
    if (act && !previous)
      void options
        .post({ environmentId, chatId, input: act })
        .catch((cause: unknown) =>
          console.warn("Queuing an Avalon notification answer failed", cause),
        );

    const current = () =>
      !disposed &&
      sequence === latest &&
      avalonSessionEnds.namespaceOf(environmentId).sessionId === sessionId;
    const open = async () => {
      if (!current()) return;
      const fallback = avalonNotificationRoute(response, true)?.paths;
      const canFallBack = fallback && (route.paths.length !== 1 || route.paths[0] !== fallback[0]);
      const stale = canFallBack && (await options.settled(response.notification));
      if (!current()) return;
      try {
        options.navigate(stale ? fallback : route.paths);
      } catch (cause) {
        if (!canFallBack || stale) throw cause;
        options.navigate(fallback);
      }
      taps.set(key, "opened");
    };
    options.whenReady(() => {
      void open()
        .catch((cause: unknown) => console.warn("Opening an Avalon notification failed", cause))
        .finally(() => {
          if (taps.get(key) === "pending") taps.set(key, "retry");
        });
    });
  };
  return {
    handleResponse,
    dispose: () => {
      disposed = true;
    },
  };
}
