import {
  AVALON_SEND_COPY,
  type AvalonSendView,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react";
import { FileTextIcon } from "lucide-react";
import { useState } from "react";

import { avalonDocPreviewFile, openAvalonDoc, useAvalonOpenHere } from "./AvalonFilePreview";
import { AvalonLazy, avalonLazy } from "./AvalonLazy";

// The file viewer is Files' own; a chat pays for it when someone opens a file.
const FileDialog = avalonLazy(() =>
  import("./AvalonFileDialog").then((module) => ({ default: module.AvalonFileDialog })),
);

/**
 * The files a mail carries, each opened from here before it goes: one made in the same turn by its
 * own bytes, any other on the reader's own access.
 */
export function AvalonSendFiles(props: {
  readonly files: AvalonSendView["attachments"];
  readonly papers: ReadonlyArray<AvalonDocFile>;
  readonly orgId: AvalonOrgId;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const here = useAvalonOpenHere();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const [shown, setShown] = useState<{ readonly id: string; readonly name: string } | null>(null);
  if (props.files.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {props.files.map((file) => {
        const paper = props.papers.find((one) => one.sha256 === file.sha256);
        const { opens } = file;
        const open =
          paper !== undefined
            ? () => here.file(avalonDocPreviewFile(props.environmentId, paper))
            : opens === null
              ? null
              : opens.kind === "file"
                ? () => setShown({ id: opens.id, name: file.name })
                : () =>
                    void openAvalonDoc(target, opens.key, () => here.doc?.(opens.key), here.file);
        return (
          <li key={file.key} className="flex items-start gap-2 text-xs">
            <FileTextIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              {open === null ? (
                <span className="break-words text-foreground">{file.name}</span>
              ) : (
                <button
                  type="button"
                  aria-label={[file.name, file.detail].filter(Boolean).join(", ")}
                  onClick={open}
                  className="rounded-sm text-start break-words text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  {file.name}
                </button>
              )}
              {file.detail === "" ? null : (
                <span className="block text-muted-foreground">{file.detail}</span>
              )}
              {open !== null ? null : (
                <span className="block text-muted-foreground">{m(AVALON_SEND_COPY.cantOpen)}</span>
              )}
            </span>
          </li>
        );
      })}
      {shown === null ? null : (
        <AvalonLazy fallback={null}>
          <FileDialog
            target={target}
            id={shown.id}
            name={shown.name}
            onClose={() => setShown(null)}
          />
        </AvalonLazy>
      )}
    </ul>
  );
}
