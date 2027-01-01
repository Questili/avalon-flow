import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useBlocker } from "@tanstack/react-router";
import { useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { useAvalonModalCloseGuard } from "./AvalonRouteModalGuard";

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
export function useAvalonLeaveGuard(typed: boolean, onDiscard?: () => void) {
  const guard = useAvalonGuardedLeave(typed ? DISCARD : null, onDiscard);
  useAvalonModalCloseGuard(typed ? guard.askBeforeClose : null);
  return guard.ask;
}

/** The question before something on screen is lost, and the two ways to answer it. */
export interface AvalonLeaveWords {
  readonly title: string;
  readonly detail?: string;
  readonly keep: string;
  readonly leave: string;
}

const DISCARD: AvalonLeaveWords = {
  title: AVALON_FORM_DISCARD.title,
  keep: AVALON_FORM_DISCARD.keep,
  leave: AVALON_FORM_DISCARD.discard,
};

/** Asks `words` before a route change or a reload, and through `askBeforeClose`; null asks nothing. */
export function useAvalonGuardedLeave(words: AvalonLeaveWords | null, onDiscard?: () => void) {
  const typed = words !== null;
  // The question stays readable while it fades out after the answer.
  const [shown, setShown] = useState(words ?? DISCARD);
  if (words !== null && words.title !== shown.title) setShown(words);
  // Set once the person chose Discard, so the route's blocker lets the same leave through.
  const released = useRef(false);
  const [closing, setClosing] = useState<((leave: boolean) => void) | null>(null);
  const blocker = useBlocker({
    shouldBlockFn: () => typed && !released.current,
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
    if (leave) {
      release();
      onDiscard?.();
    }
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
          <AlertDialogTitle>{shown.title}</AlertDialogTitle>
          {shown.detail === undefined ? null : (
            <AlertDialogDescription>{shown.detail}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" />}>{shown.keep}</AlertDialogClose>
          <Button variant="destructive" onClick={() => answer(true)}>
            {shown.leave}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
  // `release` lets the page's own way on through: nothing is lost by it.
  return { ask, askBeforeClose, release };
}
