import { useLocation, useMatches } from "@tanstack/react-router";

import type { ToastPosition } from "../components/ui/toast";

const CHAT_ROUTE = "/_chat/kin/$environmentId/$orgId/$chatId";

/**
 * Where toasts sit. Avalon Flow pages keep their title, toolbar and viewer controls at the top,
 * where the next click after a change lands, so their toasts go to the bottom. A chat keeps its
 * composer at the bottom, and coding views keep T3 Code's top right.
 */
export const kinToastPosition = (pathname: string, inChat: boolean): ToastPosition =>
  !inChat && (pathname === "/kin" || pathname.startsWith("/kin/")) ? "bottom-center" : "top-right";

export const useKinToastPosition = (): ToastPosition => {
  const inChat = useMatches({
    select: (matches) => matches.some((match) => match.routeId === CHAT_ROUTE),
  });
  return useLocation({ select: (location) => kinToastPosition(location.pathname, inChat) });
};
