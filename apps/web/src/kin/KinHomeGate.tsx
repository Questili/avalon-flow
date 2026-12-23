import { useAtomValue } from "@effect/atom-react";
import { deadlineAfter } from "@t3tools/client-runtime/clock";
import { Navigate, useLocation } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { useDeadlinePassed } from "../hooks/useDeadline";
import { kinCodingOpen, settledKinHostAtom } from "./kinListSwitch";
import { hasSavedKinHost } from "./useKinHost";

const HOST_ANSWER_MS = 5_000;

/**
 * `/` is Chats wherever a server runs Avalon Flow, after a sign-in as after a launch: T3's own
 * landing (its set-up page, then a new coding thread) waits until no server here says it does.
 * Someone working in coding threads in this tab stays with them.
 */
export function KinHomeGate(props: { readonly children: ReactNode }) {
  const opensHome = useLocation({ select: ({ pathname }) => pathname === "/" && !kinCodingOpen() });
  const [deadline] = useState(() => deadlineAfter(HOST_ANSWER_MS));
  const late = useDeadlinePassed(deadline);
  const host = useAtomValue(settledKinHostAtom);
  if (!opensHome) return props.children;
  if (host._tag === "host" || (host._tag === "searching" && hasSavedKinHost()))
    return <Navigate to="/kin" replace />;
  return host._tag === "searching" && !late ? null : props.children;
}
