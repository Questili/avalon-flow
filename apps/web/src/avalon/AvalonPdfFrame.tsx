import { Spinner } from "../components/ui/spinner";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";

const Frame = avalonLazy(() =>
  import("../components/files/BrowserDocumentFrame").then((module) => ({
    default: module.BrowserDocumentFrame,
  })),
);

/**
 * A PDF made here, in the viewer Files uses: many phone browsers can't draw one in a plain frame, and
 * show an empty box. One `documentId` keeps the reader's place when its page is drawn again.
 */
export function AvalonPdfFrame(props: {
  readonly src: string;
  readonly title: string;
  readonly documentId?: string;
}) {
  return (
    <AvalonLazy fallback={<Spinner className="m-auto size-4" />}>
      <Frame pdf {...props} />
    </AvalonLazy>
  );
}
