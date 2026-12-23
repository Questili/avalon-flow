import { AVALON_NOTES, avalonNotesVersions } from "@t3tools/client-runtime/avalon/avalonTemplates";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonDocDetail, AvalonRecordDetail } from "@t3tools/contracts";
import { RotateCcwIcon } from "lucide-react";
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

/** Earlier versions of an entry's notes, folded away, each with who wrote it and a way back. */
export function AvalonNotesVersions(props: {
  readonly item: AvalonRecordDetail;
  readonly names: AvalonWorkNames;
  readonly now: Date;
  readonly busy: boolean;
  /** Null where this device may not change the entry. */
  readonly onRestore: ((notes: string) => void) | null;
}) {
  const versions = avalonNotesVersions(props.item, props.names, props.now);
  if (versions.length === 0) return null;
  return (
    <details className="group text-sm">
      <summary className="cursor-pointer rounded-sm text-xs text-muted-foreground outline-none ring-ring select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset">
        {AVALON_NOTES.earlier(versions.length)}
      </summary>
      <ol className="mt-2 flex flex-col divide-y divide-border/60">
        {versions.map((version) => (
          <li key={version.key} className="flex flex-col gap-1 py-2">
            <span className="text-xs text-muted-foreground">
              {version.by ?? AVALON_NOTES.first}
            </span>
            <p className="line-clamp-4 whitespace-pre-wrap text-foreground">{version.text}</p>
            {props.onRestore === null ? null : (
              <Button
                size="xs"
                variant="outline"
                className="self-start"
                disabled={props.busy}
                onClick={() => props.onRestore?.(version.text)}
              >
                <RotateCcwIcon />
                {AVALON_NOTES.restore}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
