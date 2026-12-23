import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { avalonListAt } from "./avalonListSwitch";

const RecentThreadSwitcher = avalonLazy(() =>
  import("../components/recentThreads/RecentThreadSwitcher").then((module) => ({
    default: module.RecentThreadSwitcher,
  })),
);

/**
 * T3's Ctrl+Tab thread switcher, loaded with the first coding screen and then kept. It reads the
 * thread list's module, so mounting it with the app pulls the whole list into the startup code.
 */
export function AvalonRecentThreadSwitcher() {
  const onCodingScreen = useLocation({
    select: (location) => avalonListAt(location.pathname) !== "avalon",
  });
  const [shown, setShown] = useState(onCodingScreen);
  if (onCodingScreen && !shown) setShown(true);
  if (!shown) return null;
  return (
    <AvalonLazy line fallback={null}>
      <RecentThreadSwitcher />
    </AvalonLazy>
  );
}
