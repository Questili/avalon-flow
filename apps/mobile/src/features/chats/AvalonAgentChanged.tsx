import { useMessages } from "gt-react-native";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import { formatAvalonWhen } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_AGENT_CHANGES,
  avalonAgentChangeLine,
  avalonAgentChangeOffer,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  AvalonAgentChange,
  AvalonAgentId,
  AvalonOrgId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkDirectory } from "./state/useAvalonWork";

/**
 * The agent's last changes to records, read from `avalon_record_changes`, each with its way back: rows
 * for the agent page's "Changed lately" fold.
 */
export function AvalonAgentChanged(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly changed: ReadonlyArray<AvalonAgentChange>;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const undo = useAtomCommand(avalonClient.agentUndoChange, { reportFailure: false });
  const canUndo = useAtomValue(avalonClient.agentUndoChange.permissionAtom(environmentId));
  const directory = useAvalonWorkDirectory({ environmentId, orgId }, true).names;
  const names = new Map([...directory.people, ...directory.agents]);
  const [busy, setBusy] = useState<number | null>(null);
  const [said, setSaid] = useState<{
    readonly seq: number;
    readonly text: string;
    readonly ok: boolean;
  } | null>(null);
  const open = (change: AvalonAgentChange) => {
    const base = { environmentId, orgId };
    if (change.registerId === "docs")
      navigation.navigate("AvalonDoc", { ...base, doc: change.key });
    else if (change.registerId === "clients")
      navigation.navigate("AvalonClient", { ...base, party: change.key });
    else if (change.registerId === "projects")
      navigation.navigate("AvalonProject", { ...base, project: change.key });
    else if (avalonIsDealKey(change.key))
      navigation.navigate("AvalonDeal", { ...base, deal: change.key });
    else navigation.navigate("AvalonWorkItem", { ...base, task: change.key });
  };
  const run = async (seq: number, done: string) => {
    setBusy(seq);
    const outcome = await undo({ environmentId, input: { orgId, agentId: props.agentId, seq } });
    setBusy(null);
    const ok = !AsyncResult.isFailure(outcome);
    setSaid({
      seq,
      ok,
      text: ok
        ? done
        : avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_CHANGES.failed,
            undefined,
            m,
          ),
    });
    props.onChanged();
  };
  return (
    <>
      {props.changed.length === 0 ? (
        <View className="border-t border-border-subtle px-4 py-3">
          <Text textRole="body" className="text-foreground-muted">
            {AVALON_AGENT_CHANGES.none}
          </Text>
        </View>
      ) : (
        props.changed.map((change) => {
          const offer = avalonAgentChangeOffer(change, said?.seq === change.seq && said.ok);
          return (
            <View key={change.seq} className="border-t border-border-subtle">
              <ListRow
                label={avalonAgentChangeLine(change, names, undefined, directory.zone)}
                description={formatAvalonWhen(new Date(change.at), "dateTime")}
                onPress={() => open(change)}
              />
              {offer.kind === "undo" && canUndo ? (
                <View className="flex-row items-center gap-3 px-4 pb-3">
                  <Button
                    tone="outline"
                    size="compact"
                    label={
                      busy === change.seq ? AVALON_AGENT_CHANGES.undoing : AVALON_AGENT_CHANGES.undo
                    }
                    loading={busy === change.seq}
                    disabled={busy !== null}
                    onPress={() => void run(change.seq, offer.done)}
                  />
                  {said?.seq === change.seq ? (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {said.text}
                    </Text>
                  ) : null}
                </View>
              ) : offer.kind !== "undo" && offer.kind !== "none" ? (
                <View className="px-4 pb-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {offer.text}
                  </Text>
                </View>
              ) : said?.seq === change.seq ? (
                <View className="px-4 pb-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {said.text}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })
      )}
      <View className="border-t border-border-subtle px-4 py-3">
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_AGENT_CHANGES.detail}
        </Text>
      </View>
    </>
  );
}
