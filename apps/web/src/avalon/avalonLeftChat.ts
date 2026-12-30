import type { AnyRouter } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

/** The message in a chat that a page was opened from, and where both are in this tab's history. */
export type AvalonLeftChat = {
  readonly entry: string;
  readonly index: number;
  readonly message: string;
  /** The page it opened. Another one opened from there is no longer the chat's. */
  readonly path: string;
};
export const avalonLeftChatAtom = Atom.make<AvalonLeftChat | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:left-chat"),
);

type Place = {
  readonly pathname: string;
  readonly state: { readonly __TSR_index: number; readonly __TSR_key?: string | undefined };
};

/** What is known of the chat left behind once the tab is at `to`. `touched` is the message last clicked in. */
function avalonLeftChatAt(
  left: AvalonLeftChat | null,
  from: Place | undefined,
  to: Place,
  touched: string | null,
): AvalonLeftChat | null {
  const at = to.state.__TSR_index;
  const cameAt = from?.state.__TSR_index;
  if (left !== null) {
    // The link's own address may move on once, as a record's does to the Space that keeps it.
    if (cameAt === at && at === left.index + 1 && from?.pathname === left.path)
      return { ...left, path: to.pathname };
    if (at > left.index && cameAt !== left.index) return left;
    if (at === left.index && to.state.__TSR_key === left.entry) return left;
  }
  const entry = from?.state.__TSR_key;
  return touched !== null &&
    entry !== undefined &&
    from?.pathname !== to.pathname &&
    cameAt === at - 1
    ? { entry, index: cameAt, message: touched, path: to.pathname }
    : null;
}

/** Watches which message a page is opened from, so its Back and the browser's lead to that message. */
export function startAvalonBackToChat(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  let touched: string | null = null;
  const touch = (event: Event) => {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-avalon-message]")
        : null;
    touched = row?.dataset.avalonMessage ?? null;
  };
  document.addEventListener("click", touch, { capture: true });
  const stop = router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
    registry.set(
      avalonLeftChatAtom,
      avalonLeftChatAt(registry.get(avalonLeftChatAtom), fromLocation, toLocation, touched),
    );
    if (fromLocation?.pathname !== toLocation.pathname) touched = null;
  });
  return () => {
    stop();
    document.removeEventListener("click", touch, { capture: true });
  };
}
