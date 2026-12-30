import { useAtomValue } from "@effect/atom-react";
import { avalonAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  AVALON_HELP_COPY,
  avalonHelpContact,
  avalonHelpDetails,
} from "@t3tools/client-runtime/avalon/avalonHelp";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon, MailIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { APP_VERSION } from "../../branding";
import { connectionAtomRuntime } from "../../connection/runtime";
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { avalonClient } from "../avalonClient";
import { AvalonLegalLinks } from "../AvalonLegalLinks";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

const noStatus: ReturnType<typeof avalonClient.hostStatusList> = Atom.make(AsyncResult.initial());
const noHelp: ReturnType<typeof avalonClient.appHelp> = Atom.make(AsyncResult.initial());
const noAccess: ReturnType<typeof avalonAccessAtom> = Atom.make(null);

export function AvalonGetHelpPanel(props: { readonly target: AvalonSettingsTarget | null }) {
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
        surface: hasDesktopWindowChrome ? "desktop" : "web",
        appVersion: APP_VERSION,
        appCommit: String(import.meta.env.VITE_AVALON_BUILD_COMMIT ?? ""),
        help,
        access,
        status: AsyncResult.isSuccess(statusRead) ? statusRead.value : null,
      }),
    );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-pretty text-sm text-muted-foreground">
        {m(contact === null ? AVALON_HELP_COPY.noContact : AVALON_HELP_COPY.withContact)}
      </p>
      <div className="flex flex-col items-start gap-2">
        {contact === null ? null : (
          <>
            {contact.email === null || contact.mailto === null ? null : hasDesktopWindowChrome ? (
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
                {m(AVALON_HELP_COPY.openPage)}
              </Button>
            )}
          </>
        )}
        <AvalonLegalLinks />
      </div>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button size="sm" variant="outline" onClick={copy}>
          {isCopied ? <CheckIcon /> : <CopyIcon />}
          {m(isCopied ? AVALON_HELP_COPY.copied : AVALON_HELP_COPY.copy)}
        </Button>
        {failed ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {m(AVALON_HELP_COPY.copyFailed)}
          </p>
        ) : null}
      </div>
    </div>
  );
}
