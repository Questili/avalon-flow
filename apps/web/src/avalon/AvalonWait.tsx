import type { ComponentProps } from "react";

import { cn } from "../lib/utils";

/** How long an answer may take before the page shows that it waits. */
const QUIET_MS = 200;
const FADE_MS = 150;
/** From a placeholder up to what holds it and its replacement, such as a page under its header. */
const UP_TO = 3;

/**
 * Holds what stands in for something still loading. It shows only when the answer is slow, and
 * then what comes in its place fades in once. The header and tabs over it are left as they are.
 */
export function AvalonWait({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      ref={waits}
      // Kept in step with QUIET_MS and FADE_MS.
      className={cn(
        "transition-opacity delay-200 duration-150 starting:opacity-0 motion-reduce:duration-0",
        className,
      )}
      {...props}
    />
  );
}

function waits(node: HTMLDivElement | null) {
  if (node === null) return;
  const since = performance.now();
  return () => {
    if (performance.now() - since < QUIET_MS) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const over: Array<readonly [Element, ReadonlySet<Element>]> = [];
    for (let at = node.parentElement; at !== null && over.length < UP_TO; at = at.parentElement)
      over.push([at, new Set(at.children)]);
    // Once React has made the change, and before it is painted.
    queueMicrotask(() => {
      const [held, had] = over.find(([one]) => one.isConnected) ?? [];
      for (const one of held?.children ?? [])
        if (had?.has(one) === false && !one.matches("header, nav"))
          one.animate([{ opacity: 0 }, {}], { duration: FADE_MS, easing: "ease-out" });
    });
  };
}
