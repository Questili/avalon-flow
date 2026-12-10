import { useLocation } from "@tanstack/react-router";

import type { ToastPosition } from "../components/ui/toast";

/**
 * Where toasts sit. Every Avalon Flow page keeps its title, toolbar and viewer controls at the
 * top, where the next click after a change lands, so its toasts go to the bottom; coding views keep
 * T3 Code's top right.
 */
export const kinToastPosition = (pathname: string): ToastPosition =>
  pathname === "/kin" || pathname.startsWith("/kin/") ? "bottom-center" : "top-right";

export const useKinToastPosition = () =>
  kinToastPosition(useLocation({ select: (location) => location.pathname }));
