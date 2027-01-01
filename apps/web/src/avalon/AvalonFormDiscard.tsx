import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { useAvalonModalCloseGuard } from "./AvalonRouteModalGuard";

/** A leave the person already answered for: another guard on the same page doesn't ask again. */
let answered = false;
function withoutAsking(go: () => void) {
  answered = true;
  // The router asks the remaining guards in microtasks, all before this.
  scheduleAvalonBounded({ delayMs: 0, maxRuns: 1 }, () => {
    answered = false;
  });
  go();
}

const nothing = () => {};

/**
 * The one guard for unsaved typing: while `typed`, every way out asks first, and closing the tab
 * gets the browser's own warning. `onDiscard` closes the form or clears the draft. Do that after a
 * save too, before or after navigating in the same turn: a form that is gone never asks.
 */
export function useAvalonFormDiscard(
  typed: boolean,
  onDiscard: () => void = nothing,
  options: {
    /** It stays on screen while only the address's search changes, such as Settings or a side panel opening. */
    readonly staysOnPage?: boolean;
    /** The save is running: nothing asks, since Discard couldn't stop it, until it fails. */
    readonly saving?: boolean;
  } = {},
) {
  const guarded = typed && options.saving !== true;
  const [asking, setAsking] = useState(false);
  const pending = useRef<((leave: boolean) => void) | null>(null);
  /** There is still something to lose: false once it was saved, cleared or closed. */
  const holds = useRef(false);
  /** Answered for a modal that only leaves its address once it has faded out. */
  const released = useRef(false);
  /** The question is about one part of what was typed, and the rest stays. */
  const part = useRef(false);

  const settle = (leave: boolean) => {
    const answer = pending.current;
    pending.current = null;
    setAsking(false);
    answer?.(leave);
  };
  const [guard] = useState(() => ({
    ask: () =>
      new Promise<boolean>((resolve) => {
        if (!holds.current) return resolve(true);
        // A second Back while the question is up replaces the first, which stays where it was.
        pending.current?.(false);
        pending.current = resolve;
        setAsking(true);
      }),
    release: () => {
      released.current = true;
    },
  }));
  const discard = (go: () => void) =>
    withoutAsking(() => {
      guard.release();
      onDiscard();
      go();
    });

  if (asking && !guarded) setAsking(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the router waits for the answer: a save that clears or closes the form while navigating has nothing left to lose
  useEffect(() => {
    holds.current = guarded;
    if (!guarded) released.current = false;
    return () => {
      holds.current = false;
      pending.current?.(true);
      pending.current = null;
    };
  }, [guarded]);

  useBlocker({
    shouldBlockFn: async ({ current, next }) => {
      if (released.current || answered) return false;
      if (options.staysOnPage === true && current.pathname === next.pathname) return false;
      return !(await guard.ask());
    },
    enableBeforeUnload: () => !released.current,
    disabled: !guarded,
  });
  useAvalonModalCloseGuard(guarded ? guard : null);

  /** Asks first when something was typed, then lets go of it and does `go`. */
  const askThen = (go: () => void) => {
    if (!typed) {
      onDiscard();
      return go();
    }
    // The words stay until the save is done, which may fail.
    if (!guarded) return go();
    void guard.ask().then((leave) => {
      if (leave) go();
    });
  };
  const askAbout = (drop: () => void) => {
    part.current = true;
    void guard.ask().then((leave) => {
      part.current = false;
      if (leave) drop();
    });
  };
  const ask = (
    <AlertDialog
      open={asking}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{AVALON_FORM_DISCARD.title}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>
            {AVALON_FORM_DISCARD.keep}
          </AlertDialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              // A second tap while the question fades has nothing left to answer.
              if (pending.current === null) return;
              if (part.current) settle(true);
              else discard(() => settle(true));
            }}
          >
            {AVALON_FORM_DISCARD.discard}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
  return {
    ask,
    asking,
    askThen,
    /** Asks about one of several things typed, such as one message's edit: `drop` lets go of it alone. */
    askAbout,
    close: () => (guarded ? askThen(nothing) : onDiscard()),
    /** Goes elsewhere without asking, for a way out that keeps what was typed. */
    leave: withoutAsking,
  };
}
