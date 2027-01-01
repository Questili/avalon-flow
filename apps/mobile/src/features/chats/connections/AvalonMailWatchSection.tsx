import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { avalonMailWatch } from "@t3tools/client-runtime/avalon/avalonMailWatch";
import { avalonMyMailboxes } from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonMyMailbox } from "@t3tools/contracts/avalonConnections";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { avalonClient } from "../state/avalonClient";
import { avalonScheduled } from "../state/avalonScheduled";
import { useAvalonOpenAgentChat } from "../state/useAvalonOpenChat";
import type { AvalonConnectionsTarget } from "./avalonConnectionTarget";

/** Under someone's own mail: that an agent can tell them of new mail, or what they asked to hear. */
export function AvalonMailWatchSection(props: {
  readonly target: AvalonConnectionsTarget;
  readonly view: AvalonMyMailbox;
}) {
  const { environmentId, orgId } = props.target;
  const m = useMessages();
  const navigation = useNavigation();
  const openAgentChat = useAvalonOpenAgentChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const listed = useAtomValue(
    avalonScheduled.list({ environmentId, input: { orgId, scope: "mine" } }),
  );
  const watch = avalonMailWatch(
    {
      view: props.view,
      mailboxes: avalonMyMailboxes(props.view),
      leads: Option.getOrNull(AsyncResult.value(leads)),
      scheduled: Option.getOrNull(AsyncResult.value(listed))?.items ?? null,
    },
    m,
  );
  if (watch === null) return null;
  const { opens } = watch;
  const open = async () => {
    if (opens === "scheduled")
      return navigation.navigate("AvalonScheduled", { environmentId, orgId });
    setBusy(true);
    setProblem(await openAgentChat(environmentId, orgId, opens.agentId, opens.draft));
    setBusy(false);
  };
  return (
    <>
      {problem === null ? null : <Notice tone="danger" message={problem} />}
      <ListSection title={watch.title} footer={watch.detail}>
        <ListActionRow
          tone="accent"
          label={watch.action}
          loading={busy}
          onPress={() => void open()}
        />
      </ListSection>
    </>
  );
}
