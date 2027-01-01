import { useMessages } from "gt-react-native";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonAgentChange } from "@t3tools/contracts/avalonLead";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_AGENT_CHANGES,
  avalonAgentChangeLine,
  avalonAgentChangeOffer,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkDirectory } from "./state/useAvalonWork";
import { cn } from "../../lib/cn";
import { useAvalonTextStacks } from "./components/avalonTextGrows";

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
  const stacks = useAvalonTextStacks();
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
    else navigation.navigate("AvalonRecordLanding", { ...base, key: change.key });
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
                <View className={cn("px-4 pb-3", stacks ? "gap-2" : "flex-row items-center gap-3")}>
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
      {canUndo && props.changed.some((change) => change.undo) ? (
        <View className="border-t border-border-subtle px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_AGENT_CHANGES.detail}
          </Text>
        </View>
      ) : null}
    </>
  );
}
