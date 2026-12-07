import { type ComponentProps, lazy, Suspense } from "react";

import type { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
import { Spinner } from "../components/ui/spinner";

// The previewer brings markdown and pull-request text logic; a screen pays for it when a file opens.
const AttachmentFilePreviewChunk = lazy(() =>
  import("../components/files/AttachmentFilePreview").then((module) => ({
    default: module.AttachmentFilePreview,
  })),
);

export function LazyAttachmentFilePreview(props: ComponentProps<typeof AttachmentFilePreview>) {
  return (
    <Suspense fallback={<Spinner className="m-auto size-4" />}>
      <AttachmentFilePreviewChunk {...props} />
    </Suspense>
  );
}
