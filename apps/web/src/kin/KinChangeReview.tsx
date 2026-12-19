import {
  KIN_UI_COPY,
  kinUiReviewCell,
  type KinChangeReview as ReviewProps,
} from "@t3tools/client-runtime/kin/kinUiRuntime";
import { useMessages } from "gt-react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "../components/ui/dialog";

export function KinChangeReview({ record, changes, creating, busy, settle }: ReviewProps) {
  const m = useMessages();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) void settle(false);
      }}
    >
      <DialogPopup showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{m(KIN_UI_COPY.review)}</DialogTitle>
          <DialogDescription>
            <span className="wrap-anywhere">{record}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <dl className="space-y-4 wrap-anywhere">
            {changes.map((change) => (
              <div key={change.field}>
                <dt className="font-medium first-letter:uppercase">{change.field}</dt>
                <dd className="mt-1 whitespace-pre-wrap">
                  {creating ? (
                    <bdi>{kinUiReviewCell(change.after)}</bdi>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="text-xs text-muted-foreground">{m(KIN_UI_COPY.before)}</p>
                        <bdi>{kinUiReviewCell(change.before)}</bdi>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">{m(KIN_UI_COPY.after)}</p>
                        <bdi>{kinUiReviewCell(change.after)}</bdi>
                      </div>
                    </div>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => void settle(false)}>
            {m(KIN_UI_COPY.cancel)}
          </Button>
          <Button disabled={busy} onClick={() => void settle(true)}>
            {m(KIN_UI_COPY.confirm)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
