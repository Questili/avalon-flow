import { useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import {
  AVALON_SECTION_SWITCHES,
  AVALON_SECTIONS_PAGE,
  AVALON_SWITCHABLE_SECTIONS,
  avalonSectionHeldOffLine,
  avalonSectionName,
  avalonSectionNamed,
  avalonSectionNameProblem,
  avalonSectionNamePreview,
  avalonSectionNoun,
  avalonSectionOn,
  avalonSectionRenamed,
  type AvalonSectionChange,
  type AvalonSwitchableSection,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonFailureText, avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SET_UP, avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AVALON_SET_UP_MESSAGE_PREFIX, type AvalonShell } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Fragment, useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { Notice } from "../../../components/ui/Notice";
import { RowPressable } from "../../../components/ui/RowPressable";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonClient } from "../state/avalonClient";
import { deliverAvalonOutbox, avalonOutbox } from "../state/avalonOutboxDelivery";
import { useAvalonOpenChat } from "../state/useAvalonOpenChat";
import {
  useAvalonSectionCanSet,
  useAvalonSectionSet,
  useAvalonShell,
} from "../state/useAvalonShell";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonWorkLoading, AvalonWorkTextField } from "./AvalonWorkPieces";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import {
  useAvalonHeldShell,
  type AvalonHeldShell,
} from "@t3tools/client-runtime/avalon/react/avalonShellHooks";

function useHeldShell(target: AvalonWorkTarget) {
  return useAvalonHeldShell(useAvalonShell(target.environmentId), useAvalonSectionSet(target));
}

/** One section's switch, with its failure said above it, in place, until the next change. */
function AvalonSectionRow(props: {
  readonly id: AvalonSwitchableSection;
  readonly held: AvalonHeldShell;
  readonly shell: AvalonShell;
}) {
  const m = useMessages();
  const words = AVALON_SECTION_SWITCHES[props.id];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const heldOff = avalonSectionHeldOffLine(props.shell, props.id);
  const detail = avalonSectionNamed(props.shell, heldOff ?? m(words.detail));
  const send = async (change: AvalonSectionChange) => {
    setBusy(true);
    setProblem(null);
    setProblem(await props.held.change(props.shell, change));
    setBusy(false);
  };
  return (
    <>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListToggleRow
        label={avalonSectionName(props.shell, props.id)}
        description={detail}
        // Held off by another section: the line says which; nothing to send from here.
        disabled={busy || heldOff !== null}
        labelWholeWords
        value={avalonSectionOn(props.shell, props.id)}
        onValueChange={(next) => void send({ id: props.id, on: next })}
      />
    </>
  );
}

/** Clients' own name in one row; Rename opens the form, with the way back to Avalon's. */
function AvalonSectionRename(props: {
  readonly held: AvalonHeldShell;
  readonly shell: AvalonShell;
}) {
  const words = AVALON_SECTIONS_PAGE.rename;
  const renamed = avalonSectionRenamed(props.shell);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(renamed ? avalonSectionName(props.shell, "clients") : "");
  const [noun, setNoun] = useState(renamed ? avalonSectionNoun(props.shell, "clients") : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const notReady = avalonSectionNameProblem(name, noun);
  const preview = avalonSectionNamePreview(name, noun, useMessages());
  const save = async (plural: string, one: string) => {
    setBusy(true);
    setProblem(null);
    const failed = await props.held.change(props.shell, { id: "clients", name: plural, noun: one });
    setBusy(false);
    setProblem(failed);
  };
  if (!editing)
    return (
      <ListSection>
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={`${words.rename}: ${avalonSectionName(props.shell, "clients")}`}
          onPress={() => {
            setName(renamed ? avalonSectionName(props.shell, "clients") : "");
            setNoun(renamed ? avalonSectionNoun(props.shell, "clients") : "");
            setProblem(null);
            setEditing(true);
          }}
          className="bg-grouped-card"
        >
          <ListRowLayout
            label={words.title}
            description={avalonSectionName(props.shell, "clients")}
            accessory={
              <SymbolView
                name="pencil"
                size={16}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            }
          />
        </RowPressable>
      </ListSection>
    );
  return (
    <ListSection title={words.title} footer={words.detail}>
      <View className="gap-3 p-3">
        {problem === null ? null : <Notice message={problem} tone="danger" />}
        <AvalonWorkTextField
          label={words.name}
          value={name}
          placeholder={words.namePlaceholder}
          maxLength={40}
          disabled={busy}
          autoFocus
          onChangeText={setName}
        />
        <AvalonWorkTextField
          label={words.noun}
          value={noun}
          placeholder={words.nounPlaceholder}
          maxLength={40}
          disabled={busy}
          onChangeText={setNoun}
        />
        {preview === null ? null : (
          <Text
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className="text-foreground-muted"
          >
            {preview}
          </Text>
        )}
        {notReady === null || name.trim() === "" ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {notReady}
          </Text>
        )}
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={words.save}
            size="compact"
            loading={busy}
            disabled={busy || name.trim() === "" || notReady !== null}
            onPress={() => save(name, noun)}
          />
          {renamed ? (
            <Button
              label={words.backToAvalons}
              size="compact"
              tone="outline"
              disabled={busy}
              onPress={() => save("", "")}
            />
          ) : null}
          <Button
            label={words.cancel}
            size="compact"
            tone="outline"
            disabled={busy}
            onPress={() => setEditing(false)}
          />
        </View>
      </View>
    </ListSection>
  );
}

