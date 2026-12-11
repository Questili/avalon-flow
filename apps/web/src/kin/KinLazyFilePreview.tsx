import type { ComponentProps } from "react";

import type { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
import { Spinner } from "../components/ui/spinner";
import { kinLazy, KinLazy } from "./KinLazy";
import { kinSafeBlob, kinSafePreview } from "./kinSafePreview";

// The previewer brings markdown and pull-request text logic; a screen pays for it when a file opens.
const AttachmentFilePreviewChunk = kinLazy(() =>
  import("../components/files/AttachmentFilePreview").then((module) => ({
    default: module.AttachmentFilePreview,
  })),
);

export const loadAttachmentFilePreview = () => AttachmentFilePreviewChunk.load();

/**
 * T3's previewer for a file someone uploaded, only ever as `kinSafePreview` says: a kind from its
 * list, the bytes typed by it, so nothing a file claims to be can run on this page.
 */
export function LazyAttachmentFilePreview(props: ComponentProps<typeof AttachmentFilePreview>) {
  const { name, mimeType } = kinSafePreview(props);
  const { file } = props;
  const typed = file === undefined || file === null ? file : kinSafeBlob(file, mimeType);
  return (
    <KinLazy fallback={<Spinner className="m-auto size-4" />}>
      <AttachmentFilePreviewChunk
        {...props}
        name={name}
        mimeType={mimeType}
        {...(typed === undefined ? {} : { file: typed })}
      />
    </KinLazy>
  );
}
