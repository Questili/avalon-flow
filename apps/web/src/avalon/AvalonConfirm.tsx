import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonDocDetail } from "@t3tools/contracts";

import { useState, type ReactNode } from "react";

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
import { useAvalonDocLabelAction } from "./useAvalonDocs";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** A yes-or-cancel question before a change the owner should mean. */
export function AvalonConfirm(props: {
  readonly ask: {
    readonly title: string;
    readonly detail: string;
    readonly action: string;
    /** The way out, when "Cancel" would read wrong: "Keep link". */
    readonly cancel?: string;
    readonly destructive?: boolean;
  } | null;
  /** One control the answer needs, under the question: where a removed stage's deals go. */
  readonly children?: ReactNode;
  /** The action waits until the control has an answer. */
  readonly notReady?: boolean;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}) {
  const { ask } = props;
  return (
    <AlertDialog
      open={ask !== null}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <AlertDialogPopup>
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
          <AlertDialogClose render={<Button variant="outline" />}>
            {ask?.cancel ?? AVALON_WORK_COPY.cancel}
          </AlertDialogClose>
          <Button
            variant={ask?.destructive === true ? "destructive" : "default"}
            disabled={props.notReady === true}
            onClick={() => {
              props.onClose();
              props.onConfirm();
            }}
          >
            {ask?.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Raising a doc's private label runs directly; lowering it asks first via AvalonConfirm. */
export function useAvalonDocLabel(target: AvalonWorkTarget, doc: AvalonDocDetail) {
  const { action, problem, dismiss, apply } = useAvalonDocLabelAction(target, doc);
  const [asking, setAsking] = useState(false);
  return {
    action,
    problem,
    dismiss,
    ask: () => {
      if (action === null) return;
      if (action.sensitive) void apply();
      else setAsking(true);
    },
    dialog: (
      <AvalonConfirm
        ask={
          asking && action !== null && !action.sensitive
            ? { ...action, action: action.label }
            : null
        }
        onConfirm={() => void apply()}
        onClose={() => setAsking(false)}
      />
    ),
  };
}
