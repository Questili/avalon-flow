import { useAtomValue } from "@effect/atom-react";
import {
  installForPhoneHome,
  avalonPhoneHome,
} from "@t3tools/client-runtime/avalon/avalonListSwitch";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { AVALON_ONLY } from "../../../lib/avalonOnly";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonAppShellAtom } from "./avalonChatOnly";
import { avalonHomeScope, type AvalonHomeTabScope } from "./avalonHomeTab";
import { subscribeAvalonShellReset } from "./avalonShellReset";
import { avalonHostAtom, savedAvalonHostAtom } from "./useAvalonHost";

const avalonHomeAtom = Atom.make((get) => {
  const saved = get(savedAvalonHostAtom);
  return avalonPhoneHome({
    avalonOnly: AVALON_ONLY,
    shell: get(avalonAppShellAtom),
    host: get(avalonHostAtom)._tag,
    savedHost: saved._tag === "Initial" ? null : AsyncResult.getOrElse(saved, () => null) !== null,
  });
}).pipe(Atom.withLabel("avalon:home"));

/** What Home is: Avalon's chat list and its tabs, or the coding workspace; "loading" until known. */
export function useAvalonHome(): "loading" | "avalon" | "coding" {
  return useAtomValue(avalonHomeAtom);
}

/**
 * Whether Home is the Avalon chat list and its tabs, with no coding workspace under it: always in a
 * Avalon-only build, and wherever a host runs Avalon.
 */
export function useAvalonIsHome(): boolean {
  return useAvalonHome() === "avalon" || AVALON_ONLY;
}

export function readAvalonIsHome(): boolean {
  return appAtomRegistry.get(avalonHomeAtom) === "avalon" || AVALON_ONLY;
}

/** The active company and viewer on Home, or null while Home has not resolved a signed-in company. */
export function readAvalonHomeScope(): AvalonHomeTabScope | null {
  return avalonHomeScope(appAtomRegistry.get(avalonHostAtom));
}

export async function restoreCodingLaunchURL(restore: () => Promise<string | null>) {
  const restored = AVALON_ONLY ? null : await restore();
  if (restored === null) return null;
  const home = await Effect.runPromise(
    AtomRegistry.toStream(appAtomRegistry, avalonHomeAtom).pipe(
      Stream.filter((home) => home !== "loading"),
      Stream.runHead,
    ),
  );
  return Option.contains(home, "coding") ? restored : null;
}

/** App-lifetime: runs `avalon` where Avalon is Home (always in an Avalon-only build) and `coding` elsewhere. */
export function installForAvalonHome(installs: {
  readonly avalon: () => () => void;
  readonly coding: () => () => void;
}): () => void {
  if (AVALON_ONLY) return installs.avalon();
  return installForPhoneHome(
    (onHome) => appAtomRegistry.subscribe(avalonHomeAtom, onHome, { immediate: true }),
    installs,
  );
}

/** The route that shows the chat list: Home where Avalon is home, its own page over coding threads otherwise. */
export function avalonListRoute(): "Home" | "AvalonChats" {
  return readAvalonIsHome() ? "Home" : "AvalonChats";
}

const homeShellAtom = Atom.make((get) => {
  const home = get(avalonHomeAtom);
  const shell = get(avalonAppShellAtom);
  return home === "loading" || shell === "loading" ? null : `${home}:${shell}`;
});

/**
 * Home is a different screen in each shell, and a route keeps the bar its last screen set. When
 * Home changes under a running app (a first join, a host turning Avalon on or off, leaving the last
 * team), start Home afresh.
 */
export function installAvalonShellReset(resetToHome: () => void): () => void {
  return subscribeAvalonShellReset(appAtomRegistry, homeShellAtom, resetToHome);
}
