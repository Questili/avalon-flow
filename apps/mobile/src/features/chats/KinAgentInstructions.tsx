import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react-native";
import {
  KIN_AGENT_PAGE,
  kinInstructionsCount,
  kinInstructionsDetail,
  kinInstructionsEmpty,
  kinInstructionsLabel,
} from "@t3tools/client-runtime/kin/kinAgentPage";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  KIN_AGENT_INSTRUCTIONS_MAX,
  type EnvironmentId,
  type KinAgentId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useKinAskBeforeDiscard } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";

/**
 * The signed-in person's own instructions for one agent, on its page for owners and teammates
 * alike. The host reads and writes only the caller's own.
 */
export function KinAgentInstructions(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly name: string;
  readonly retired?: boolean;
}) {
  const m = useMessages();
  const { environmentId, orgId, agentId, name } = props;
  const atom = kinClient.instructions({ environmentId, input: { orgId, agentId } });
  const result = useAtomValue(atom);
  const loaded = Option.getOrNull(AsyncResult.value(result));
  const canSave = useAtomValue(kinClient.instructionsSet.permissionAtom(environmentId));
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const body = loaded?.body ?? "";
  useKinAskBeforeDiscard(draft !== null && draft.trim() !== body.trim());
  const length = draft?.trim().length ?? 0;
  const over = length > KIN_AGENT_INSTRUCTIONS_MAX;

  const write = async (text: string) => {
    setBusy(true);
    const outcome = await runAtomCommand(
      appAtomRegistry,
      kinClient.instructionsSet,
      { environmentId, input: { orgId, agentId, body: text } },
      { label: "kin:lead:instructions", reportFailure: false, reportDefect: true },
    );
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(
        kinFailureText(
          squashAtomCommandFailure(outcome),
          KIN_AGENT_PAGE.instructionsFailed,
          undefined,
          m,
        ),
      );
      return;
    }
    setProblem(null);
    setDraft(null);
    appAtomRegistry.refresh(atom);
  };

  if (loaded === null && AsyncResult.isFailure(result)) return null;
  const editable = canSave && props.retired !== true;
  return (
    <ListSection
      title={KIN_AGENT_PAGE.instructions}
      trailing={
        editable && draft === null && loaded !== null ? (
          <View className="flex-row items-center">
            {body === "" ? null : (
              <Button
                label={KIN_AGENT_PAGE.clearInstructions}
                tone="text"
                size="compact"
                disabled={busy}
                onPress={() => void write("")}
              />
            )}
            <Button
              label={KIN_AGENT_PAGE.editCharacter}
              tone="text"
              size="compact"
              accessibilityLabel={kinInstructionsLabel(name)}
              disabled={busy}
              onPress={() => {
                setProblem(null);
                setDraft(body);
              }}
            />
          </View>
        ) : undefined
      }
      footer={kinInstructionsDetail(name)}
    >
      {problem === null ? null : (
        <View className="px-4 pt-3">
          <ErrorBanner message={problem} />
        </View>
      )}
      {loaded === null ? (
        <View
          className="items-center py-4"
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={KIN_AGENT_PAGE.instructionsLoading}
        >
          <AppActivityIndicator />
        </View>
      ) : draft !== null ? (
        <View>
          <TextInput
            multiline
            autoFocus
            accessibilityLabel={kinInstructionsLabel(name)}
            value={draft}
            editable={!busy}
            onChangeText={setDraft}
            textAlignVertical="top"
            className="min-h-32 px-4 py-3 font-sans text-base leading-normal text-foreground"
          />
          <View className="gap-3 border-t border-border-subtle px-4 py-3">
            <Text
              textRole="footnote"
              className={cn(over ? "text-danger-foreground" : "text-foreground-muted")}
            >
              {kinInstructionsCount(length, KIN_AGENT_INSTRUCTIONS_MAX)}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={KIN_AGENT_PAGE.saveInstructions}
                tone="primary"
                size="compact"
                loading={busy}
                disabled={busy || over}
                onPress={() => void write(draft)}
              />
              <Button
                label={KIN_AGENT_PAGE.cancel}
                tone="secondary"
                size="compact"
                disabled={busy}
                onPress={() => {
                  setDraft(null);
                  setProblem(null);
                }}
              />
            </View>
          </View>
        </View>
      ) : (
        <Text
          textRole="body"
          selectable
          className={cn("px-4 py-3", body === "" ? "text-foreground-muted" : "text-foreground")}
        >
          {body === "" ? kinInstructionsEmpty(name) : body}
        </Text>
      )}
    </ListSection>
  );
}
