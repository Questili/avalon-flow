import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { useMessages } from "gt-react";
import { useState } from "react";

import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { useAvalonFormDiscard, useAvalonLeaveGuard } from "../AvalonFormDiscard";
import type { EngineManagePartProps } from "./engineHost";
import { EngineManageMail } from "./EngineManageMail";

/** What someone paid themselves, for anyone the Space lets add it. */
export function EngineWhatIPaid(
  props: EngineManagePartProps & {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    readonly onRecord: (record: string) => void;
    /** Adds one by hand; absent where this person can't. */
    readonly onAddOne?: (() => void) | undefined;
  },
) {
  const { open, onOpenChange, ...managing } = props;
  const m = useMessages();
  const [typed, setTyped] = useState(false);
  const discard = useAvalonFormDiscard(typed, () => {
    setTyped(false);
    onOpenChange(false);
  });
  const guard = useAvalonLeaveGuard(open && typed, () => setTyped(false));
  return (
    <>
      <Sheet open={open} onOpenChange={(next) => (next ? onOpenChange(true) : discard.close())}>
        <SheetPopup side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {m(AVALON_ENGINE_MAIL_COPY.whatIPaid)}
            </SheetTitle>
            <SheetDescription>{props.space.name}</SheetDescription>
          </SheetHeader>
          <div
            className="flex min-h-0 flex-1 scroll-pb-28 flex-col gap-6 overflow-y-auto px-6 pb-8"
            data-engine-own-mail
          >
            <EngineManageMail {...managing} own onTyped={setTyped} />
          </div>
        </SheetPopup>
      </Sheet>
      {discard.ask}
      {guard}
    </>
  );
}
