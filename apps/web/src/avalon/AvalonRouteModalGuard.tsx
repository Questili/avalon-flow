import {
  createContext,
  use,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

interface AvalonCloseGuard {
  /** Answers whether the modal may close now: false keeps it open, as it was. */
  readonly ask: () => Promise<boolean>;
  /** The modal is closing: this page asks nothing more on the way out. */
  readonly release: () => void;
}
/** Registers a guard, and gives back what takes that one out again. */
const AvalonCloseGuardContext = createContext<((guard: AvalonCloseGuard) => () => void) | null>(
  null,
);

/**
 * For a page inside T3's route modal (Settings): veto its close (Esc, the close button, a backdrop
 * press) while it holds unsaved work. The route's own blocker answers too late: the popup is gone.
 */
export function useAvalonModalCloseGuard(guard: AvalonCloseGuard | null) {
  const register = use(AvalonCloseGuardContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this page's guard with the modal that owns the close, and takes it back on unmount
  useEffect(() => {
    if (register === null || guard === null) return;
    return register(guard);
  }, [register, guard]);
}

/**
 * The route modal's side, its hook into Avalon: with no page guarding, every close goes on exactly as
 * the modal does it; with one, the close waits for the page's answer.
 */
export function useAvalonModalCloseGuardHost(
  popupRef: RefObject<HTMLElement | null>,
  setOpen: (open: boolean) => void,
) {
  // A page can hold several editors: the last one typed in asks, and the others stay registered.
  const guards = useRef<ReadonlyArray<AvalonCloseGuard>>([]);
  const [register] = useState(() => (guard: AvalonCloseGuard) => {
    guards.current = [...guards.current, guard];
    return () => {
      guards.current = guards.current.filter((one) => one !== guard);
    };
  });
  const ask = (guard: AvalonCloseGuard, then?: () => void) =>
    void guard.ask().then((may) => {
      if (!may) return;
      for (const one of guards.current) one.release();
      // As the modal's own close: blur first, so commit-on-blur rows keep what was typed.
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && popupRef.current?.contains(focused)) focused.blur();
      setOpen(false);
      then?.();
    });
  return {
    /** Esc or the close button: true when a page guards, after cancelling this close to ask. */
    holds: (details: { readonly cancel: () => void }) => {
      const guard = guards.current.at(-1);
      if (guard === undefined) return false;
      details.cancel();
      ask(guard);
      return true;
    },
    /** A backdrop press, or a way on from inside: asks first when a page guards, then closes. */
    close: (then?: () => void) => {
      const guard = guards.current.at(-1);
      if (guard !== undefined) return ask(guard, then);
      setOpen(false);
      then?.();
    },
    provide: (children: ReactNode) => (
      <AvalonCloseGuardContext value={register}>{children}</AvalonCloseGuardContext>
    ),
  };
}
