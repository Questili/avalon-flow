import { connectionRoutes } from "@t3tools/client-runtime/connection";
import {
  avalonJoinFailureMessage,
  avalonJoinStanding,
  avalonSignInRefused,
  type AvalonJoinStanding,
  type AvalonJoinTarget,
} from "@t3tools/client-runtime/avalon/avalonJoin";
import { sendInvitesWith } from "@t3tools/client-runtime/avalon/avalonInviteOnboarding";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { fetch as expoFetch } from "expo/fetch";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { environmentCatalog } from "../../../connection/catalog";
import { connectPairingUrl } from "../../../connection/onboarding";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { readEnvironmentChatOnly, whenEnvironmentSessionKnown } from "./avalonChatOnly";
import { avalonClient } from "./avalonClient";

// Every phone join spends its link through joinAvalon below.
sendInvitesWith((url, options) => expoFetch(String(url), options));

/** The team just joined, until the person confirms the name it gave them there. */
export const avalonJoinedNameAtom = Atom.make<EnvironmentId | null>(null).pipe(Atom.keepAlive);

// A join that connected but whose session never answered still lands; the app corrects itself.
const SESSION_WAIT_MS = 8_000;

const connectionStateAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    AsyncResult.getOrElse(get(environmentCatalog.stateAtom(environmentId)), () => null),
  ),
);

/**
 * How a saved sign-in is doing, so a claim made from it is dropped once its host refuses it.
 * `asking` until the host has first answered or failed to.
 */
export const avalonSavedSignInAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): "asking" | "refused" | "kept" => {
    if (environmentId === null) return "kept";
    if (avalonSignInRefused(get(connectionStateAtom(environmentId)))) return "refused";
    const shown = get(environmentPresentations.presentationAtom(environmentId))?.connection.phase;
    return shown === "connecting" ? "asking" : "kept";
  }),
);

/** Where this phone already stands with the Avalon a link points at; read before the link is spent. */
export function readAvalonJoinStanding(target: AvalonJoinTarget): AvalonJoinStanding {
  const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const { entries } = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
  return avalonJoinStanding(
    target,
    [...entries].map(([environmentId, entry]) => ({
      environmentId,
      httpBaseUrls: connectionRoutes(entry).flatMap((route) => {
        const profile = Option.getOrNull(route.profile);
        return profile !== null && "httpBaseUrl" in profile ? [profile.httpBaseUrl] : [];
      }),
      chatOnly: readEnvironmentChatOnly(environmentId),
      connected: presentations.get(environmentId)?.connection.phase === "connected",
      refused: avalonSignInRefused(appAtomRegistry.get(connectionStateAtom(environmentId))),
    })),
  );
}

/** Spends the link for a teammate's session and waits until the app knows what that session is. */
export async function joinAvalon(
  target: AvalonJoinTarget,
): Promise<
  | { readonly ok: true; readonly environmentId: EnvironmentId }
  | { readonly ok: false; readonly problem: string }
> {
  const result = await runAtomCommand(
    appAtomRegistry,
    connectPairingUrl,
    { pairingUrl: target.link },
    { reportFailure: false },
  );
  if (!AsyncResult.isSuccess(result)) {
    return { ok: false, problem: avalonJoinFailureMessage(Cause.squash(result.cause)) };
  }
  await Promise.race([
    whenEnvironmentSessionKnown(result.value),
    new Promise((resolve) => {
      scheduleAvalonBounded({ delayMs: SESSION_WAIT_MS, maxRuns: 1 }, () => {
        resolve(undefined);
      });
    }),
  ]);
  // The same computer may have been this phone's as someone else a moment ago: ask who we are now.
  appAtomRegistry.refresh(avalonClient.orgs({ environmentId: result.value, input: {} }));
  appAtomRegistry.set(avalonJoinedNameAtom, result.value);
  return { ok: true, environmentId: result.value };
}
