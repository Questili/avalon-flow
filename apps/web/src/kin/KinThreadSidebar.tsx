import { useState } from "react";

import type { SidebarRouteReveal } from "../components/sidebar/routeReveal";
import { kinLazy, KinLazy } from "./KinLazy";

const ThreadSidebar = kinLazy(() => import("../components/Sidebar"));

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
    <div className={props.hidden ? "hidden" : "contents"}>
      <KinLazy fallback={null}>
        <ThreadSidebar routeReveal={props.routeReveal} />
      </KinLazy>
    </div>
  );
}
