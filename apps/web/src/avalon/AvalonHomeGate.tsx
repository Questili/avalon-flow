import { useAtomValue } from "@effect/atom-react";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { Navigate, useLocation } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { useDeadlinePassed } from "../hooks/useDeadline";
import { AvalonOpening } from "./AvalonOpening";
import { avalonCodingOpen, settledAvalonHostAtom } from "./avalonListSwitch";
import { hasSavedAvalonHost } from "./useAvalonHost";

const HOST_ANSWER_MS = 5_000;

/**
 * `/` is Chats wherever a server runs Avalon Flow, after a sign-in as after a launch: T3's own
 * landing (its set-up page, then a new coding thread) waits until no server here says it does.
 * Someone working in coding threads in this tab stays with them.
 */
export function AvalonHomeGate(props: { readonly children: ReactNode }) {
  const opensHome = useLocation({
    select: ({ pathname }) => pathname === "/" && !avalonCodingOpen(),
  });
  const [deadline] = useState(() => deadlineAfter(HOST_ANSWER_MS));
  const late = useDeadlinePassed(deadline);
  const host = useAtomValue(settledAvalonHostAtom);
  if (!opensHome) return props.children;
  if (host._tag === "host" || (host._tag === "searching" && hasSavedAvalonHost()))
    return <Navigate to="/avalon" replace />;
  return host._tag === "searching" && !late ? <AvalonOpening /> : props.children;
}
