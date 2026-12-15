import { useMessages } from "gt-react-native";
import {
  KIN_LIST_SECTIONS,
  KIN_SECTION_SWITCHES,
  KIN_SECTIONS_PAGE,
  KIN_SWITCHABLE_SECTIONS,
  kinSectionHeldOffLine,
  kinSectionName,
  kinSectionNamed,
  kinSectionNameProblem,
  kinSectionNamePreview,
  kinSectionNoun,
  kinSectionOn,
  kinSectionRenamed,
  kinListCanBeSection,
  kinListSectionId,
  kinListSections,
  type KinSectionChange,
  type KinSwitchableSection,
} from "@t3tools/client-runtime/kin/kinShell";
import { kinFailureText, kinRetryText } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinListName } from "@t3tools/client-runtime/kin/kinLists";
import { kinHeldFollowUps, kinHeldFollowUpsLine } from "@t3tools/client-runtime/kin/kinWatches";
import { KIN_SET_UP, kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { KIN_SET_UP_MESSAGE_PREFIX, type KinShell } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { Notice } from "../../../components/ui/Notice";
import { RowPressable } from "../../../components/ui/RowPressable";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinClient } from "../state/kinClient";
import { deliverKinOutbox, kinOutbox } from "../state/kinOutboxDelivery";
import { useKinOpenChat } from "../state/useKinOpenChat";
import { kinListsOf, useKinLists } from "../state/useKinMoney";
import { useKinSectionCanSet, useKinSectionSet, useKinShell } from "../state/useKinShell";
import type { KinWorkTarget } from "../state/useKinWork";
import { KinFoldSection, KinWorkLoading, KinWorkTextField } from "./KinWorkPieces";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import {
  kinFollowUpsAtom,
  useKinHeldShell,
  type KinHeldShell,
} from "@t3tools/client-runtime/kin/react/kinShellHooks";

function useHeldShell(target: KinWorkTarget) {
  return useKinHeldShell(useKinShell(target.environmentId), useKinSectionSet(target), () =>
    appAtomRegistry.refresh(kinFollowUpsAtom(kinClient, target)),
  );
}

/** One section's switch, with its failure said above it, in place, until the next change. */
function KinSectionRow(props: {
  readonly id: KinSwitchableSection;
  readonly held: KinHeldShell;
  readonly shell: KinShell;
  readonly waiting?: string;
}) {
  const m = useMessages();
  const words = KIN_SECTION_SWITCHES[props.id];
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const heldOff = kinSectionHeldOffLine(props.shell, props.id);
  const detail = kinSectionNamed(props.shell, heldOff ?? m(words.detail));
  const send = async (change: KinSectionChange) => {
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
        label={kinSectionName(props.shell, props.id)}
        description={props.waiting === undefined ? detail : `${detail} ${props.waiting}`}
        // Held off by another section: the line says which; nothing to send from here.
        disabled={busy || heldOff !== null}
        labelWholeWords
        value={kinSectionOn(props.shell, props.id)}
        onValueChange={(next) => void send({ id: props.id, on: next })}
      />
    </>
  );
}

