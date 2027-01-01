import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_FILES,
  avalonFilesPickerProblem,
  avalonFilesSorted,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import type { AvalonFileItem, AvalonFileStep } from "@t3tools/contracts/avalonFiles";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { ChevronLeftIcon, FolderIcon, LockIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import { avalonFiles } from "./useAvalonFiles";
import type { AvalonWorkTarget } from "./useAvalonWork";

export const AVALON_FILE_ROW =
  "flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

export type AvalonFilesPicking = {
  readonly kind: "move" | "copy";
  readonly items: ReadonlyArray<AvalonFileItem>;
};

export function AvalonOwnersOnlyBadge() {
  const m = useMessages();
  return (
    <Badge size="sm" variant="outline">
      <LockIcon />
      {m(AVALON_FILES.ownersOnly)}
    </Badge>
  );
}

/** "Move to…" and "Make a copy": walk the folders, then put it here. */
export function AvalonFolderPicker(
  props: AvalonWorkTarget & {
    readonly picking: AvalonFilesPicking;
    readonly start: AvalonFileId | null;
    readonly onPick: (to: AvalonFileStep) => Promise<string | null>;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const [at, setAt] = useState<AvalonFileId | null>(props.start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const result = useAtomValue(
    avalonFiles.list({
      environmentId: props.environmentId,
      input: at === null ? { orgId: props.orgId } : { orgId: props.orgId, folderId: at },
    }),
  );
  const listed = Option.getOrNull(AsyncResult.value(result));
  const here = listed?.folder ?? null;
  const folders =
    listed === null ? [] : avalonFilesSorted(listed.items).filter((item) => item.kind === "folder");
  const copy = props.picking.kind === "copy";
  const notHere =
    here === null || listed === null
      ? null
      : avalonFilesPickerProblem(props.picking.items, { id: here.id, path: listed.path }, copy, m);
  const hereName = here === null ? "" : here.parentId === null ? m(AVALON_FILES.top) : here.name;
  const up = listed?.path.at(-1) ?? null;
  const name = props.picking.items[0]?.name ?? "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {m(copy ? AVALON_FILES.pickerCopyTitle : AVALON_FILES.pickerTitle)}
          </DialogTitle>
          <DialogDescription>
            <span className="block truncate">{name}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {up === null ? null : (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={m(AVALON_FILES.pickerUp)}
                  onClick={() => {
                    setProblem(null);
                    setAt(listed?.path.length === 1 ? null : up.id);
                  }}
                >
                  <ChevronLeftIcon />
                </Button>
              )}
              <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate text-sm font-medium">{hereName}</span>
            </div>
            <ul className="flex max-h-72 min-h-24 flex-col overflow-y-auto rounded-md border border-border/70 p-1">
              {listed === null ? (
                <li className="flex justify-center p-4" role="status">
                  <Spinner />
                </li>
              ) : folders.length === 0 ? (
                <li className="px-2 py-3 text-xs text-muted-foreground">
                  {m(AVALON_FILES.pickerEmpty)}
                </li>
              ) : (
                folders.map((one) => (
                  <li key={one.id}>
                    <button
                      type="button"
                      className={cn(AVALON_FILE_ROW, "w-full py-1.5")}
                      onClick={() => {
                        setProblem(null);
                        setAt(one.id);
                      }}
                    >
                      <FolderIcon aria-hidden className="size-4 shrink-0" />
                      <span className="truncate text-sm">{one.name}</span>
                      {one.narrower === true ? <AvalonOwnersOnlyBadge /> : null}
                    </button>
                  </li>
                ))
              )}
            </ul>
            {problem === null ? (
              notHere === null ? null : (
                <p className="text-xs text-muted-foreground">{notHere}</p>
              )
            ) : (
              <Alert variant="error">
                <AlertDescription role="alert">{problem}</AlertDescription>
              </Alert>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={props.onClose}>
            {m(AVALON_FILES.cancel)}
          </Button>
          <Button
            disabled={busy || here === null || notHere !== null}
            onClick={() => {
              if (here === null) return;
              setBusy(true);
              void props.onPick({ id: here.id, name: here.name }).then((refusal) => {
                setBusy(false);
                if (refusal === null) props.onClose();
                else setProblem(refusal);
              });
            }}
          >
            {m(copy ? AVALON_FILES.copyHere : AVALON_FILES.moveHere)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
