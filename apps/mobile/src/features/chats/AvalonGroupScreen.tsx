import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonListRoute } from "./state/avalonHome";
import { avalonStackWithoutChat } from "./state/avalonChatStack";
import { resetRootStack } from "../../lib/root-stack-reset";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_COMPANY_CHAT_TEAM_ID,
  AvalonChatId,
  AvalonOrgId,
  type AvalonChatMembersResult,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  avalonGroupClears,
  avalonGroupCountLabel,
  avalonGroupDeletes,
  avalonGroupManaged,
  avalonGroupMemberViews,
  avalonGroupNameCheck,
  avalonGroupProblem,
  type AvalonGroupMemberView,
  AVALON_GROUP_FORM,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import {
  AVALON_CHATS_MUTE,
  AVALON_CHATS_PIN,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  avalonChatMuted,
  avalonChatPinned,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import {
  AVALON_TASK_DISCUSS_COPY,
  avalonTaskChatAddsText,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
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
import { Menu } from "./components/AvalonMenu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AVALON_TASK_MARK_SIZE, AvalonTaskChatMark } from "./components/AvalonWorkStateSymbol";
import { AvalonInlineConfirm } from "./components/AvalonInlineConfirm";
import {
  avalonClearChatWords,
  avalonDeleteGroupDetail,
  avalonRemoveMemberWords,
} from "./components/avalonClearChatWords";
import { AvalonLoading } from "./components/AvalonScreenState";
import { avalonClient } from "./state/avalonClient";
import { avalonOneAtATime } from "./state/avalonOneAtATime";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { AvalonWorkToggleRow } from "./components/AvalonWorkPieces";
import { useAvalonTap } from "./state/useAvalonTap";

type AvalonGroupConfirm =
  | {
      readonly kind: "clear" | "delete";
      readonly chatId: string;
      readonly title: string;
      readonly message: string;
      readonly confirmText: string;
      readonly onConfirm: () => void;
    }
  /** Its words are read from the member as they are now, under their own row. */
  | { readonly kind: "remove"; readonly chatId: string; readonly memberId: string };

export type AvalonGroupParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly chatId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeChatId = Schema.decodeUnknownOption(AvalonChatId);

/** Read at render: a mute only ends when its time passes, and a re-render reads it again. */
const mutedNow = (group: AvalonChatMembersResult, personId: string | null) =>
  personId !== null && avalonChatMuted(group, new Set([personId]), Date.now());

/** A group as its members see it: who is in it and which lead answers. */
export function AvalonGroupScreen({ route }: StaticScreenProps<AvalonGroupParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const chatId = Option.getOrNull(decodeChatId(route.params.chatId));
  if (environmentId === null || orgId === null || chatId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title="Group details" onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't name a group"
              detail="Open a group from your chats."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return <AvalonGroupBody environmentId={environmentId} orgId={orgId} chatId={chatId} />;
}

function AvalonGroupBody(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId, chatId } = props;
  const host = useAvalonHostAt(environmentId);
  const { personId, retiredAgents } = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  );
  const atom = avalonClient.chatMembers({ environmentId, input: { chatId } });
  const result = useAtomValue(atom);
  // What was last read stays up while a change is read again.
  const group = Option.getOrNull(AsyncResult.value(result));
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title="Group details" onClose={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {group !== null ? (
            <AvalonGroupDetails
              environmentId={environmentId}
              orgId={orgId}
              group={group}
              personId={personId}
              retiredAgents={retiredAgents}
              onChanged={() => appAtomRegistry.refresh(atom)}
            />
          ) : AsyncResult.isInitial(result) ? (
            <AvalonLoading label="Loading group" onRetry={() => appAtomRegistry.refresh(atom)} />
          ) : (
            <EmptyState
              variant="plain"
              title="Couldn't load this group"
              detail="You may no longer be in it, or the server didn't answer."
              action={
                <Button
                  tone="secondary"
                  label={m(AVALON_RETRY)}
                  onPress={() => appAtomRegistry.refresh(atom)}
                />
              }
            />
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonGroupDetails(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly group: AvalonChatMembersResult;
  readonly personId: string | null;
  /** Agents the host marks retired: still listed here, and never the one that answers. */
  readonly retiredAgents: ReadonlySet<string> | undefined;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const clearWords = avalonClearChatWords(gt);
  const navigation = useNavigation();
  const { environmentId, orgId, group, personId } = props;
  const { chatId } = group.chat;
  const taskChat = group.chat.task !== undefined;
  const people = useAtomValue(avalonClient.people({ environmentId, input: { orgId } }));
  const members = avalonGroupMemberViews(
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
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  const manages = avalonGroupManaged(group, { personId, ownerLevel });
  const clears = avalonGroupClears(group, { personId, ownerLevel });
  const deletes = avalonGroupDeletes(group, { personId, ownerLevel });
  // The host decides again on every call; this only hides what it would refuse.
  const canChange = useAtomValue(avalonClient.groupRename.permissionAtom(environmentId)) && manages;
  // Where the answerer is chosen, its row needn't say the same words again.
  const choosesAnswerer = canChange && answerers.length > 0;
  const onlyWhenNamed = group.chat.defaultAnswerer === false;
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(environmentId));
  const runMute = useAvalonTap(avalonClient.mute, resolve);
  // The company chat is always on top, so it offers no pin.
  const canPin =
    useAtomValue(avalonClient.pin.permissionAtom(environmentId)) &&
    group.chat.teamId !== AVALON_COMPANY_CHAT_TEAM_ID;
  const runPin = useAvalonTap(avalonClient.pin, resolve);
  const rename = useAtomCommand(avalonClient.groupRename, { reportFailure: false });
  const setLead = useAtomCommand(avalonClient.groupSetLead, { reportFailure: false });
  const removeMember = useAtomCommand(avalonClient.groupRemoveMember, { reportFailure: false });
  const deleteGroup = useAtomCommand(avalonClient.groupDelete, { reportFailure: false });
  const canClear =
    useAtomValue(avalonClient.clear.permissionAtom(environmentId)) && canChange && clears;
  const clear = useAtomCommand(avalonClient.clear, { reportFailure: false });
  const preview = useAtomCommand(avalonClient.clearPreview, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<AvalonGroupConfirm | null>(null);
  const title = group.chat.title ?? "Group";
  const muted = mutedNow(group, personId);
  const [once] = useState(avalonOneAtATime);
  const removable = (member: AvalonGroupMemberView) =>
    canChange && member.kind !== "owner" && !member.you && !member.keptIn;
  // The host keeps the task's holder in its chat.
  const mayRemove = (member: AvalonGroupMemberView) => removable(member) && !member.holdsTask;

  /** Runs one change, then reads the group again; a refusal shows above the list. */
  const change = <A, E>(
    key: string,
    doing: string,
    run: () => Promise<AsyncResult.AsyncResult<A, E>>,
  ) =>
    once(async () => {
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
        avalonGroupProblem(
          AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
          doing,
        ),
      );
      return false;
    });

  const askRename = () =>
    Dialog.prompt({
      title: "Rename group",
      initialValue: title,
      confirmText: "Save",
      onConfirm: (value) => {
        const checked = avalonGroupNameCheck(value);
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

  const remove = (member: AvalonGroupMemberView) =>
    void change(member.memberId, `remove ${member.name}`, () =>
      removeMember({ environmentId, input: { chatId, memberId: member.memberId } }),
    );

  // The confirm says what a doc keeps, so it opens once the host has said. While it asks, the
  // rows are busy, so Delete can't open first and be replaced by this answer.
  const askClear = () =>
    once(async () => {
      if (busy !== null) return;
      setBusy("clear");
      setProblem(null);
      const asked = await preview({ environmentId, input: { chatId, preview: true } });
      setBusy(null);
      if (!AsyncResult.isSuccess(asked)) {
        setProblem(
          avalonGroupProblem(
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
    });

  // A confirmation holds only while its chat is this one and the person may still do it; once
  // either changes it is dropped, so it can't come back stale.
  const current =
    confirming !== null &&
    confirming.chatId === chatId &&
    (confirming.kind === "remove"
      ? members.some((member) => member.memberId === confirming.memberId && mayRemove(member))
      : confirming.kind === "delete"
        ? canChange && deletes
        : canClear)
      ? confirming
      : null;
  if (confirming !== null && current === null) setConfirming(null);
  const pageConfirm = current === null || current.kind === "remove" ? null : current;

  const askDelete = () =>
    setConfirming({
      kind: "delete",
      chatId,
      title: gt`Delete ${{ title }}?`,
      message: avalonDeleteGroupDetail(gt),
      confirmText: gt`Delete group`,
      onConfirm: () =>
        void change("delete", "delete this group", () =>
          deleteGroup({ environmentId, input: { chatId } }),
        ).then((done) => {
          // Closes this sheet and drops the deleted group's chat, even when a link opened it with
          // no list below; `popTo` would leave the chat one Back away.
          if (done)
            resetRootStack(navigation, (stack) =>
              avalonStackWithoutChat(stack, chatId, avalonListRoute()),
            );
        }),
    });

  const takesAdds = canChange;
  // The server puts whoever is added to a task's chat on the task as well.
  const addsToTask =
    group.chat.task !== undefined && takesAdds
      ? avalonTaskChatAddsText(group.chat.task.title, resolve)
      : null;
  const noAgent = leads.length === 0 ? AVALON_GROUP_FORM.noAgent : null;
  const membersFooter =
    addsToTask !== null && noAgent !== null
      ? `${addsToTask} ${noAgent}`
      : (addsToTask ?? noAgent ?? undefined);

  return (
    <>
      <View className="items-center gap-3 pt-2">
        {group.chat.task === undefined ? (
          <AvalonAvatar avatar={{ kind: "group", seed: `chat:${chatId}` }} size="large" />
        ) : (
          <AvalonTaskChatMark
            state={group.chat.task.state}
            late={group.chat.task.late}
            size={AVALON_TASK_MARK_SIZE.large}
          />
        )}
        <View className="items-center gap-1">
          <Text textRole="title" className="text-center font-t3-bold text-foreground">
            {title}
          </Text>
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {avalonGroupCountLabel(members.length)}
          </Text>
        </View>
      </View>
      {canMute && personId !== null ? (
        <ListSection>
          <AvalonWorkToggleRow
            label="Mute notifications"
            value={muted}
            onValueChange={(next) =>
              void runMute(
                { environmentId, input: { chatId, muted: next } },
                AVALON_CHATS_MUTE.failed(next),
              ).then(props.onChanged)
            }
          />
          {canPin ? (
            <AvalonWorkToggleRow
              label={AVALON_CHATS_PIN.setting}
              value={avalonChatPinned(group, new Set([personId]))}
              onValueChange={(next) =>
                void runPin(
                  { environmentId, input: { chatId, pinned: next } },
                  AVALON_CHATS_PIN.failed(next),
                ).then(props.onChanged)
              }
            />
          ) : null}
        </ListSection>
      ) : null}
      {problem === null ? null : <ErrorBanner message={problem} />}
      <ListSection title={resolve(AVALON_GROUP_FORM.readers)} footer={membersFooter}>
        {members.map((member, index) => {
          // Say why Remove isn't there.
          const stays = removable(member) && member.holdsTask;
          const asking = current?.kind === "remove" && current.memberId === member.memberId;
          const removing = busy === member.memberId;
          const detail = choosesAnswerer && member.answers ? null : member.detail;
          const holderNote = stays ? resolve(AVALON_TASK_DISCUSS_COPY.holderStays) : null;
          return (
            <View
              key={member.memberId}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRowLayout
                label={member.name}
                description={[detail, holderNote].filter(Boolean).join("\n") || undefined}
                leading={<AvalonAvatar avatar={member.avatar} size="small" />}
                detail={removing ? "Removing…" : undefined}
                accessory={
                  mayRemove(member) && !removing && !asking ? (
                    <Button
                      label="Remove"
                      tone="text"
                      size="compact"
                      accessibilityLabel={`Remove ${member.name}`}
                      disabled={busy !== null}
                      onPress={() =>
                        setConfirming({ kind: "remove", chatId, memberId: member.memberId })
                      }
                    />
                  ) : undefined
                }
              />
              {asking ? (
                <View className="px-3 pb-3">
                  <AvalonInlineConfirm
                    {...avalonRemoveMemberWords(gt, {
                      name: member.name,
                      group: title,
                      agent: member.kind === "lead",
                      returns: !member.retired && group.invoiceReaders === undefined,
                    })}
                    disabled={busy !== null}
                    onConfirm={() => {
                      setConfirming(null);
                      remove(member);
                    }}
                    onCancel={() => setConfirming(null)}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
        {takesAdds ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={
                group.invoiceReaders === undefined
                  ? AVALON_GROUP_FORM.addMembers
                  : resolve(AVALON_GROUP_FORM.inviteReaders)
              }
              icon="plus"
              disabled={busy !== null}
              onPress={() =>
                navigation.navigate("AvalonGroupForm", { environmentId, orgId, chatId })
              }
            />
          </View>
        ) : null}
      </ListSection>
      {choosesAnswerer ? (
        <ListSection
          {...(onlyWhenNamed
            ? {
                footer: resolve(AVALON_GROUP_FORM.onlyWhenNamedHint),
              }
            : silent === null
              ? {}
              : {
                  footer: `${silent.name} is retired, so nobody answers until you choose another agent.`,
                })}
        >
          <Menu
            title={resolve(AVALON_GROUP_FORM.answers)}
            accessibilityRole="button"
            accessibilityLabel={resolve(AVALON_GROUP_FORM.answers)}
            actions={[
              ...answerers.map((lead) => ({
                id: lead.memberId,
                title: lead.name,
                state: !onlyWhenNamed && lead.answers ? ("on" as const) : ("off" as const),
              })),
              {
                id: "__only_when_named__",
                title: resolve(AVALON_GROUP_FORM.onlyWhenNamed),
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
                label={resolve(AVALON_GROUP_FORM.answers)}
                detail={
                  onlyWhenNamed
                    ? resolve(AVALON_GROUP_FORM.onlyWhenNamed)
                    : (answerers.find((lead) => lead.answers)?.name ?? "…")
                }
                disabled={busy !== null}
              />
            </View>
          </Menu>
        </ListSection>
      ) : null}
      {pageConfirm !== null ? (
        <AvalonInlineConfirm
          {...pageConfirm}
          onConfirm={() => {
            setConfirming(null);
            pageConfirm.onConfirm();
          }}
          onCancel={() => setConfirming(null)}
        />
      ) : null}
      {canChange && pageConfirm === null && (!taskChat || canClear) ? (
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