/** Clients' own name in one row; Rename opens the form, with the way back to Kin's. */
function KinSectionRename(props: { readonly held: KinHeldShell; readonly shell: KinShell }) {
  const words = KIN_SECTIONS_PAGE.rename;
  const renamed = kinSectionRenamed(props.shell);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(renamed ? kinSectionName(props.shell, "clients") : "");
  const [noun, setNoun] = useState(renamed ? kinSectionNoun(props.shell, "clients") : "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const notReady = kinSectionNameProblem(name, noun);
  const preview = kinSectionNamePreview(name, noun, useMessages());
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
          accessibilityLabel={`${words.rename}: ${kinSectionName(props.shell, "clients")}`}
          onPress={() => {
            setName(renamed ? kinSectionName(props.shell, "clients") : "");
            setNoun(renamed ? kinSectionNoun(props.shell, "clients") : "");
            setProblem(null);
            setEditing(true);
          }}
          className="bg-grouped-card"
        >
          <ListRowLayout
            label={words.title}
            description={kinSectionName(props.shell, "clients")}
            accessory={
              <Text textRole="body" className="text-primary-text">
                {words.rename}
              </Text>
            }
          />
        </RowPressable>
      </ListSection>
    );
  return (
    <ListSection title={words.title} footer={words.detail}>
      <View className="gap-3 p-3">
        {problem === null ? null : <Notice message={problem} tone="danger" />}
        <KinWorkTextField
          label={words.name}
          value={name}
          placeholder={words.namePlaceholder}
          maxLength={40}
          disabled={busy}
          autoFocus
          onChangeText={setName}
        />
        <KinWorkTextField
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
              label={words.backToKins}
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

/** Settings › Sections on the phone: each section the company can switch, and Clients' name. */
export function KinSectionsSettings(props: KinWorkTarget) {
  const m = useMessages();
  const may = useKinSectionCanSet(props.environmentId);
  const held = useHeldShell(props);
  // A failed read says nothing extra; the switches still work.
  const waiting = kinHeldFollowUps(
    Option.getOrNull(AsyncResult.value(useAtomValue(kinFollowUpsAtom(kinClient, props))))
      ?.followUps ?? [],
  );
  // The host sets sections for the owner level only; anyone else reaching the address sees none.
  if (!may) return null;
  if (held.held === undefined)
    return (
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {KIN_SECTIONS_PAGE.olderHost}
      </Text>
    );
  if (held.held === null) return <KinWorkLoading label={KIN_SECTIONS_PAGE.title} />;
  const shell = held.held;
  return (
    <>
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {m(KIN_SECTIONS_PAGE.intro)}
      </Text>
      <ListSection>
        {KIN_SWITCHABLE_SECTIONS.map((id) => {
          const line = kinSectionOn(shell, id) ? null : kinHeldFollowUpsLine(waiting[id]);
          return (
            <KinSectionRow
              key={id}
              id={id}
              held={held}
              shell={shell}
              {...(line === null ? {} : { waiting: line })}
            />
          );
        })}
      </ListSection>
      <KinSectionRename
        key={`${kinSectionName(shell, "clients")}/${kinSectionNoun(shell, "clients")}`}
        held={held}
        shell={shell}
      />
      <KinListSectionsSettings {...props} held={held} shell={shell} />
      <KinSetUpRow {...props} />
    </>
  );
}

/**
 * "Set up for my kind of company…": sends the owner's own ask to their Chief of staff and opens
 * that chat. Nothing changes here; the Chief of staff proposes each change on its own card.
 */
function KinSetUpRow(props: KinWorkTarget) {
  const m = useMessages();
  const { environmentId, orgId } = props;
  const leads = useAtomValue(kinClient.leads({ environmentId, input: { orgId } }));
  const openChat = useKinOpenChat();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const chief = AsyncResult.isSuccess(leads) ? kinSetUpChief(leads.value.leads) : undefined;
  const ask = async () => {
    if (chief === undefined || chief === null) return;
    setBusy(true);
    setProblem(null);
    const chat = await runKinCommand(appAtomRegistry, kinClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId: chief.agentId },
    });
    const queued =
      chat._tag === "Success"
        ? await kinOutbox.enqueue({
            environmentId,
            chatId: chat.value.chatId,
            body: KIN_SET_UP.ask,
            idPrefix: KIN_SET_UP_MESSAGE_PREFIX,
          })
        : null;
    setBusy(false);
    if (chat._tag !== "Success") {
      setProblem(kinFailureText(squashAtomCommandFailure(chat), KIN_SET_UP.failed, undefined, m));
      return;
    }
    if (queued?._tag !== "queued") {
      setProblem(kinRetryText(KIN_SET_UP.failed, m));
      return;
    }
    void deliverKinOutbox();
    openChat(environmentId, orgId, chat.value.chatId);
  };
  return (
    <>
      {problem === null ? null : (
        <Notice message={problem} tone="danger" onDismiss={() => setProblem(null)} />
      )}
      <ListSection
        title={KIN_SET_UP.title}
        footer={chief === null ? KIN_SET_UP.noChief : KIN_SET_UP.detail}
      >
        <ListActionRow
          label={KIN_SET_UP.action}
          loading={busy}
          disabled={chief === undefined || chief === null}
          onPress={() => void ask()}
        />
      </ListSection>
    </>
  );
}

function KinListSectionsSettings(
  props: KinWorkTarget & { readonly held: KinHeldShell; readonly shell: KinShell },
) {
  const lists = useKinLists(props, { enabled: true });
  const defs = kinListsOf(lists);
  const sections = kinListSections(props.shell);
  const shown = new Set(sections.map((section) => section.list));
  const offered = defs.filter((def) => kinListCanBeSection(def) && !shown.has(def.list));
  const name = (list: string) => kinListName(list, defs);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (change: KinSectionChange) => {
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
      {sections.length === 0 ? null : (
        <>
          <ListSection title={KIN_LIST_SECTIONS.title}>
            {sections.map((section) => (
              <ListToggleRow
                key={section.id}
                label={name(section.list)}
                disabled={busy}
                value={section.on}
                onValueChange={(on) => void send({ id: section.id, on })}
              />
            ))}
          </ListSection>
          <KinFoldSection
            title={KIN_LIST_SECTIONS.removeOnPhone}
            summary={KIN_LIST_SECTIONS.removeDetail}
          >
            {sections.map((section) => (
              <ListActionRow
                key={section.id}
                label={name(section.list)}
                accessibilityLabel={`${KIN_LIST_SECTIONS.removeOnPhone}: ${name(section.list)}`}
                tone="danger"
                disabled={busy}
                onPress={() => void send({ id: section.id, remove: true })}
              />
            ))}
          </KinFoldSection>
        </>
      )}
      {offered.length === 0 ? null : (
        <KinFoldSection title={KIN_LIST_SECTIONS.add} summary={null}>
          {offered.map((def) => (
            <ListActionRow
              key={def.list}
              label={def.name}
              accessibilityLabel={`${KIN_LIST_SECTIONS.add}: ${def.name}`}
              disabled={busy}
              onPress={() => void send({ id: kinListSectionId(def.list), on: true })}
            />
          ))}
        </KinFoldSection>
      )}
    </>
  );
}
