import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { useGT, useMessages } from "gt-react";
import { MailIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Alert, AlertAction, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import type { EngineManagePartProps } from "./engineHost";
import { EngineManageMail } from "./EngineManageMail";

/** Offered once, where an update that can read mail just went live: which sender it reads. */
export function EngineMailNext(props: EngineManagePartProps & { readonly onDone: () => void }) {
  const { onDone, ...managing } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Alert variant="info" data-engine-mail-next>
        <MailIcon />
        <AlertTitle>{m(AVALON_ENGINE_CHANGE_COPY.mailNext(props.space.name))}</AlertTitle>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
            {m(AVALON_ENGINE_CHANGE_COPY.mailNextAct)}
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={gt`Dismiss`} onClick={onDone}>
            <XIcon />
          </Button>
        </AlertAction>
      </Alert>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) onDone();
        }}
      >
        <SheetPopup side="right" className="max-w-xl">
          <SheetHeader>
            <SheetTitle className="me-8 wrap-anywhere">
              {gt({ context: "tab, mail that becomes records of a Space" })`From mail`}
            </SheetTitle>
            <SheetDescription>{props.space.name}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-8">
            <EngineManageMail {...managing} />
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
