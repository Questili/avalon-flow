import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useBlocker } from "@tanstack/react-router";
import { useRef, useState } from "react";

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
import { avalonSettingsOnlyMove } from "./avalonSettingsAddress";

/**
 * Closing a form that holds unsaved typing asks "Discard what you typed?" first; an untouched
 * form closes at once. Route Cancel, Escape and a click outside through `close`, and render `ask`
 * inside the form's dialog.
 */
export function useAvalonFormDiscard(typed: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  const close = () => {
    if (typed) setAsking(true);
    else onClose();
  };
  const ask = (
    <AlertDialog open={asking} onOpenChange={setAsking}>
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
              setAsking(false);
              onClose();
            }}
          >
            {AVALON_FORM_DISCARD.discard}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
  return { close, ask };
}

/**
 * A page that holds unsaved typing asks "Discard what you typed?" (Keep editing / Discard) before
 * any way out: another route or Settings page, browser Back, reload or tab close, and closing the
 * modal it sits in (Esc, the close button, a backdrop press). Render `ask` in the page.
 */
export function useAvalonLeaveGuard(typed: boolean) {
  const guard = useGuardedLeave(typed);
  useAvalonModalCloseGuard(typed ? guard.askBeforeClose : null);
  return guard.ask;
}

/**
 * A routed form can close itself or be taken off screen by Back. Both use the same question.
 * Settings opens over the form and closes back to it, so neither asks.
 */
export function useAvalonRoutedFormDiscard(typed: boolean, onClose: () => void) {
  const { ask, askBeforeClose, release } = useGuardedLeave(typed, avalonSettingsOnlyMove);
  const close = () => {
    if (!typed) return onClose();
    void askBeforeClose().then((leave) => {
      if (leave) onClose();
    });
  };
  return { ask, close, release };
}

function useGuardedLeave(typed: boolean, stays?: typeof avalonSettingsOnlyMove) {
  // Set once the person chose Discard, so the route's blocker lets the same leave through.
  const released = useRef(false);
  const [closing, setClosing] = useState<((leave: boolean) => void) | null>(null);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      typed && !released.current && stays?.(current, next) !== true,
    enableBeforeUnload: () => typed && !released.current,
    withResolver: true,
  });
  const [askBeforeClose] = useState(
    () => () => new Promise<boolean>((resolve) => setClosing(() => resolve)),
  );
  const release = () => {
    released.current = true;
  };
  const answer = (leave: boolean) => {
    if (leave) release();
    closing?.(leave);
    setClosing(null);
    if (leave) blocker.proceed?.();
    else blocker.reset?.();
  };
  const ask = (
    <AlertDialog
      open={closing !== null || blocker.status === "blocked"}
      onOpenChange={(open) => {
        if (!open) answer(false);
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
          <Button variant="destructive" onClick={() => answer(true)}>
            {AVALON_FORM_DISCARD.discard}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
  return { ask, askBeforeClose, release };
}
