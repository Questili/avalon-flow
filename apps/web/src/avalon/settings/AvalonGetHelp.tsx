import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_HELP_COPY,
  avalonHelpContact,
  avalonHelpDetails,
} from "@t3tools/client-runtime/avalon/avalonHelp";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon, LifeBuoyIcon, MailIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { APP_VERSION } from "../../branding";
import { connectionAtomRuntime } from "../../connection/runtime";
import { isElectron } from "../../env";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { avalonClient } from "../avalonClient";
import { AvalonLegalLinks } from "../AvalonLegalLinks";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

const noStatus: ReturnType<typeof avalonClient.hostStatusList> = Atom.make(AsyncResult.initial());
const noHelp: ReturnType<typeof avalonClient.appHelp> = Atom.make(AsyncResult.initial());
const noAccess: ReturnType<typeof avalonAccessAtom> = Atom.make(null);

/** Settings' Get help row, for everyone signed in: the host's support contact and Copy details. */
export function AvalonGetHelp(props: { readonly target: AvalonSettingsTarget | null }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={() => setOpen(true)}>
          <LifeBuoyIcon />
          <span className="truncate">{m(AVALON_HELP_COPY.title)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open ? <AvalonGetHelpDialog target={props.target} onClose={() => setOpen(false)} /> : null}
    </SidebarMenu>
  );
}

function AvalonGetHelpDialog(props: {
  readonly target: AvalonSettingsTarget | null;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const environmentId = props.target?.environmentId ?? null;
  const helpRead = useAtomValue(
    environmentId === null ? noHelp : avalonClient.appHelp({ environmentId, input: {} }),
  );
  const help = AsyncResult.isSuccess(helpRead) ? helpRead.value : null;
  const access = useAtomValue(
    environmentId === null ? noAccess : avalonAccessAtom(connectionAtomRuntime, environmentId),
  );
  // Only the owner and co-owners read the host's status, as Settings' attention dot does.
  const statusAllowed = useAtomValue(avalonClient.hostStatusRead.permissionAtom(environmentId));
  const statusRead = useAtomValue(
    !statusAllowed || props.target === null
      ? noStatus
      : avalonClient.hostStatusList({
          environmentId: props.target.environmentId,
          input: { orgId: props.target.orgId },
        }),
  );
  const contact = avalonHelpContact(help);
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onCopy: () => setFailed(false),
    onError: () => setFailed(true),
  });
  const copy = () =>
    copyToClipboard(
      avalonHelpDetails({
        surface: isElectron ? "desktop" : "web",
        appVersion: APP_VERSION,
        appCommit: String(import.meta.env.VITE_AVALON_BUILD_COMMIT ?? ""),
        help,
        access,
        status: AsyncResult.isSuccess(statusRead) ? statusRead.value : null,
      }),
    );
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m(AVALON_HELP_COPY.title)}</DialogTitle>
          <DialogDescription>
            {m(contact === null ? AVALON_HELP_COPY.noContact : AVALON_HELP_COPY.withContact)}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col items-start gap-2">
            {contact === null ? null : (
              <>
                {contact.email === null || contact.mailto === null ? null : isElectron ? (
                  // The desktop shell opens web links only, so the address is there to copy.
                  <p className="flex items-center gap-2 text-sm select-text">
                    <MailIcon className="size-4 text-muted-foreground" aria-hidden />
                    {contact.email}
                  </p>
                ) : (
                  <Button
                    variant="link"
                    className="h-auto px-0"
                    render={<a href={contact.mailto} />}
                  >
                    <MailIcon />
                    {contact.email}
                  </Button>
                )}
                {contact.url === null ? null : (
                  <Button
                    variant="link"
                    className="h-auto px-0"
                    render={<a href={contact.url} target="_blank" rel="noreferrer noopener" />}
                  >
                    <ExternalLinkIcon />
                    {m(AVALON_HELP_COPY.openPage)}
                  </Button>
                )}
              </>
            )}
            <AvalonLegalLinks />
          </div>
        </DialogPanel>
        <DialogFooter>
          {failed ? (
            <p role="alert" className="me-auto self-center text-sm text-destructive-foreground">
              {m(AVALON_HELP_COPY.copyFailed)}
            </p>
          ) : null}
          <Button onClick={copy}>
            {isCopied ? <CheckIcon /> : <CopyIcon />}
            {m(isCopied ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copy)}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
