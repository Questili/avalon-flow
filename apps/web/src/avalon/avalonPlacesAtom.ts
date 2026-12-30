import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonViewerOwnerLevel } from "@t3tools/client-runtime/avalon/avalonJoin";
import { sessionIsChatOnly, type SessionGrantInput } from "@t3tools/contracts/auth";
import { avalonOwnerLevel } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { isHostedStaticApp } from "../hostedPairing";
import { environmentSession } from "../state/session";
import { isChatOnlySession } from "./avalonChatOnlySession";

/** Whether this environment's session is a teammate's chat-only session (primary or hosted). */
export const isEnvironmentChatOnly = (session: SessionGrantInput | null): boolean =>
  isChatOnlySession() || (session !== null && session.authenticated && sessionIsChatOnly(session));

/**
 * Whether the viewer runs the company here: on a host-served primary session, an owner session
 * always does; on a chat-only session or hosted web, the environment's own session scopes and
 * host-reported person access decide.
 */
export const avalonOwnerLevelHereAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const session = get(environmentSession.sessionStateValueAtom(environmentId));
    const access = get(avalonAccessAtom(connectionAtomRuntime, environmentId));
    if (access !== null) return avalonOwnerLevel(access);
    if (isEnvironmentChatOnly(session)) return false;
    if (session !== null) return avalonViewerOwnerLevel(null, session);
    return !isHostedStaticApp();
  }),
);
