import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinListRoute } from "./state/kinHome";
import { kinStackWithoutChat } from "./state/kinChatStack";
import { resetRootStack } from "../../lib/root-stack-reset";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  KIN_COMPANY_CHAT_TEAM_ID,
  KIN_TEAM_ROOM_TEAM_ID,
  KinChatId,
  KinOrgId,
  type KinChatMembersResult,
} from "@t3tools/contracts";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_TEAM_ROOM_TEAMMATES } from "@t3tools/client-runtime/kin/kinNavigation";
import {
  KIN_COMPANY_CHAT_COPY,
  kinTeamAgentChoices,
} from "@t3tools/client-runtime/kin/kinProfiles";
import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  kinGroupClears,
  kinGroupCountLabel,
  kinGroupDeletes,
  kinGroupManaged,
  kinGroupMemberViews,
  kinGroupNameCheck,
  kinGroupProblem,
  kinGroupTakesAdds,
  type KinGroupMemberView,
  KIN_GROUP_FORM,
} from "@t3tools/client-runtime/kin/kinGroups";
import { KIN_CHATS_PIN } from "@t3tools/client-runtime/kin/kinChatListRows";
import { kinChatMuted, kinChatPinned } from "@t3tools/client-runtime/kin/kinScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import {
  KIN_TASK_DISCUSS_COPY,
  kinTaskChatAddsText,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "../settings/components/SettingsRow";
import { KinAvatar } from "./components/KinAvatar";
import { KIN_TASK_MARK_SIZE, KinTaskChatMark } from "./components/KinWorkStateSymbol";
import { KinInlineConfirm } from "./components/KinInlineConfirm";
import { kinClearChatWords, kinDeleteGroupDetail } from "./components/kinClearChatWords";
import { KinLoading } from "./components/KinScreenState";
import { kinClient } from "./state/kinClient";
import { useKinHostAt } from "./state/useKinHost";
import { useKinIsOwnerLevel } from "./state/kinChatOnly";
import { KinWorkToggleRow } from "./components/KinWorkPieces";

type KinGroupConfirm = {
  readonly kind: "clear" | "delete";
  readonly chatId: string;
  readonly title: string;
  readonly message: string;
  readonly confirmText: string;
  readonly onConfirm: () => void;
};

export type KinGroupParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly chatId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodeChatId = Schema.decodeUnknownOption(KinChatId);

/** Read at render: a mute only ends when its time passes, and a re-render reads it again. */
const mutedNow = (group: KinChatMembersResult, personId: string | null) =>
  personId !== null && kinChatMuted(group, new Set([personId]), Date.now());

