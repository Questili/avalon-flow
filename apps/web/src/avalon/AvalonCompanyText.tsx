import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_COMPANY_TEXT } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { useAvalonOfflinePage } from "@t3tools/client-runtime/avalon/react/useAvalonConnectionWords";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { toastManager } from "../components/ui/toast";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { AvalonGateFailed } from "./AvalonWorkParts";
import { avalonClient } from "./avalonClient";
import {
  AvalonSettingsEmpty,
  AvalonSettingsLoadFailed,
  AvalonSettingsLoading,
  AvalonSettingsRow,
} from "./settings/AvalonSettingsLayout";
import { useAvalonCompanyFile } from "./useAvalonCompany";
import { useAvalonGate } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Settings → Company details → Show as text: the company written out, to read or copy. */
export function AvalonCompanyTextRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [open, setOpen] = useState(false);
  return (
    <>
      <AvalonSettingsRow
        title={m(AVALON_COMPANY_TEXT.title)}
        detail={m(AVALON_COMPANY_TEXT.detail)}
        wrap
        searchId={searchableSetting("avalon-company-text").id}
        onOpen={() => setOpen(true)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{m(AVALON_COMPANY_TEXT.title)}</DialogTitle>
            <DialogDescription>{m(AVALON_COMPANY_TEXT.careful)}</DialogDescription>
          </DialogHeader>
          <CompanyText {...props} />
        </DialogPopup>
      </Dialog>
    </>
  );
}

function CompanyText(props: AvalonWorkTarget) {
  const m = useMessages();
  const offlinePage = useAvalonOfflinePage();
  const gate = useAvalonGate(
    avalonClient.companyRead.permissionStateAtom(props.environmentId),
    props.environmentId,
  );
  const { state, refresh } = useAvalonCompanyFile(props, gate === null);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => toastManager.add({ type: "error", title: m(AVALON_COMPANY_TEXT.copyFailed) }),
  });
  if (gate === "refused" || state._tag === "refused")
    return (
      <DialogPanel>
        <AvalonSettingsEmpty>{m(AVALON_COMPANY_TEXT.refused.detail)}</AvalonSettingsEmpty>
      </DialogPanel>
    );
  if (gate === "offline")
    return (
      <DialogPanel>
        <AvalonSettingsEmpty>{m(offlinePage.detail)}</AvalonSettingsEmpty>
      </DialogPanel>
    );
  if (gate === "failed")
    return (
      <DialogPanel>
        <AvalonGateFailed />
      </DialogPanel>
    );
  if (state._tag === "loading")
    return (
      <DialogPanel>
        <AvalonSettingsLoading rows={6} />
      </DialogPanel>
    );
  if (state._tag !== "ready")
    return (
      <DialogPanel>
        <AvalonSettingsLoadFailed onRetry={refresh}>
          {avalonFailureText(
            state._tag === "failed" ? state.cause : null,
            AVALON_COMPANY_TEXT.loadFailed,
            undefined,
            m,
          )}
        </AvalonSettingsLoadFailed>
      </DialogPanel>
    );
  const { text } = state.value;
  return (
    <>
      <DialogPanel>
        <pre
          dir="ltr"
          className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground"
        >
          {text}
        </pre>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={() => copyToClipboard(text)}>
          {m(isCopied ? AVALON_COMPANY_TEXT.copied : AVALON_COMPANY_TEXT.copy)}
        </Button>
      </DialogFooter>
    </>
  );
}
