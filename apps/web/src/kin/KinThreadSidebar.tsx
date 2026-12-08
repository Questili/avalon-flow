import { useState } from "react";

import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { kinLazy, KinLazy } from "./KinLazy";
import { kinListAt } from "./kinListSwitch";
import { kinLoadOnIntent, useKinLoadAhead } from "./kinNextCode";

const ThreadSidebar = kinLazy(() => import("../components/Sidebar"));

// Opened on a coding screen, the list draws with the page, not a suspended frame later (its code
// is already on its way: `kinCodingStartup`).
if (kinListAt(window.location.pathname) !== "kin") void ThreadSidebar.load();

// A thread is what the list opens next (main loads its view with the app): ahead once the page's
// own files are in, or as soon as a pointer or focus reaches the list.
const loadThreadView = () => import("../components/ThreadRouteView");
function ThreadViewAhead() {
  useKinLoadAhead(true, loadThreadView, "quiet");
  return null;
}

/**
 * T3's thread list, loaded the first time it is shown and then kept mounted (hidden) under Avalon
 * Flow's list, so switching back keeps its scroll and search.
 */
export function KinThreadSidebar(props: {
  readonly hidden: boolean;
  readonly routeReveal: SidebarRouteReveal;
}) {
  const [shown, setShown] = useState(!props.hidden);
  if (!props.hidden && !shown) setShown(true);
  if (!shown) return null;
  return (
    <div
      className={props.hidden ? "hidden" : "contents"}
      onPointerOverCapture={() => kinLoadOnIntent(loadThreadView)}
      onFocusCapture={() => kinLoadOnIntent(loadThreadView)}
    >
      <KinLazy fallback={null}>
        <ThreadSidebar routeReveal={props.routeReveal} />
        <ThreadViewAhead />
      </KinLazy>
    </div>
  );
}
