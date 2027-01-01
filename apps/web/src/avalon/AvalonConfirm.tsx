import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";

import type { ReactNode, RefObject } from "react";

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
import { AvalonCardPresses } from "./AvalonCardPresses";
import { useAvalonDialogFinalFocus } from "./avalonFocus";

/** A yes-or-cancel question before a change the owner should mean. */
export function AvalonConfirm(props: {
  readonly ask: {
    readonly title: string;
    readonly detail: string;
    readonly action: string;
    /** The way out, when "Cancel" would read wrong: "Keep link". */
    readonly cancel?: string;
    readonly destructive?: boolean;
    /** The way out is the one we suggest: what was typed may be a slip. */
    readonly suggestsCancel?: boolean;
  } | null;
  /** One control the answer needs, under the question: where a removed stage's deals go. */
  readonly children?: ReactNode;
  /** The action waits until the control has an answer. */
  readonly notReady?: boolean;
  /** Takes the keyboard when the button that asked went with what it removed. */
  readonly after?: RefObject<HTMLElement | null>;
  /** Its yes can open where the button that asked stood, so it takes no press at once. */
  readonly settles?: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const { ask, after } = props;
  const back = useAvalonDialogFinalFocus(ask !== null);
  const buttons = (
    <>
      <AlertDialogClose
        render={<Button variant={ask?.suggestsCancel === true ? "default" : "outline"} />}
      >
        {ask?.cancel ?? AVALON_WORK_COPY.cancel}
      </AlertDialogClose>
      <Button
        variant={
          ask?.destructive === true
            ? "destructive"
            : ask?.suggestsCancel === true
              ? "outline"
              : "default"
        }
        disabled={props.notReady === true}
        onClick={() => {
          props.onClose();
          props.onConfirm();
        }}
      >
        {ask?.action}
      </Button>
    </>
  );
  return (
    <AlertDialog
      open={ask !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <AlertDialogPopup
        finalFocus={() => {
          const to = back?.() ?? true;
          return to === true ? (after?.current ?? true) : to;
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
          <AlertDialogDescription className="shrink-0">{ask?.detail}</AlertDialogDescription>
          {props.children ? (
            <div className="-mx-1 min-h-0 overflow-y-auto overscroll-contain px-1 pb-1">
              {props.children}
            </div>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          {props.settles === true ? (
            <AvalonCardPresses row={`${ask?.title} ${ask?.detail}`} className="contents">
              {buttons}
            </AvalonCardPresses>
          ) : (
            buttons
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
