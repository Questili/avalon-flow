import { avalonDocFileLine } from "@t3tools/client-runtime/avalon/avalonInvoices";
import type { AvalonDocFile } from "@t3tools/contracts/avalonDocs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { DownloadIcon, FileTextIcon } from "lucide-react";

import { useAssetUrls } from "../assets/assetUrls";
import { Button } from "../components/ui/button";
import { LazyAttachmentFilePreview } from "./AvalonLazyFilePreview";

/** A doc's made file, such as an invoice's PDF. The host serves these to keep, so the one button is Download. */
export function AvalonDocFileCard(props: {
  readonly environmentId: EnvironmentId;
  readonly file: AvalonDocFile;
}) {
  const gt = useGT();
  const { file } = props;
  const [url] = useAssetUrls(props.environmentId, [
    {
      _tag: "attachment",
      attachmentId: file.attachmentId,
      fileName: file.name,
      mimeType: file.mimeType,
    },
  ]);
  const href = url ?? null;
  const row = (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
      <FileTextIcon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{file.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {avalonDocFileLine(file)}
        </span>
      </span>
      <span className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={href === null}
          render={href === null ? undefined : <a href={href} download={file.name} />}
        >
          <DownloadIcon />
          {gt`Download`}
        </Button>
      </span>
    </div>
  );
  // A PDF is shown in place, above the row that downloads it, as Files shows any file.
  if (file.mimeType === "application/pdf")
    return (
      <>
        <div className="flex h-[70vh] min-h-80 flex-col overflow-hidden rounded-lg border border-border">
          <LazyAttachmentFilePreview
            name={file.name}
            mimeType={file.mimeType}
            sizeBytes={file.bytes}
            asset={{ environmentId: props.environmentId, attachmentId: file.attachmentId }}
          />
        </div>
        {row}
      </>
    );
  // A picture is shown as itself, above the row that downloads it.
  if (href === null || !file.mimeType.startsWith("image/")) return row;
  return (
    <>
      <img
        src={href}
        alt={file.name}
        className="block h-auto max-h-[70vh] w-auto max-w-full rounded-lg border border-border"
      />
      {row}
    </>
  );
}
