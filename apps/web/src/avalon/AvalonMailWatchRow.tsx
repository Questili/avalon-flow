import { useAtomValue } from "@effect/atom-react";
import { avalonMailWatch } from "@t3tools/client-runtime/avalon/avalonMailWatch";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonMyMailbox, AvalonOwnMailbox } from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";
import { useAvalonOpenAgentChat } from "./useAvalonOpenChat";
import { avalonScheduled } from "./useAvalonScheduled";

/** With someone's own mail: that an agent can tell them of new mail, or what they asked to hear. */
export function AvalonMailWatchRow(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly view: AvalonMyMailbox | null;
  readonly mailboxes: ReadonlyArray<AvalonOwnMailbox>;
}) {
  const { environmentId, orgId, view, mailboxes } = props;
  const m = useMessages();
  const navigate = useNavigate();
  const openAgentChat = useAvalonOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const listed = useAtomValue(
    avalonScheduled.list({ environmentId, input: { orgId, scope: "mine" } }),
  );
  const watch = avalonMailWatch(
    {
      view,
      mailboxes,
      leads: Option.getOrNull(AsyncResult.value(leads)),
      scheduled: Option.getOrNull(AsyncResult.value(listed))?.items ?? null,
    },
    m,
  );
  if (watch === null) return null;
  const { opens } = watch;
  const open = async () => {
    if (opens === "scheduled")
      return navigate({
        to: "/avalon/$environmentId/$orgId/scheduled",
        params: { environmentId, orgId },
      });
    setBusy(true);
    const problem = await openAgentChat(environmentId, orgId, opens.agentId, opens.draft);
    setBusy(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  return (
    <AvalonSettingsRow
      title={watch.title}
      wrap
      detail={watch.detail}
      control={
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()}>
          {watch.action}
        </Button>
      }
    />
  );
}
