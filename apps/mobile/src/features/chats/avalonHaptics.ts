import * as Haptics from "expo-haptics";

function runBestEffort(trigger: () => Promise<void> | undefined): void {
  try {
    const result = trigger();
    if (result !== undefined && typeof result.catch === "function") {
      void result.catch(() => undefined);
    }
  } catch {
    // Best effort: simulators, unsupported hardware, or partial mocks lack native haptics.
  }
}

/** Semantic tactile feedback for discrete mobile Avalon actions, best-effort and fire-and-forget. */
export const avalonHaptics = {
  selection(): void {
    runBestEffort(() => Haptics.selectionAsync());
  },
  confirm(): void {
    runBestEffort(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
  },
  longPress(): void {
    runBestEffort(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
  },
  success(): void {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  },
  warning(): void {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
  },
  error(): void {
    runBestEffort(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
  },
} as const;
