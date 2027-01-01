import { AvalonFileId } from "@t3tools/contracts/avalonChat";

import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { AvalonFileViewer } from "./AvalonFileViewer";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./useAvalonWork";

/** The file over the page, as Files shows it: the page underneath stays where it was. */
export function AvalonFileDialog(props: {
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
