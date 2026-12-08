import type { ComponentProps } from "react";

import type { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
import { Spinner } from "../components/ui/spinner";
import { kinLazy, KinLazy } from "./KinLazy";

// The previewer brings markdown and pull-request text logic; a screen pays for it when a file opens.
const AttachmentFilePreviewChunk = kinLazy(() =>
  import("../components/files/AttachmentFilePreview").then((module) => ({
    default: module.AttachmentFilePreview,
  })),
);

export function LazyAttachmentFilePreview(props: ComponentProps<typeof AttachmentFilePreview>) {
  return (
    <KinLazy fallback={<Spinner className="m-auto size-4" />}>
      <AttachmentFilePreviewChunk {...props} />
    </KinLazy>
  );
}
