import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

/**
 * Retains the last settled non-null shell across transient loading states so
 * `shell A -> loading -> shell B` still triggers a reset while `A -> loading -> A` does not.
 */
export function nextAvalonShellReset(
  lastSettled: string | null,
  next: string | null,
): { readonly lastSettled: string | null; readonly reset: boolean } {
  if (next === null) return { lastSettled, reset: false };
  return {
    lastSettled: next,
    reset: lastSettled !== null && next !== lastSettled,
  };
}

export function subscribeAvalonShellReset(
  registry: AtomRegistry.AtomRegistry,
  shellAtom: Atom.Atom<string | null>,
  resetToHome: () => void,
): () => void {
  let lastSettled = registry.get(shellAtom);
  return registry.subscribe(shellAtom, (next) => {
    const step = nextAvalonShellReset(lastSettled, next);
    lastSettled = step.lastSettled;
    if (step.reset) resetToHome();
  });
}
