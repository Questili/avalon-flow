import { useAtomValue } from "@effect/atom-react";
import { avalonMyMailboxes } from "@t3tools/client-runtime/avalon/avalonConnections";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { Button } from "../../components/ui/button";
import { avalonClient } from "../avalonClient";
import { AvalonMyMailbox } from "../AvalonMyMailbox";
import type { AvalonWorkTarget } from "../useAvalonWork";

/** A person's own mailbox, connected right where it is needed. */
export function EngineConnectMailbox(props: AvalonWorkTarget & { readonly onDone: () => void }) {
  const { environmentId, orgId } = props;
  const gt = useGT();
  const m = useMessages();
  const mine = useAtomValue(avalonClient.myMailbox({ environmentId, input: { orgId } }));
  const view = Option.getOrNull(AsyncResult.value(mine));
  const isConnected = view !== null && avalonMyMailboxes(view).length > 0;
  const back = useEffectEvent(props.onDone);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in ends in another window, and what they came for goes on here
  useEffect(() => {
    if (isConnected) back();
  }, [isConnected]);
  return (
    <div className="flex flex-col gap-5" data-engine-connect-mailbox>
      <Button size="sm" variant="ghost" className="self-start" onClick={props.onDone}>
        <ArrowLeftIcon />
        {gt`Back`}
      </Button>
      <AvalonMyMailbox
        environmentId={environmentId}
        orgId={orgId}
        title={m(AVALON_ENGINE_MAIL_COPY.connectMailbox)}
        purpose={m(AVALON_ENGINE_MAIL_COPY.connectMailboxDetail)}
      />
    </div>
  );
}
