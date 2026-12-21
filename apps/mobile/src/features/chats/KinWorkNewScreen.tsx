import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { TALK, makeKinTaskTalk } from "@t3tools/client-runtime/kin/react/kinTaskTalk";
import { kinHookApp } from "./state/kinHookApp";
import { useKinOpenChat } from "./state/useKinOpenChat";
import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  KIN_WORK_NEW_COPY,
  KIN_WORK_NOTES_MAX,
  kinWorkOnlyOwner,
  KIN_WORK_REPEAT,
  createKinWorkActions,
  kinSameRepeat,
  kinWorkAssignees,
  kinWorkDraftCheck,
  kinWorkDraftFor,
  kinWorkDraftHint,
  kinWorkDraftWords,
  kinWorkTitleCount,
  kinWorkTitleTooLong,
  kinWorkHostClients,
  kinWorkPrincipalKey,
  type KinWorkAssignee,
  type KinWorkDraft,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  KIN_PEOPLE_PICKER,
  kinPeoplePicker,
  kinPeoplePickerLikely,
} from "@t3tools/client-runtime/kin/kinWorkList";
import { KIN_TASK_WITH, kinTaskWithout } from "@t3tools/client-runtime/kin/kinTaskRecord";
import {
  KIN_CLIENTS,
  KIN_SHORT_FORMS,
  kinNewTaskChoices,
  kinShortFormFold,
  kinWorkDraftAnother,
  type KinShortFormField,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import { EnvironmentId, KIN_WORK_ALSO_ON_MAX, KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type ComponentRef, useRef, useState } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import { TextInput, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinAvatar } from "./components/KinAvatar";
import { KinPeoplePicker } from "./components/KinPeoplePicker";
import { useKinTextGrows } from "./components/kinTextGrows";
import { KinDayField } from "./components/KinDayField";
import { KinPageFold } from "./components/KinPageFold";
import { KinWorkPlacePicker } from "./components/KinWorkPlacePicker";
import { KinWorkSideRow } from "./components/KinWorkTaskMenus";
import { kinWorkRefParam, type KinWorkParams } from "./state/kinWorkParams";
import { kinClient } from "./state/kinClient";
import {
  useKinWork,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "./state/useKinWork";
import {
  KinGateView,
  KinWorkAboveKeyboard,
  kinLiftAboveKeyboard,
  useKinWorkLiftWhileTyping,
  KinWorkFieldBox,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "./components/KinWorkPieces";
import { useKinGate } from "./state/useKinHost";
import { useKinSectionNamed, useKinSectionOn } from "./state/useKinShell";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const when = <T,>(on: boolean, field: T): ReadonlyArray<T> => (on ? [field] : []);

/** A short form: what, who and when, the rest under More. Longer is better said to a lead in chat. */
export function KinWorkNewScreen({ route }: StaticScreenProps<KinWorkParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={KIN_WORK_NEW_COPY.title} onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <KinScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Add a task from Work in your Avalon Flow chats."
            />
          </KinScrollView>
        </ScreenContent>
      </View>
    );
  }
  return (
    <KinWorkNewForm
      environmentId={environmentId}
      orgId={orgId}
      start={kinWorkDraftFor({
        party: kinWorkRefParam(route.params.party, route.params.partyName),
        project: kinWorkRefParam(route.params.project, route.params.projectName),
        side:
          route.params.side === "theirs" ? "theirs" : route.params.side === "ours" ? "ours" : null,
        deal: kinWorkRefParam(route.params.deal, route.params.dealName),
      })}
    />
  );
}

function KinWorkNewForm(props: KinWorkTarget & { readonly start: KinWorkDraft }) {
  const named = useKinSectionNamed(props.environmentId);
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const gate = useKinGate(kinClient.workCreate.permissionStateAtom(environmentId), environmentId);
  const allowed = gate === null;
  const { orgs, people, joined, invited, names } = useKinWorkDirectory(target, allowed);
  const create = useAtomCommand(kinClient.workCreate, { reportFailure: false });
  const scroll = useRef<ComponentRef<typeof KinScrollView>>(null);
  // Without React Native's keyboard inset (see the scroll view) the fields under the keyboard
  // need this room to scroll up into view.
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const [aboveKeyboard] = useState(
    () => (node: ComponentRef<typeof View>) => kinLiftAboveKeyboard(scroll.current, node, 0, true),
  );
  const assign = useAtomCommand(kinClient.workAssign, { reportFailure: false });
  const [actions] = useState(() =>
    createKinWorkActions({
      orgId,
      create: (input) => create({ environmentId, input }),
      assign: (input) => assign({ environmentId, input }),
      reread: () => undefined,
    }),
  );
  // One id a task: trying again after a dropped answer never adds a second one.
  const [requestId, setRequestId] = useState(uuidv4);
  const [opened] = useState(() => new Date());
  const [draft, setDraft] = useState<KinWorkDraft>(props.start);
  const [talking, setTalking] = useState(false);
  const m = useMessages();
  // What the sheet holds before anything is typed: the start, or what "Add another" kept.
  const [base, setBase] = useState<KinWorkDraft>(props.start);
  const [added, setAdded] = useState<string | null>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const notesField = useRef<ComponentRef<typeof TextInput>>(null);
  const leave = useKinAskBeforeDiscard(kinFormTyped(base, draft));
  const work = useKinWork(target);
  // An older server has no clients or projects to put a task under, nor a company with Clients off.
  const clientsOn = useKinSectionOn(environmentId, "clients");
  const hostClients =
    kinWorkHostClients(work._tag === "ready" ? work.live.summary : null) && clientsOn;
  const me = useAtomValue(kinAccessMeAtom(connectionAtomRuntime, environmentId));
  const choices = kinNewTaskChoices(useKinWorkChoices(target, allowed && hostClients, true), me);
  const offersClient = choices.clients.length > 0 || draft.party !== null;
  const offersProject = choices.projects.length > 0 || draft.project !== null;
  const words = kinWorkDraftWords(draft);
  const titleCount = kinWorkTitleCount(draft.title);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const grows = useKinTextGrows();
  const assignees = kinWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: null,
  });
  const everyone = [...assignees.people, ...assignees.leads];
  const ownerKey =
    draft.owner === null ? (assignees.people[0]?.key ?? null) : kinWorkPrincipalKey(draft.owner);
  const alsoOn = draft.alsoOn ?? [];
  const selectedKeys = [
    ...(ownerKey === null ? [] : [ownerKey]),
    ...alsoOn.map(kinWorkPrincipalKey).filter((key) => key !== ownerKey),
  ];
  const selectedSet = new Set(selectedKeys);
  const assigneesFull = alsoOn.length >= KIN_WORK_ALSO_ON_MAX;
  const checked = kinWorkDraftCheck(draft);
  const hint = kinWorkDraftHint(draft, names);
  // Five likely people, plus anyone picked outside them; the rest behind "Someone else…".
  const [someoneElse, setSomeoneElse] = useState(false);
  const likely = kinPeoplePickerLikely(
    kinPeoplePicker({ choices: assignees, me: names.me, agentLine: null, query: "" }),
    5,
  );
  const extraPicked = selectedKeys
    .filter((key) => !likely.some((to) => to.key === key))
    .map((key) => everyone.find((to) => to.key === key))
    .filter((to): to is KinWorkAssignee => to !== undefined);
  const chips = [...likely, ...extraPicked];
  const toggleAssignee = (to: KinWorkAssignee) => {
    setDraft((held) => {
      const heldOwnerKey =
        held.owner === null ? (assignees.people[0]?.key ?? null) : kinWorkPrincipalKey(held.owner);
      const heldAlsoOn = held.alsoOn ?? [];
      if (to.key === heldOwnerKey) {
        if (heldAlsoOn.length === 0) return held;
        const [nextOwner, ...rest] = heldAlsoOn;
        if (nextOwner === undefined) return held;
        const nextIsMe =
          names.me !== null && nextOwner._tag === "person" && nextOwner.personId === names.me;
        return {
          ...held,
          owner: nextIsMe ? null : nextOwner,
          alsoOn: rest,
        };
      }
      if (heldAlsoOn.some((who) => kinWorkPrincipalKey(who) === to.key)) {
        return {
          ...held,
          alsoOn: kinTaskWithout({ alsoOn: heldAlsoOn }, to.principal),
        };
      }
      if (heldAlsoOn.length >= KIN_WORK_ALSO_ON_MAX) return held;
      return {
        ...held,
        alsoOn: [...heldAlsoOn, to.principal],
      };
    });
  };

  const fold = kinShortFormFold("task", {
    absent: [
      "with",
      ...when(draft.due === null, "repeat" as const),
      ...when(!hostClients || !offersClient, "client" as const),
      ...when(!hostClients || !offersProject, "project" as const),
    ],
    held: [
      ...when(props.start.party !== null, "client" as const),
      ...when(props.start.project !== null, "project" as const),
    ],
  });

  const save = async (another: boolean) => {
    if (saving || !allowed) return;
    if (!checked.ok) return setProblem(checked.problem);
    setSaving(true);
    setProblem(null);
    const outcome = await actions.add(checked.input, requestId);
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    if (another) {
      const next = kinWorkDraftAnother(draft);
      setDraft(next);
      setBase(next);
      setRequestId(uuidv4());
      setAdded(checked.input.title);
      return titleField.current?.focus();
    }
    leave();
    navigation.goBack();
  };

  const field = (name: KinShortFormField<"task">) => {
    switch (name) {
      case "title":
        return (
          <View key={name} className="gap-2">
            <ListSection>
              <KinWorkFieldBox label={words.titleLabel} input={titleField}>
                <TextInput
                  ref={titleField}
                  accessibilityLabel={words.titleLabel}
                  value={draft.title}
                  editable={!saving}
                  autoFocus
                  autoCapitalize="sentences"
                  returnKeyType="done"
                  submitBehavior="blurAndSubmit"
                  onChangeText={(title) => setDraft((held) => ({ ...held, title }))}
                  textAlignVertical="center"
                  placeholderTextColorClassName="accent-placeholder"
                  className="min-h-8 font-sans text-base text-foreground"
                />
                {titleCount === null ? null : (
                  <Text
                    textRole="footnote"
                    className={
                      kinWorkTitleTooLong(draft.title)
                        ? "text-danger-foreground tabular-nums"
                        : "text-foreground-muted tabular-nums"
                    }
                  >
                    {titleCount}
                  </Text>
                )}
              </KinWorkFieldBox>
            </ListSection>
            <View className="flex-row flex-wrap items-center gap-3 px-2">
              <Button
                tone="secondary"
                size="compact"
                icon="plus"
                label={KIN_SHORT_FORMS.addAnother}
                disabled={saving || draft.title.trim() === ""}
                onPress={() => void save(true)}
              />
              {added === null ? null : (
                <Text
                  textRole="footnote"
                  accessibilityLiveRegion="polite"
                  className="min-w-0 shrink text-foreground-muted"
                >
                  {KIN_SHORT_FORMS.added(added)}
                </Text>
              )}
            </View>
          </View>
        );
      case "owner":
        return (
          <View key={name} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">
              {KIN_WORK_NEW_COPY.ownerLabel}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {chips.map((to) => {
                const picked = selectedSet.has(to.key);
                return (
                  <Chip
                    wrap={grows}
                    key={to.key}
                    leading={<KinAvatar avatar={to.avatar} size="mini" />}
                    label={to.invited ? `${to.name}, invited` : to.name}
                    selected={picked}
                    {...(picked ? { trailingIcon: "checkmark" as const } : {})}
                    disabled={saving || to.invited === true || (assigneesFull && !picked)}
                    onPress={() => toggleAssignee(to)}
                  />
                );
              })}
              <Chip
                wrap={grows}
                icon={someoneElse ? "chevron.up" : "magnifyingglass"}
                label={KIN_PEOPLE_PICKER.someoneElse}
                disabled={saving}
                onPress={() => setSomeoneElse(!someoneElse)}
              />
            </View>
            {!someoneElse ? null : (
              <KinPeoplePicker
                several
                choices={assignees}
                me={names.me}
                agentLine={KIN_PEOPLE_PICKER.agentStarts}
                picked={selectedKeys}
                full={assigneesFull}
                disabled={saving}
                onPress={toggleAssignee}
              />
            )}
            {assigneesFull ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {KIN_TASK_WITH.full}
              </Text>
            ) : null}
            {hint === null ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {hint}
              </Text>
            )}
          </View>
        );
      case "with":
        return null;
      case "due":
        return (
          <ListSection key={name}>
            <KinDayField
              label={KIN_WORK_NEW_COPY.dueLabel}
              day={draft.due}
              zone={names.zone}
              now={opened}
              disabled={saving}
              onPick={(due) =>
                setDraft((held) => ({
                  ...held,
                  due,
                  ...(due === null ? { repeat: null } : {}),
                }))
              }
            />
          </ListSection>
        );
      case "repeat":
        return (
          <View key={name} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">{KIN_WORK_REPEAT.label}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                wrap={grows}
                label={KIN_WORK_REPEAT.never}
                selected={draft.repeat === null}
                disabled={saving}
                onPress={() => setDraft((held) => ({ ...held, repeat: null }))}
              />
              {KIN_WORK_REPEAT.choices.map((choice) => (
                <Chip
                  wrap={grows}
                  key={choice.label}
                  label={choice.label}
                  selected={kinSameRepeat(choice.rule, draft.repeat)}
                  disabled={saving}
                  onPress={() => setDraft((held) => ({ ...held, repeat: choice.rule }))}
                />
              ))}
            </View>
            {draft.repeat === null ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {KIN_WORK_REPEAT.note}
              </Text>
            )}
          </View>
        );
      case "client":
        return (
          <KinWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <KinWorkPlacePicker
                target={target}
                noun="client"
                icon="person.2"
                label={KIN_WORK_NEW_COPY.clientLabel}
                held={draft.party}
                choices={choices.clients}
                disabled={saving}
                // A deal belongs to its client: another client leaves it.
                onPick={(party) => setDraft((held) => ({ ...held, party, deal: null }))}
              />
              {draft.party === null ? null : (
                <KinWorkSideRow
                  side={draft.side}
                  disabled={saving}
                  onPick={(side) => setDraft((held) => ({ ...held, side }))}
                />
              )}
              {draft.party === null || draft.side === null || draft.deal == null ? null : (
                <Text className="px-4 py-3 text-sm text-foreground-muted">
                  {`${KIN_WORK_NEW_COPY.dealLabel}: ${draft.deal.title}`}
                </Text>
              )}
              {draft.party === null || draft.side === null ? null : (
                <KinWorkTextField
                  label={KIN_WORK_NEW_COPY.fromLabel}
                  value={draft.from ?? ""}
                  disabled={saving}
                  onChangeText={(from) => setDraft((held) => ({ ...held, from }))}
                  placeholder={KIN_WORK_NEW_COPY.fromPlaceholder}
                />
              )}
            </ListSection>
          </KinWorkAboveKeyboard>
        );
      case "project":
        return (
          <KinWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <KinWorkPlacePicker
                target={target}
                noun="project"
                forTask
                icon="folder"
                label={KIN_WORK_NEW_COPY.projectLabel}
                held={draft.project}
                choices={choices.projects}
                disabled={saving}
                onPick={(project) => setDraft((held) => ({ ...held, project }))}
              />
            </ListSection>
          </KinWorkAboveKeyboard>
        );
      case "notes":
        return (
          <KinWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <KinWorkFieldBox label={KIN_WORK_NEW_COPY.notesLabel} input={notesField}>
                <KinWorkNotesInput
                  ref={notesField}
                  value={draft.notes}
                  disabled={saving}
                  onChangeText={(notes) => setDraft((held) => ({ ...held, notes }))}
                />
              </KinWorkFieldBox>
            </ListSection>
          </KinWorkAboveKeyboard>
        );
    }
  };

  if (talking)
    return (
      <TaskConversation
        target={target}
        draft={draft}
        change={setDraft}
        back={() => setTalking(false)}
      />
    );
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        // The bar is too narrow for the client's name, which the Client row below carries.
        title={
          draft.party === null || draft.side === null
            ? words.title
            : draft.side === "theirs"
              ? KIN_CLIENTS.theyOwe
              : KIN_CLIENTS.weOwe
        }
        onClose={() => navigation.goBack()}
        confirm={{
          label: KIN_WORK_NEW_COPY.submit,
          onPress: () => void save(false),
          loading: saving,
          disabled: !allowed || saving || draft.title.trim() === "",
        }}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          ref={scroll}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          // In this sheet React Native's own keyboard inset scrolls the focused title under the
          // bar on open; the fields further down lift themselves (`KinWorkAboveKeyboard`).
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 + keyboardHeight, gap: 20 }}
        >
          {gate !== null ? (
            <KinGateView gate={gate} refused={kinWorkOnlyOwner("tasks")} label={words.title} />
          ) : (
            <>
              {problem === null ? null : <ErrorBanner message={problem} />}
              {fold.first.map(field)}
              {draft.side === null && (
                <Button
                  tone="text"
                  label={m(TALK.start)}
                  disabled={saving}
                  onPress={() => setTalking(true)}
                />
              )}
              {fold.moreLine === null ? null : (
                <KinPageFold title={KIN_SHORT_FORMS.more} summary={named(fold.moreLine)}>
                  {fold.more.map(field)}
                </KinPageFold>
              )}
            </>
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** The new task's notes, lifted above the keyboard as they grow (inside `KinWorkAboveKeyboard`). */
function KinWorkNotesInput({
  ref,
  ...props
}: {
  readonly ref: React.RefObject<ComponentRef<typeof TextInput> | null>;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChangeText: (notes: string) => void;
}) {
  const lift = useKinWorkLiftWhileTyping(ref);
  return (
    <TextInput
      ref={ref}
      accessibilityLabel={KIN_WORK_NEW_COPY.notesLabel}
      value={props.value}
      editable={!props.disabled}
      multiline
      maxLength={KIN_WORK_NOTES_MAX}
      onFocus={lift}
      onChangeText={(notes) => {
        props.onChangeText(notes);
        lift();
      }}
      textAlignVertical="top"
      placeholder={KIN_WORK_NEW_COPY.notesPlaceholder}
      placeholderTextColorClassName="accent-placeholder"
      className="min-h-24 font-sans text-base text-foreground"
    />
  );
}

const useTaskTalk = makeKinTaskTalk(kinHookApp);
function TaskConversation({
  target,
  draft,
  change,
  back,
}: {
  target: KinWorkTarget;
  draft: KinWorkDraft;
  change: (next: KinWorkDraft) => void;
  back: () => void;
}) {
  const m = useMessages();
  const talk = useTaskTalk(target, draft, m);
  const open = useKinOpenChat();
  const locked = talk.busy || talk.sent !== null;
  const show = () => {
    if (talk.sent) open(target.environmentId, target.orgId, talk.sent);
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(TALK.start)} onClose={back} />
      <ScreenContent surface="screen">
        <KinScrollView
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 16 }}
        >
          <Text className="text-foreground-muted">{talk.context}</Text>
          <KinWorkTextField
            multiline
            label={m(TALK.message)}
            value={draft.title}
            disabled={locked}
            onChangeText={(title) => change({ ...draft, title })}
          />
          {draft.notes ? <Text>{draft.notes}</Text> : null}
          <Text>{talk.agents.length ? m(TALK.who) : talk.empty}</Text>
          {talk.agents.map((a) => (
            <ListChoiceRow
              key={a.agentId}
              selected={talk.selected === a}
              disabled={locked}
              label={a.name}
              onPress={() => talk.pick(a.agentId)}
            />
          ))}
          {talk.problem && <ErrorBanner message={talk.problem} />}
          {talk.sent ? (
            <Button tone="primary" label={m(TALK.open)} onPress={show} />
          ) : (
            <Button
              tone="primary"
              label={m(TALK.send)}
              loading={talk.busy}
              disabled={talk.disabled}
              onPress={() => void talk.send()}
            />
          )}
          <Button tone="text" label={m(TALK.back)} disabled={talk.busy} onPress={back} />
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
