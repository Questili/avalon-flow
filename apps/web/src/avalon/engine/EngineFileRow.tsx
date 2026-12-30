import { avalonFileTilePath } from "@t3tools/client-runtime/avalon/avalonFiles";
import {
  AVALON_ENGINE_FILES,
  avalonRecordFileLook,
} from "@t3tools/client-runtime/avalon/engine/files";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AvalonFileId } from "@t3tools/contracts/avalonChat";
import { useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { cn } from "../../lib/utils";
import { AvalonFileMark } from "../AvalonFileMark";
import { AvalonFileViewer } from "../AvalonFileViewer";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";

/** One file on a record: a picture or its kind, its name, what it is, and how to take it off. */
export function EngineFileRow(props: {
  readonly target: AvalonWorkTarget;
  readonly part: AvalonCellPart;
  /** This device's own copy of a picture just added. */
  readonly local?: string | undefined;
  readonly disabled?: boolean;
  /** Made-up records have no file behind them. */
  readonly sample?: boolean;
  readonly onTakeOff?: (() => void) | undefined;
}) {
  const { part, target } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const look = avalonRecordFileLook(part, m);
  const opens = look.opens && props.sample !== true;
  const path =
    opens && part.id !== null
      ? avalonFileTilePath(target.orgId, {
          id: part.id,
          name: part.text,
          ...(part.file?.mimeType === undefined ? {} : { mimeType: part.file.mimeType }),
          ...(part.file?.bytes === undefined ? {} : { bytes: part.file.bytes }),
        })
      : null;
  const words = (
    <>
      <AvalonFileMark
        size="record"
        icon={look.icon}
        local={props.local}
        tile={
          path === null
            ? null
            : {
                environmentId: target.environmentId,
                path,
                name: part.text,
                mimeType: part.file?.mimeType,
              }
        }
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          dir="auto"
          className={cn(
            "line-clamp-2 text-sm text-foreground wrap-anywhere",
            opens && "group-hover/file:underline",
          )}
        >
          {part.text}
        </span>
        {props.sample === true ? null : (
          <span className="truncate text-xs text-muted-foreground">{look.line}</span>
        )}
      </span>
    </>
  );
  const shape = "flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 text-start";
  return (
    <li className="flex min-w-0 items-center gap-1" data-engine-file={part.id}>
      {opens ? (
        <button
          type="button"
          className={cn(
            shape,
            "group/file outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset",
          )}
          aria-label={`${m(AVALON_ENGINE_FILES.open(part.text))}, ${look.line}`}
          onClick={() => setOpen(true)}
        >
          {words}
        </button>
      ) : (
        <span className={shape}>{words}</span>
      )}
      {props.onTakeOff === undefined ? null : (
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          disabled={props.disabled}
          aria-label={m(AVALON_ENGINE_FILES.takeOff(part.text))}
          onClick={props.onTakeOff}
        >
          <XIcon />
        </Button>
      )}
      {open && part.id !== null ? (
        <EngineFileDialog
          target={target}
          id={part.id}
          name={part.text}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </li>
  );
}

/** The file over the page, as Files shows it: the page underneath stays where it was. */
function EngineFileDialog(props: {
  readonly target: AvalonWorkTarget;
  readonly id: string;
  readonly name: string;
  readonly onClose: () => void;
}) {
  const directory = useAvalonWorkDirectory(props.target, true);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup
        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{props.name}</DialogTitle>
        <AvalonFileViewer
          {...props.target}
          fileId={AvalonFileId.make(props.id)}
          directory={directory}
          onBack={null}
          backLabel=""
          onClose={props.onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}
