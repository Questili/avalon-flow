import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import {
  AVALON_AGENT_PAGE,
  avalonInstructionsCount,
  avalonInstructionsDetail,
  avalonInstructionsEmpty,
  avalonInstructionsLabel,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AVALON_AGENT_INSTRUCTIONS_MAX } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { TextInput, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { askAvalonDiscard, useAvalonAskBeforeDiscard } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonClearInstructionsConfirmRequest } from "./state/avalonFormLatch";

/**
 * The signed-in person's own instructions for one agent, on its page for owners and teammates
 * alike. The host reads and writes only the caller's own.
 */
export function AvalonAgentInstructions(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly retired?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const { environmentId, orgId, agentId, name } = props;
  const atom = avalonClient.instructions({ environmentId, input: { orgId, agentId } });
  const result = useAtomValue(atom);
  const loaded = Option.getOrNull(AsyncResult.value(result));
  const canSave = useAtomValue(avalonClient.instructionsSet.permissionAtom(environmentId));
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const body = loaded?.body ?? "";
  useAvalonAskBeforeDiscard(draft !== null && draft.trim() !== body.trim(), undefined, busy);
  const close = () => {
    setDraft(null);
    setProblem(null);
  };
  const length = draft?.trim().length ?? 0;
  const over = length > AVALON_AGENT_INSTRUCTIONS_MAX;

  const write = async (text: string) => {
    setBusy(true);
    const outcome = await runAtomCommand(
      appAtomRegistry,
      avalonClient.instructionsSet,
      { environmentId, input: { orgId, agentId, body: text } },
      { label: "avalon:lead:instructions", reportFailure: false, reportDefect: true },
    );
    setBusy(false);
    if (AsyncResult.isFailure(outcome)) {
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(outcome),
          AVALON_AGENT_PAGE.instructionsFailed,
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

  const confirmClear = () => {
    const request = avalonClearInstructionsConfirmRequest({
      busy,
      title: gt`Clear instructions for ${{ name }}?`,
      message: gt`Your saved instructions for ${{ name }} will be removed.`,
      confirmText: AVALON_AGENT_PAGE.clearInstructions,
      cancelText: AVALON_AGENT_PAGE.cancel,
      onConfirm: () => void write(""),
    });
    if (request !== null) Dialog.confirm(request);
  };

  if (loaded === null && AsyncResult.isFailure(result)) {
    return (
      <ListSection title={AVALON_AGENT_PAGE.instructions}>
        <AvalonLoadFailedRow
          title={gt`Couldn't load your instructions`}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(atom)}
        />
      </ListSection>
    );
  }
  const editable = canSave && props.retired !== true;
  return (
    <ListSection
      title={AVALON_AGENT_PAGE.instructions}
      trailing={
        editable && draft === null && loaded !== null ? (
          <View className="flex-row flex-wrap items-center">
            {body === "" ? null : (
              <Button
                label={AVALON_AGENT_PAGE.clearInstructions}
                tone="text"
                size="compact"
                disabled={busy}
                onPress={confirmClear}
              />
            )}
            <Button
              label={AVALON_AGENT_PAGE.editCharacter}
              tone="text"
              size="compact"
              accessibilityLabel={avalonInstructionsLabel(name)}
              disabled={busy}
              onPress={() => {
                setProblem(null);
                setDraft(body);
              }}
            />
          </View>
        ) : undefined
      }
      footer={avalonInstructionsDetail(name)}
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
          accessibilityLabel={AVALON_AGENT_PAGE.instructionsLoading}
        >
          <AppActivityIndicator />
        </View>
      ) : draft !== null ? (
        <View>
          <TextInput
            multiline
            autoFocus
            accessibilityLabel={avalonInstructionsLabel(name)}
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
              {avalonInstructionsCount(length, AVALON_AGENT_INSTRUCTIONS_MAX)}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={AVALON_AGENT_PAGE.saveInstructions}
                tone="primary"
                size="compact"
                loading={busy}
                disabled={busy || over}
                onPress={() => void write(draft)}
              />
              <Button
                label={AVALON_AGENT_PAGE.cancel}
                tone="secondary"
                size="compact"
                disabled={busy}
                onPress={() => (draft.trim() === body.trim() ? close() : askAvalonDiscard(close))}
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
          {body === "" ? avalonInstructionsEmpty(name) : body}
        </Text>
      )}
    </ListSection>
  );
}