/** A group as its members see it: who is in it and which lead answers. */
export function KinGroupScreen({ route }: StaticScreenProps<KinGroupParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const chatId = Option.getOrNull(decodeChatId(route.params.chatId));
  if (environmentId === null || orgId === null || chatId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title="Group details" onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <KinScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't name a group"
              detail="Open a group from your chats."
            />
          </KinScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <KinGroupBody environmentId={environmentId} orgId={orgId} chatId={chatId} />;
}

function KinGroupBody(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, chatId } = props;
  const host = useKinHostAt(environmentId);
  const { personId, retiredAgents } = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  );
  const atom = kinClient.chatMembers({ environmentId, input: { chatId } });
  const result = useAtomValue(atom);
  // What was last read stays up while a change is read again.
  const group = Option.getOrNull(AsyncResult.value(result));
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title="Group details" onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {group !== null ? (
            <KinGroupDetails
              environmentId={environmentId}
              orgId={orgId}
              group={group}
              personId={personId}
              retiredAgents={retiredAgents}
              onChanged={() => appAtomRegistry.refresh(atom)}
            />
          ) : AsyncResult.isInitial(result) ? (
            <KinLoading label="Loading group" onRetry={() => appAtomRegistry.refresh(atom)} />
          ) : (
            <EmptyState
              variant="plain"
              title="Couldn't load this group"
              detail="You may no longer be in it, or the server didn't answer."
              action={
                <Button
                  tone="secondary"
                  label={m(KIN_RETRY)}
                  onPress={() => appAtomRegistry.refresh(atom)}
                />
              }
            />
          )}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function KinGroupDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly group: KinChatMembersResult;
  readonly personId: string | null;
  /** Agents the host marks retired: still listed here, and never the one that answers. */
  readonly retiredAgents: ReadonlySet<string> | undefined;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const clearWords = kinClearChatWords(gt);
  const navigation = useNavigation();
  const { environmentId, orgId, group, personId } = props;
  const { chatId } = group.chat;
  const taskChat = group.chat.task !== undefined;
  const people = useAtomValue(kinClient.people({ environmentId, input: { orgId } }));
  const members = kinGroupMemberViews(
    group,
    personId,
    props.retiredAgents,
    resolve,
    AsyncResult.isSuccess(people) ? people.value.people : [],
  );
  const leads = members.filter((member) => member.kind === "lead");
  // Only an agent still at work can be chosen to answer.
  const answerers = leads.filter((lead) => !lead.retired);
  const silent = leads.find((lead) => lead.answers && lead.retired) ?? null;
  const ownerLevel = useKinIsOwnerLevel(environmentId);
  const manages = kinGroupManaged(group, { personId, ownerLevel });
  const clears = kinGroupClears(group, { personId, ownerLevel });
  const deletes = kinGroupDeletes(group, { personId, ownerLevel });
  // The host decides again on every call; this only hides what it would refuse.
  const canChange = useAtomValue(kinClient.groupRename.permissionAtom(environmentId)) && manages;
  // Where the answerer is chosen, its row needn't say the same words again.
  const choosesAnswerer = canChange && answerers.length > 0;
  const onlyWhenNamed = group.chat.defaultAnswerer === false;
  const canMute = useAtomValue(kinClient.mute.permissionAtom(environmentId));
  const runMute = useAtomCommand(kinClient.mute, "Muting this chat");
  // The company chat is always on top, so it offers no pin.
  const canPin =
    useAtomValue(kinClient.pin.permissionAtom(environmentId)) &&
    group.chat.teamId !== KIN_COMPANY_CHAT_TEAM_ID;
  const runPin = useAtomCommand(kinClient.pin, KIN_CHATS_PIN.failed);
  const rename = useAtomCommand(kinClient.groupRename, { reportFailure: false });
  const setLead = useAtomCommand(kinClient.groupSetLead, { reportFailure: false });
  const removeMember = useAtomCommand(kinClient.groupRemoveMember, { reportFailure: false });
  const deleteGroup = useAtomCommand(kinClient.groupDelete, { reportFailure: false });
  const canClear =
    useAtomValue(kinClient.clear.permissionAtom(environmentId)) && canChange && clears;
  const clear = useAtomCommand(kinClient.clear, { reportFailure: false });
  const preview = useAtomCommand(kinClient.clearPreview, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<KinGroupConfirm | null>(null);
  const title = group.chat.title ?? "Group";
  const muted = mutedNow(group, personId);

  /** Runs one change, then reads the group again; a refusal shows above the list. */
  const change = async <A, E>(
    key: string,
    doing: string,
    run: () => Promise<AsyncResult.AsyncResult<A, E>>,
  ) => {
    if (busy !== null) return false;
    setBusy(key);
    setProblem(null);
    const result = await run();
    setBusy(null);
    if (AsyncResult.isSuccess(result)) {
      props.onChanged();
      return true;
    }
    setProblem(
      kinGroupProblem(
        AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        doing,
      ),
    );
    return false;
  };

  const askRename = () =>
    Dialog.prompt({
      title: "Rename group",
      initialValue: title,
      confirmText: "Save",
      onConfirm: (value) => {
        const checked = kinGroupNameCheck(value);
        if (!checked.ok) {
          setProblem(checked.problem);
          return;
        }
        if (checked.title === title) return;
        void change("rename", "rename this group", () =>
          rename({ environmentId, input: { chatId, title: checked.title } }),
        );
      },
    });

  const askRemove = (member: KinGroupMemberView) =>
    void change(member.memberId, `remove ${member.name}`, () =>
      removeMember({ environmentId, input: { chatId, memberId: member.memberId } }),
    );

  // The confirm says what a doc keeps, so it opens once the host has said. While it asks, the
  // rows are busy, so Delete can't open first and be replaced by this answer.
  const askClear = async () => {
    if (busy !== null) return;
    setBusy("clear");
    setProblem(null);
    const asked = await preview({ environmentId, input: { chatId, preview: true } });
    setBusy(null);
    if (!AsyncResult.isSuccess(asked)) {
      setProblem(
        kinGroupProblem(
          AsyncResult.isFailure(asked) ? squashAtomCommandFailure(asked) : null,
          "clear this chat",
        ),
      );
      return;
    }
    setConfirming({
      kind: "clear",
      chatId,
      title: clearWords.title,
      message: clearWords.body(asked.value.keptFiles),
      confirmText: clearWords.action,
      onConfirm: () => {
        let kept: number | undefined;
        void change("clear", "clear this chat", () =>
          clear({ environmentId, input: { chatId } }).then((result) => {
            if (AsyncResult.isSuccess(result)) kept = result.value.keptFiles;
            return result;
          }),
        ).then((done) => {
          if (!done) return;
          // The chat behind this screen is empty; only files a doc kept need saying.
          const line = clearWords.kept(kept);
          if (line !== null) Dialog.alert(clearWords.done, line);
          navigation.goBack();
        });
      },
    });
  };

  // A confirmation holds only while its chat is this one and the person may still do it; once
  // either changes it is dropped, so it can't come back stale.
  const current =
    confirming !== null &&
    confirming.chatId === chatId &&
    (confirming.kind === "delete" ? canChange && deletes : canClear)
      ? confirming
      : null;
  if (confirming !== null && current === null) setConfirming(null);

  const askDelete = () =>
    setConfirming({
      kind: "delete",
      chatId,
      title: gt`Delete ${{ title }}?`,
      message: kinDeleteGroupDetail(gt),
      confirmText: gt`Delete group`,
      onConfirm: () =>
        void change("delete", "delete this group", () =>
          deleteGroup({ environmentId, input: { chatId } }),
        ).then((done) => {
          // Closes this sheet and drops the deleted group's chat, even when a link opened it with
          // no list below; `popTo` would leave the chat one Back away.
          if (done)
            resetRootStack(navigation, (stack) =>
              kinStackWithoutChat(stack, chatId, kinListRoute()),
            );
        }),
    });

  const takesAdds = canChange && kinGroupTakesAdds(group.chat);
  // The server puts whoever is added to a task's chat on the task as well.
  const addsToTask =
    group.chat.task !== undefined && takesAdds
      ? kinTaskChatAddsText(group.chat.task.title, resolve)
      : null;
  const noAgent = leads.length === 0 ? KIN_GROUP_FORM.noAgent : null;
  const membersFooter =
    addsToTask !== null && noAgent !== null
      ? `${addsToTask} ${noAgent}`
      : (addsToTask ?? noAgent ?? undefined);

  return (
    <>
      <View className="items-center gap-3 pt-2">
        {group.chat.task === undefined ? (
          <KinAvatar avatar={{ kind: "group", seed: `chat:${chatId}` }} size="large" />
        ) : (
          <KinTaskChatMark
            state={group.chat.task.state}
            late={group.chat.task.late}
            size={KIN_TASK_MARK_SIZE.large}
          />
        )}
        <View className="items-center gap-1">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {title}
          </Text>
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {kinGroupCountLabel(members.length)}
          </Text>
        </View>
      </View>
      {canMute && personId !== null ? (
        <ListSection>
          <KinWorkToggleRow
            label="Mute notifications"
            value={muted}
            onValueChange={(next) =>
              void runMute({ environmentId, input: { chatId, muted: next } }).then(props.onChanged)
            }
          />
          {canPin ? (
            <KinWorkToggleRow
              label={KIN_CHATS_PIN.setting}
              value={kinChatPinned(group, new Set([personId]))}
              onValueChange={(next) =>
                void runPin({ environmentId, input: { chatId, pinned: next } }).then(
                  props.onChanged,
                )
              }
            />
          ) : null}
        </ListSection>
      ) : null}
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection title={resolve(KIN_GROUP_FORM.readers)} footer={membersFooter}>
        {members.map((member, index) => {
          const removable = canChange && member.kind !== "owner" && !member.you && !member.keptIn;
          // The host keeps the task's holder in its chat; say why Remove isn't there.
          const stays = removable && member.holdsTask;
          const removing = busy === member.memberId;
          const detail = choosesAnswerer && member.answers ? null : member.detail;
          const holderNote = stays ? resolve(KIN_TASK_DISCUSS_COPY.holderStays) : null;
          return (
            <View
              key={member.memberId}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRowLayout
                label={member.name}
                description={[detail, holderNote].filter(Boolean).join("\n") || undefined}
                leading={<KinAvatar avatar={member.avatar} size="small" />}
                detail={removing ? "Removing…" : undefined}
                accessory={
                  removable && !stays && !removing ? (
                    <Button
                      label="Remove"
                      tone="text"
                      size="compact"
                      accessibilityLabel={`Remove ${member.name}`}
                      disabled={busy !== null}
                      onPress={() => askRemove(member)}
                    />
                  ) : undefined
                }
              />
            </View>
          );
        })}
        {takesAdds ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={
                group.invoiceReaders === undefined
                  ? KIN_GROUP_FORM.addMembers
                  : resolve(KIN_GROUP_FORM.inviteReaders)
              }
              icon="plus"
              disabled={busy !== null}
              onPress={() => navigation.navigate("KinGroupForm", { environmentId, orgId, chatId })}
            />
          </View>
        ) : null}
      </ListSection>
      {choosesAnswerer ? (
        <ListSection
          {...(onlyWhenNamed
            ? {
                footer: gt`A message that names no agent gets no answer. Name one with @ to ask it.`,
              }
            : silent === null
              ? {}
              : {
                  footer: `${silent.name} is retired, so nobody answers until you choose another agent.`,
                })}
        >
          <Menu
            title={resolve(KIN_GROUP_FORM.answers)}
            accessibilityRole="button"
            accessibilityLabel={resolve(KIN_GROUP_FORM.answers)}
            actions={[
              ...answerers.map((lead) => ({
                id: lead.memberId,
                title: lead.name,
                state: !onlyWhenNamed && lead.answers ? ("on" as const) : ("off" as const),
              })),
              {
                id: "__only_when_named__",
                title: gt`Only when named`,
                state: onlyWhenNamed ? ("on" as const) : ("off" as const),
              },
            ]}
            onPressAction={({ nativeEvent }) => {
              if (busy !== null) return;
              if (nativeEvent.event === "__only_when_named__") {
                if (onlyWhenNamed) return;
                void change("lead", "change who answers", () =>
                  setLead({ environmentId, input: { chatId, agentId: null } }),
                );
                return;
              }
              const lead = answerers.find((one) => one.memberId === nativeEvent.event);
              if (lead === undefined) return;
              if ((!onlyWhenNamed && lead.answers) || lead.principal._tag !== "agent") return;
              const { agentId } = lead.principal;
              void change("lead", "change who answers", () =>
                setLead({ environmentId, input: { chatId, agentId } }),
              );
            }}
          >
            <View pointerEvents="none" className="bg-grouped-card">
              <ListRowLayout
                icon="person.2"
                label={resolve(KIN_GROUP_FORM.answers)}
                detail={
                  onlyWhenNamed
                    ? gt`Only when named`
                    : (answerers.find((lead) => lead.answers)?.name ?? "…")
                }
                disabled={busy !== null}
              />
            </View>
          </Menu>
        </ListSection>
      ) : null}
      {group.chat.teamId === KIN_TEAM_ROOM_TEAM_ID ? (
        <KinTeamRoomTeammates environmentId={environmentId} orgId={orgId} />
      ) : null}
      {current !== null ? (
        <KinInlineConfirm
          {...current}
          onConfirm={() => {
            setConfirming(null);
            current.onConfirm();
          }}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
      {canChange && current === null && (!taskChat || canClear) ? (
        <ListSection>
          {/* A task's chat keeps its task's name and goes with its task. */}
          {taskChat ? null : (
            <ListActionRow
              label={gt`Rename group`}
              icon="pencil"
              loading={busy === "rename"}
              disabled={busy !== null}
              onPress={askRename}
            />
          )}
          {canClear ? (
            <View className={taskChat ? undefined : "border-t border-border-subtle"}>
              <ListActionRow
                label={clearWords.action}
                icon="bubble.left"
                tone="danger"
                loading={busy === "clear"}
                disabled={busy !== null}
                onPress={() => void askClear()}
              />
            </View>
          ) : null}
          {taskChat || !deletes ? null : (
            <View className="border-t border-border-subtle">
              <ListActionRow
                label={gt`Delete group`}
                icon="trash"
                tone="danger"
                loading={busy === "delete"}
                disabled={busy !== null}
                onPress={askDelete}
              />
            </View>
          )}
        </ListSection>
      ) : null}
    </>
  );
}

/**
 * Whether teammates are in the Team room, said plainly: they never are, so the owner level opens
 * the company chat to them here and picks who answers there.
 */
function KinTeamRoomTeammates(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const m = useMessages();
  const leadsAtom = kinClient.leads({
    environmentId: props.environmentId,
    input: { orgId: props.orgId },
  });
  const result = useAtomValue(leadsAtom);
  const refresh = useAtomRefresh(leadsAtom);
  const canSet = useAtomValue(kinClient.groupSetCompany.permissionAtom(props.environmentId));
  const set = useAtomCommand(kinClient.groupSetCompany, { reportFailure: false });
  const list = Option.getOrNull(AsyncResult.value(result));
  const current = list?.companyChat?.leadAgentId ?? null;
  const choices = kinTeamAgentChoices(list?.leads ?? []);
  const shown = choices.find((choice) => choice.agentId !== null && choice.agentId === current);
  const label = (agentId: string | null, name: string) =>
    agentId === null ? name : `On, ${name} answers`;
  return (
    <ListSection
      title={KIN_TEAM_ROOM_TEAMMATES.title}
      // Where the owner picks, the row says it; the sentence is for those who only read.
      {...(canSet
        ? {}
        : {
            footer:
              shown === undefined
                ? KIN_TEAM_ROOM_TEAMMATES.notIn
                : KIN_TEAM_ROOM_TEAMMATES.companyOn(shown.label),
          })}
    >
      {canSet ? (
        <Menu
          actions={choices.map((choice) => ({
            id: choice.agentId ?? "off",
            title: label(choice.agentId, choice.label),
            state: choice.agentId === current ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent }) => {
            const picked = choices.find(
              (choice) => (choice.agentId ?? "off") === nativeEvent.event,
            );
            if (picked === undefined || picked.agentId === current) return;
            void set({
              environmentId: props.environmentId,
              input: { orgId: props.orgId, leadAgentId: picked.agentId },
            }).then((outcome) => {
              if (AsyncResult.isFailure(outcome))
                Dialog.alert(
                  kinFailureText(
                    squashAtomCommandFailure(outcome),
                    KIN_COMPANY_CHAT_COPY.failed,
                    undefined,
                    m,
                  ),
                );
              refresh();
            });
          }}
        >
          <SettingsRow
            labelWholeWords
            icon="person.2"
            label={KIN_COMPANY_CHAT_COPY.label}
            value={list === null ? "…" : shown === undefined ? "Off" : shown.label}
            valuePosition="trailing"
            disabled={list === null}
          />
        </Menu>
      ) : null}
    </ListSection>
  );
}