/** Settings › Spaces on the phone: each space the company can switch, pipeline stages, and Clients' name. */
export function AvalonSectionsSettings(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const m = useMessages();
  const may = useAvalonSectionCanSet(props.environmentId);
  const held = useHeldShell(props);
  // The host sets sections for the owner level only; anyone else reaching the address sees none.
  if (!may) return null;
  if (held.held === undefined)
    return (
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_SECTIONS_PAGE.olderHost}
      </Text>
    );
  if (held.held === null) return <AvalonWorkLoading label={AVALON_SECTIONS_PAGE.title} />;
  const shell = held.held;
  return (
    <>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(AVALON_SECTIONS_PAGE.intro)}
      </Text>
      <ListSection>
        {AVALON_SWITCHABLE_SECTIONS.map((id) => (
          <Fragment key={id}>
            <AvalonSectionRow id={id} held={held} shell={shell} />
            {id === "deals" ? (
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={m(AVALON_SECTIONS_PAGE.pipelineStages.openLabel)}
                onPress={() => navigation.navigate("AvalonDealStages", props)}
                className="bg-grouped-card"
              >
                <ListRowLayout
                  label={m(AVALON_SECTIONS_PAGE.pipelineStages.title)}
                  description={m(AVALON_SECTIONS_PAGE.pipelineStages.detail)}
                  accessory={
                    <SymbolView
                      name="chevron.right"
                      size={16}
                      tintColorClassName="accent-chevron"
                      type="monochrome"
                      weight="semibold"
                    />
                  }
                />
              </RowPressable>
            ) : null}
          </Fragment>
        ))}
      </ListSection>
      <AvalonSectionRename
        key={`${avalonSectionName(shell, "clients")}/${avalonSectionNoun(shell, "clients")}`}
        held={held}
        shell={shell}
      />
    </>
  );
}

/**
 * "Set up for my kind of company…": sends the owner's own ask to their Chief of staff and opens
 * that chat. Nothing changes here; the Chief of staff proposes each change on its own card.
 */
export function AvalonSetUpRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const leads = useAtomValue(avalonClient.leads({ environmentId, input: { orgId } }));
  const openChat = useAvalonOpenChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = AsyncResult.isSuccess(leads) ? avalonSetUpChief(leads.value.leads) : undefined;
  const ask = async () => {
    if (chief === undefined || chief === null) return;
    setBusy(true);
    setProblem(null);
    const chat = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId: chief.agentId },
    });
    const queued =
      chat._tag === "Success"
        ? await avalonOutbox.enqueue({
            environmentId,
            chatId: chat.value.chatId,
            body: AVALON_SET_UP.ask,
            idPrefix: AVALON_SET_UP_MESSAGE_PREFIX,
          })
        : null;
    setBusy(false);
    if (chat._tag !== "Success") {
      setProblem(
        avalonFailureText(squashAtomCommandFailure(chat), AVALON_SET_UP.failed, undefined, m),
      );
      return;
    }
    if (queued?._tag !== "queued") {
      setProblem(avalonRetryText(AVALON_SET_UP.failed, m));
      return;
    }
    void deliverAvalonOutbox();
    openChat(environmentId, orgId, chat.value.chatId);
  };
  return (
    <>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListSection
        title={AVALON_SET_UP.title}
        footer={chief === null ? AVALON_SET_UP.noChief : AVALON_SET_UP.detail}
      >
        <ListActionRow
          label={AVALON_SET_UP.action}
          loading={busy}
          disabled={chief === undefined || chief === null}
          onPress={() => void ask()}
        />
      </ListSection>
    </>
  );
}
