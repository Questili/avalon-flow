import { useState } from "react";

import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { avalonListAt } from "./avalonListSwitch";
import { avalonLoadOnIntent, useAvalonLoadAhead } from "./avalonNextCode";

const ThreadSidebar = avalonLazy(() => import("../components/Sidebar"));

// Opened on a coding screen, the list draws with the page, not a suspended frame later (its code
// is already on its way: `avalonCodingStartup`).
if (avalonListAt(window.location.pathname) !== "avalon") void ThreadSidebar.load();

// A thread is what the list opens next (main loads its view with the app): ahead once the page's
// own files are in, or as soon as a pointer or focus reaches the list.
const loadThreadView = () => import("../components/ThreadRouteView");
function ThreadViewAhead() {
  useAvalonLoadAhead(true, loadThreadView, "quiet");
  return null;
}

/**
 * T3's thread list, loaded the first time it is shown and then kept mounted (hidden) under Avalon
 * Flow's list, so switching back keeps its scroll and search.
 */
export function AvalonThreadSidebar(props: {
  readonly hidden: boolean;
  readonly routeReveal: SidebarRouteReveal;
}) {
  const [shown, setShown] = useState(!props.hidden);
  if (!props.hidden && !shown) setShown(true);
  if (!shown) return null;
  return (
    <div
      className={props.hidden ? "hidden" : "contents"}
      onPointerOverCapture={() => avalonLoadOnIntent(loadThreadView)}
      onFocusCapture={() => avalonLoadOnIntent(loadThreadView)}
    >
      <AvalonLazy fallback={null}>
        <ThreadSidebar routeReveal={props.routeReveal} />
        <ThreadViewAhead />
      </AvalonLazy>
    </div>
  );
}
