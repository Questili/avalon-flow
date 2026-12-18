import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { kinLazy, KinLazy } from "./KinLazy";
import { kinListAt } from "./kinListSwitch";

const RecentThreadSwitcher = kinLazy(() =>
  import("../components/recentThreads/RecentThreadSwitcher").then((module) => ({
    default: module.RecentThreadSwitcher,
  })),
);

/**
 * T3's Ctrl+Tab thread switcher, loaded with the first coding screen and then kept. It reads the
 * thread list's module, so mounting it with the app pulls the whole list into the startup code.
 */
export function KinRecentThreadSwitcher() {
  const onCodingScreen = useLocation({
    select: (location) => kinListAt(location.pathname) !== "kin",
  });
  const [shown, setShown] = useState(onCodingScreen);
  if (onCodingScreen && !shown) setShown(true);
  if (!shown) return null;
  return (
    <KinLazy line fallback={null}>
      <RecentThreadSwitcher />
    </KinLazy>
  );
}
