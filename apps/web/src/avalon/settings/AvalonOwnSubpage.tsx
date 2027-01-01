import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CONNECTIONS_COPY,
  AVALON_MY_MAILBOX_COPY,
  avalonMyMailboxes,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import type { ReactNode } from "react";

import { avalonClient } from "../avalonClient";
import { AvalonOwnMailboxPage } from "../AvalonMyMailbox";
import { AvalonOwnConnectionPage } from "../AvalonOwnConnections";
import { AvalonSettingsSubpage } from "./AvalonSettingsSubpage";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** One of the reader's own mailboxes or connections at its own address; `otherwise` once it is gone. */
export function AvalonOwnSubpage(props: {
  readonly target: AvalonSettingsTarget;
  readonly id: string;
  readonly onBack: () => void;
  readonly otherwise: ReactNode;
}) {
  const m = useMessages();
  const { target, id, onBack } = props;
  const view = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        avalonClient.myMailbox({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        }),
      ),
    ),
  );
  const mailbox =
    view === null ? undefined : avalonMyMailboxes(view).find((one) => one.connectionId === id);
  const connection = view?.keyConnections?.find((one) => one.connectionId === id);
  const backTo = m(AVALON_CONNECTIONS_COPY.title);
  if (mailbox !== undefined)
    return (
      <AvalonSettingsSubpage
        title={mailbox.account ?? m(AVALON_MY_MAILBOX_COPY.title)}
        backTo={backTo}
        onBack={onBack}
      >
        <AvalonOwnMailboxPage {...target} mailbox={mailbox} onGone={onBack} />
      </AvalonSettingsSubpage>
    );
  if (connection !== undefined)
    return (
      <AvalonSettingsSubpage title={connection.label} backTo={backTo} onBack={onBack}>
        <AvalonOwnConnectionPage
          key={connection.connectionId}
          {...target}
          connection={connection}
          onRemoved={onBack}
        />
      </AvalonSettingsSubpage>
    );
  return props.otherwise;
}
