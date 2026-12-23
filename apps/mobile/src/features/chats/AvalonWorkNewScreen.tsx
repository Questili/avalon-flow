import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { TALK, makeAvalonTaskTalk } from "@t3tools/client-runtime/avalon/react/avalonTaskTalk";
import { avalonHookApp } from "./state/avalonHookApp";
import { useAvalonOpenChat } from "./state/useAvalonOpenChat";
import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_WORK_NEW_COPY,
  AVALON_WORK_NOTES_MAX,
  avalonWorkOnlyOwner,
  AVALON_WORK_REPEAT,
  createAvalonWorkActions,
  avalonSameRepeat,
  avalonWorkAssignees,
  avalonWorkDraftCheck,
  avalonWorkDraftFor,
  avalonWorkDraftHint,
  avalonWorkDraftWords,
  avalonWorkTitleCount,
  avalonWorkTitleTooLong,
  avalonWorkHostClients,
  type AvalonWorkAssignee,
  type AvalonWorkDraft,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_PEOPLE_PICKER,
  avalonPeoplePicker,
  avalonPeoplePickerLikely,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import { AVALON_TASK_WITH } from "@t3tools/client-runtime/avalon/avalonTaskRecord";
import {
  avalonWorkDraftAssigned,
  avalonWorkToggleAssignee,
} from "@t3tools/client-runtime/avalon/avalonWorkDraft";
import {
  AVALON_CLIENTS,
  AVALON_SHORT_FORMS,
  avalonNewTaskChoices,
  avalonShortFormFold,
  avalonWorkDraftAnother,
  type AvalonShortFormField,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonAccessMeAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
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
import { AvalonScrollView } from "./components/AvalonScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonPeoplePicker } from "./components/AvalonPeoplePicker";
import { useAvalonTextGrows } from "./components/avalonTextGrows";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import { AvalonWorkSideRow } from "./components/AvalonWorkTaskMenus";
import { avalonWorkRefParam, type AvalonWorkParams } from "./state/avalonWorkParams";
import { avalonClient } from "./state/avalonClient";
import {
  useAvalonWork,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import {
  AvalonGateView,
  AvalonWorkAboveKeyboard,
  avalonLiftAboveKeyboard,
  useAvalonWorkLiftWhileTyping,
  AvalonWorkFieldBox,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonSectionNamed, useAvalonSectionOn } from "./state/useAvalonShell";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const when = <T,>(on: boolean, field: T): ReadonlyArray<T> => (on ? [field] : []);

/** A short form: what, who and when, the rest under More. Longer is better said to a lead in chat. */
export function AvalonWorkNewScreen({ route }: StaticScreenProps<AvalonWorkParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={AVALON_WORK_NEW_COPY.title} onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't open anything"
              detail="Add a task from Work in your Avalon Flow chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return (
    <AvalonWorkNewForm
      environmentId={environmentId}
      orgId={orgId}
      start={avalonWorkDraftFor({
        party: avalonWorkRefParam(route.params.party, route.params.partyName),
        project: avalonWorkRefParam(route.params.project, route.params.projectName),
        side:
          route.params.side === "theirs" ? "theirs" : route.params.side === "ours" ? "ours" : null,
        deal: avalonWorkRefParam(route.params.deal, route.params.dealName),
      })}
    />
  );
}

function AvalonWorkNewForm(props: AvalonWorkTarget & { readonly start: AvalonWorkDraft }) {
  const named = useAvalonSectionNamed(props.environmentId);
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const gate = useAvalonGate(
    avalonClient.workCreate.permissionStateAtom(environmentId),
    environmentId,
  );
  const allowed = gate === null;
  const { orgs, people, joined, invited, names } = useAvalonWorkDirectory(target, allowed);
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const scroll = useRef<ComponentRef<typeof AvalonScrollView>>(null);
  // Without React Native's keyboard inset (see the scroll view) the fields under the keyboard
  // need this room to scroll up into view.
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const [aboveKeyboard] = useState(
    () => (node: ComponentRef<typeof View>) =>
      avalonLiftAboveKeyboard(scroll.current, node, 0, true),
  );
  const assign = useAtomCommand(avalonClient.workAssign, { reportFailure: false });
  const [actions] = useState(() =>
    createAvalonWorkActions({
      orgId,
      create: (input) => create({ environmentId, input }),
      assign: (input) => assign({ environmentId, input }),
      reread: () => undefined,
    }),
  );
  // One id a task: trying again after a dropped answer never adds a second one.
  const [requestId, setRequestId] = useState(uuidv4);
  const [opened] = useState(() => new Date());
  const [draft, setDraft] = useState<AvalonWorkDraft>(props.start);
  const [talking, setTalking] = useState(false);
  const m = useMessages();
  // What the sheet holds before anything is typed: the start, or what "Add another" kept.
  const [base, setBase] = useState<AvalonWorkDraft>(props.start);
  const [added, setAdded] = useState<string | null>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const notesField = useRef<ComponentRef<typeof TextInput>>(null);
  const leave = useAvalonAskBeforeDiscard(avalonFormTyped(base, draft));
  const work = useAvalonWork(target);
  // An older server has no clients or projects to put a task under, nor a company with Clients off.
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const hostClients =
    avalonWorkHostClients(work._tag === "ready" ? work.live.summary : null) && clientsOn;
  const me = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, environmentId));
  const choices = avalonNewTaskChoices(
    useAvalonWorkChoices(target, allowed && hostClients, true),
    me,
  );
  const offersClient = choices.clients.length > 0 || draft.party !== null;
  const offersProject = choices.projects.length > 0 || draft.project !== null;
  const words = avalonWorkDraftWords(draft);
  const titleCount = avalonWorkTitleCount(draft.title);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const grows = useAvalonTextGrows();
  const assignees = avalonWorkAssignees({
    orgs,
    orgId,
    people,
    joined,
    invited,
    names,
    current: null,
  });
  const everyone = [...assignees.people, ...assignees.leads];
  const selfKey = assignees.people[0]?.key ?? null;
  const { keys: selectedKeys, full: assigneesFull } = avalonWorkDraftAssigned(draft, selfKey);
  const selectedSet = new Set(selectedKeys);
  const checked = avalonWorkDraftCheck(draft);
  const hint = avalonWorkDraftHint(draft, names);
  // Five likely people, plus anyone picked outside them; the rest behind "Someone else…".
  const [someoneElse, setSomeoneElse] = useState(false);
  const likely = avalonPeoplePickerLikely(
    avalonPeoplePicker({ choices: assignees, me: names.me, agentLine: null, query: "" }),
    5,
  );
  const extraPicked = selectedKeys
    .filter((key) => !likely.some((to) => to.key === key))
    .map((key) => everyone.find((to) => to.key === key))
    .filter((to): to is AvalonWorkAssignee => to !== undefined);
  const chips = [...likely, ...extraPicked];
  const toggleAssignee = (to: AvalonWorkAssignee) =>
    setDraft((held) => avalonWorkToggleAssignee(held, to, selfKey));

  const fold = avalonShortFormFold("task", {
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
      const next = avalonWorkDraftAnother(draft);
      setDraft(next);
      setBase(next);
      setRequestId(uuidv4());
      setAdded(checked.input.title);
      return titleField.current?.focus();
    }
    leave();
    navigation.goBack();
  };

  const field = (name: AvalonShortFormField<"task">) => {
    switch (name) {
      case "title":
        return (
          <View key={name} className="gap-2">
            <ListSection>
              <AvalonWorkFieldBox label={words.titleLabel} input={titleField}>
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
                      avalonWorkTitleTooLong(draft.title)
                        ? "text-danger-foreground tabular-nums"
                        : "text-foreground-muted tabular-nums"
                    }
                  >
                    {titleCount}
                  </Text>
                )}
              </AvalonWorkFieldBox>
            </ListSection>
            <View className="flex-row flex-wrap items-center gap-3 px-2">
              <Button
                tone="secondary"
                size="compact"
                icon="plus"
                label={AVALON_SHORT_FORMS.addAnother}
                disabled={saving || draft.title.trim() === ""}
                onPress={() => void save(true)}
              />
              {added === null ? null : (
                <Text
                  textRole="footnote"
                  accessibilityLiveRegion="polite"
                  className="min-w-0 shrink text-foreground-muted"
                >
                  {AVALON_SHORT_FORMS.added(added)}
                </Text>
              )}
            </View>
          </View>
        );
      case "owner":
        return (
          <View key={name} className="gap-2">
            <Text className="px-2 text-sm text-foreground-muted">
              {AVALON_WORK_NEW_COPY.ownerLabel}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {chips.map((to) => {
                const picked = selectedSet.has(to.key);
                return (
                  <Chip
                    wrap={grows}
                    key={to.key}
                    leading={<AvalonAvatar avatar={to.avatar} size="mini" />}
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
                label={AVALON_PEOPLE_PICKER.someoneElse}
                disabled={saving}
                onPress={() => setSomeoneElse(!someoneElse)}
              />
            </View>
            {!someoneElse ? null : (
              <AvalonPeoplePicker
                several
                choices={assignees}
                me={names.me}
                agentLine={AVALON_PEOPLE_PICKER.agentStarts}
                picked={selectedKeys}
                full={assigneesFull}
                disabled={saving}
                onPress={toggleAssignee}
              />
            )}
            {assigneesFull ? (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {AVALON_TASK_WITH.full}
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
            <AvalonDayField
              label={AVALON_WORK_NEW_COPY.dueLabel}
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
            <Text className="px-2 text-sm text-foreground-muted">{AVALON_WORK_REPEAT.label}</Text>
            <View className="flex-row flex-wrap gap-2">
              <Chip
                wrap={grows}
                label={AVALON_WORK_REPEAT.never}
                selected={draft.repeat === null}
                disabled={saving}
                onPress={() => setDraft((held) => ({ ...held, repeat: null }))}
              />
              {AVALON_WORK_REPEAT.choices.map((choice) => (
                <Chip
                  wrap={grows}
                  key={choice.label}
                  label={choice.label}
                  selected={avalonSameRepeat(choice.rule, draft.repeat)}
                  disabled={saving}
                  onPress={() => setDraft((held) => ({ ...held, repeat: choice.rule }))}
                />
              ))}
            </View>
            {draft.repeat === null ? null : (
              <Text textRole="footnote" className="px-2 text-foreground-muted">
                {AVALON_WORK_REPEAT.note}
              </Text>
            )}
          </View>
        );
      case "client":
        return (
          <AvalonWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <AvalonWorkPlacePicker
                target={target}
                noun="client"
                icon="person.2"
                label={AVALON_WORK_NEW_COPY.clientLabel}
                held={draft.party}
                choices={choices.clients}
                disabled={saving}
                // A deal belongs to its client: another client leaves it.
                onPick={(party) => setDraft((held) => ({ ...held, party, deal: null }))}
              />
              {draft.party === null ? null : (
                <AvalonWorkSideRow
                  side={draft.side}
                  disabled={saving}
                  onPick={(side) => setDraft((held) => ({ ...held, side }))}
                />
              )}
              {draft.party === null || draft.side === null || draft.deal == null ? null : (
                <Text className="px-4 py-3 text-sm text-foreground-muted">
                  {`${AVALON_WORK_NEW_COPY.dealLabel}: ${draft.deal.title}`}
                </Text>
              )}
              {draft.party === null || draft.side === null ? null : (
                <AvalonWorkTextField
                  label={AVALON_WORK_NEW_COPY.fromLabel}
                  value={draft.from ?? ""}
                  disabled={saving}
                  onChangeText={(from) => setDraft((held) => ({ ...held, from }))}
                  placeholder={AVALON_WORK_NEW_COPY.fromPlaceholder}
                />
              )}
            </ListSection>
          </AvalonWorkAboveKeyboard>
        );
      case "project":
        return (
          <AvalonWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <AvalonWorkPlacePicker
                target={target}
                noun="project"
                forTask
                icon="folder"
                label={AVALON_WORK_NEW_COPY.projectLabel}
                held={draft.project}
                choices={choices.projects}
                disabled={saving}
                onPick={(project) => setDraft((held) => ({ ...held, project }))}
              />
            </ListSection>
          </AvalonWorkAboveKeyboard>
        );
      case "notes":
        return (
          <AvalonWorkAboveKeyboard key={name} value={aboveKeyboard}>
            <ListSection>
              <AvalonWorkFieldBox label={AVALON_WORK_NEW_COPY.notesLabel} input={notesField}>
                <AvalonWorkNotesInput
                  ref={notesField}
                  value={draft.notes}
                  disabled={saving}
                  onChangeText={(notes) => setDraft((held) => ({ ...held, notes }))}
                />
              </AvalonWorkFieldBox>
            </ListSection>
          </AvalonWorkAboveKeyboard>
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
              ? AVALON_CLIENTS.theyOwe
              : AVALON_CLIENTS.weOwe
        }
        onClose={() => navigation.goBack()}
        confirm={{
          label: AVALON_WORK_NEW_COPY.submit,
          onPress: () => void save(false),
          loading: saving,
          disabled: !allowed || saving || draft.title.trim() === "",
        }}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          ref={scroll}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          // In this sheet React Native's own keyboard inset scrolls the focused title under the
          // bar on open; the fields further down lift themselves (`AvalonWorkAboveKeyboard`).
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 + keyboardHeight, gap: 20 }}
        >
          {gate !== null ? (
            <AvalonGateView
              gate={gate}
              refused={avalonWorkOnlyOwner("tasks")}
              label={words.title}
            />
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
                <AvalonPageFold title={AVALON_SHORT_FORMS.more} summary={named(fold.moreLine)}>
                  {fold.more.map(field)}
                </AvalonPageFold>
              )}
            </>
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** The new task's notes, lifted above the keyboard as they grow (inside `AvalonWorkAboveKeyboard`). */
function AvalonWorkNotesInput({
  ref,
  ...props
}: {
  readonly ref: React.RefObject<ComponentRef<typeof TextInput> | null>;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChangeText: (notes: string) => void;
}) {
  const lift = useAvalonWorkLiftWhileTyping(ref);
  return (
    <TextInput
      ref={ref}
      accessibilityLabel={AVALON_WORK_NEW_COPY.notesLabel}
      value={props.value}
      editable={!props.disabled}
      multiline
      maxLength={AVALON_WORK_NOTES_MAX}
      onFocus={lift}
      onChangeText={(notes) => {
        props.onChangeText(notes);
        lift();
      }}
      textAlignVertical="top"
      placeholder={AVALON_WORK_NEW_COPY.notesPlaceholder}
      placeholderTextColorClassName="accent-placeholder"
      className="min-h-24 font-sans text-base text-foreground"
    />
  );
}

const useTaskTalk = makeAvalonTaskTalk(avalonHookApp);
function TaskConversation({
  target,
  draft,
  change,
  back,
}: {
  target: AvalonWorkTarget;
  draft: AvalonWorkDraft;
  change: (next: AvalonWorkDraft) => void;
  back: () => void;
}) {
  const m = useMessages();
  const talk = useTaskTalk(target, draft, m);
  const open = useAvalonOpenChat();
  const locked = talk.busy || talk.sent !== null;
  const show = () => {
    if (talk.sent) open(target.environmentId, target.orgId, talk.sent);
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={m(TALK.start)} onClose={back} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, gap: 16 }}
        >
          <Text className="text-foreground-muted">{talk.context}</Text>
          <AvalonWorkTextField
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
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
