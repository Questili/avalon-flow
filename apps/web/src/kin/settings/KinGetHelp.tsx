import { useAtomValue } from "@effect/atom-react";
import { kinAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_HELP_COPY, kinHelpContact, kinHelpDetails } from "@t3tools/client-runtime/kin/kinHelp";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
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
import { kinClient } from "../kinClient";
import { KinLegalLinks } from "../KinLegalLinks";
import type { KinSettingsTarget } from "./kinSettingsTarget";

const noStatus: ReturnType<typeof kinClient.hostStatusList> = Atom.make(AsyncResult.initial());
const noHelp: ReturnType<typeof kinClient.appHelp> = Atom.make(AsyncResult.initial());
const noAccess: ReturnType<typeof kinAccessAtom> = Atom.make(null);

/** Settings' Get help row, for everyone signed in: the host's support contact and Copy details. */
export function KinGetHelp(props: { readonly target: KinSettingsTarget | null }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton onClick={() => setOpen(true)}>
          <LifeBuoyIcon />
          <span className="truncate">{m(KIN_HELP_COPY.title)}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {open ? <KinGetHelpDialog target={props.target} onClose={() => setOpen(false)} /> : null}
    </SidebarMenu>
  );
}

export function KinGetHelpPanel(props: { readonly target: KinSettingsTarget | null }) {
  const m = useMessages();
  const environmentId = props.target?.environmentId ?? null;
  const helpRead = useAtomValue(
    environmentId === null ? noHelp : kinClient.appHelp({ environmentId, input: {} }),
  );
  const help = AsyncResult.isSuccess(helpRead) ? helpRead.value : null;
  const access = useAtomValue(
    environmentId === null ? noAccess : kinAccessAtom(connectionAtomRuntime, environmentId),
  );
  // Only the owner and co-owners read the host's status, as Settings' attention dot does.
  const statusAllowed = useAtomValue(kinClient.hostStatusRead.permissionAtom(environmentId));
  const statusRead = useAtomValue(
    !statusAllowed || props.target === null
      ? noStatus
      : kinClient.hostStatusList({
          environmentId: props.target.environmentId,
          input: { orgId: props.target.orgId },
        }),
  );
  const contact = kinHelpContact(help);
  const [failed, setFailed] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onCopy: () => setFailed(false),
    onError: () => setFailed(true),
  });
  const copy = () =>
    copyToClipboard(
      kinHelpDetails({
        surface: isElectron ? "desktop" : "web",
        appVersion: APP_VERSION,
        appCommit: String(import.meta.env.VITE_KIN_BUILD_COMMIT ?? ""),
        help,
        access,
        status: AsyncResult.isSuccess(statusRead) ? statusRead.value : null,
      }),
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-pretty text-sm text-muted-foreground">
        {m(contact === null ? KIN_HELP_COPY.noContact : KIN_HELP_COPY.withContact)}
      </p>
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
              <Button variant="link" className="h-auto px-0" render={<a href={contact.mailto} />}>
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
                {m(KIN_HELP_COPY.openPage)}
              </Button>
            )}
          </>
        )}
        <KinLegalLinks />
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button size="sm" variant="outline" onClick={copy}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {m(isCopied ? KIN_HELP_COPY.copied : KIN_HELP_COPY.copy)}
        </Button>
        {failed ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {m(KIN_HELP_COPY.copyFailed)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function KinGetHelpDialog(props: {
  readonly target: KinSettingsTarget | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{m(KIN_HELP_COPY.title)}</DialogTitle>
          <DialogDescription>{m(KIN_HELP_COPY.noContact)}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <KinGetHelpPanel target={props.target} />
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            {gt`Close`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
