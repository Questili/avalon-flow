import { useMessages } from "gt-react-native";
import { AVALON_AGENT_PAGE } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AvalonOrgId,
  type AvalonChatId,
  type AvalonChatSummary,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadContact, AvalonManagedLead } from "@t3tools/contracts/avalonLead";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  avalonAgentArea,
  avalonAgentInHand,
  avalonLeadContactAbout,
  AVALON_AGENT_CHAT_PRIVACY,
  avalonLeadTrackingDetail,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  AVALON_RETIRE_ACTION,
  AVALON_RETIRE_NEXT_TEAM_AGENT,
  avalonAgentGroups,
  avalonManagedAgents,
  avalonRestoreCopy,
  avalonNextTeamAgentChoices,
  avalonRetireOffer,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { AVALON_CHAT_COPY, avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLEAR_CHAT_ACTION,
  AVALON_CLEAR_CHAT_DONE,
  AVALON_CLEAR_CHAT_TITLE,
  avalonClearChatBody,
  avalonClearChatKept,
  avalonOwnsDirectChat,
} from "@t3tools/client-runtime/avalon/avalonClearChat";
import { AVALON_CHATS_PIN } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  avalonAgentAvatar,
  avalonChatMuted,
  avalonChatPinned,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useAvalonPendingGuard } from "@t3tools/client-runtime/avalon/react/avalonPendingGuard";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Menu } from "./components/AvalonMenu";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonAgentSections } from "./AvalonAgentSections";
import { AvalonAgentInstructions } from "./AvalonAgentInstructions";
import { AvalonAgentReachSection } from "./AvalonReachSections";
import { avalonClient } from "./state/avalonClient";
import { avalonWaiting } from "./state/avalonWaiting";
import { useAvalonWorkingAgents } from "./state/useAvalonInbox";
import { useAvalonWorkDirectory } from "./state/useAvalonWork";
import { avalonRetiredWhenNow, useAvalonAgentRetire } from "./state/useAvalonAgentRetire";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { AvalonWorkToggleRow } from "./components/AvalonWorkPieces";

export type AvalonLeadParams = {
  /** Still sent from a chat's header; the page is the same from anywhere. */
  readonly fromChat?: boolean;
  readonly environmentId: string;
  readonly orgId: string;
  readonly agentId: string;
};

const avalonSentenceParts = (parts: ReadonlyArray<string | null>) =>
  parts.filter((part) => part !== null).join(" · ") || null;

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/**
 * A lead as its owner sees it: who it is, what it is for, what it has in hand and who can message
 * it, with the rest folded. A person let message someone else's lead sees its name and what its
 * owner wrote for them.
 */
export function AvalonLeadScreen({ route }: StaticScreenProps<AvalonLeadParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title="Agent details" onClose={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <AvalonScrollView
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 16 }}
          >
            <EmptyState
              variant="plain"
              title="This link doesn't name an agent"
              detail="Open an agent from its chat."
            />
          </AvalonScrollView>
        </ScreenContent>
      </View>
    );
  }
  return (
    <AvalonLeadBody environmentId={environmentId} orgId={orgId} agentId={route.params.agentId} />
  );
}

/**
 * One page in three tiers, opened the same from a chat or from Agents: who it is with Pause, mute
 * and pin; what it is for and the viewer's instructions; the rest under Advanced.
 */
function AvalonLeadBody(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentId: string;
}) {
  const navigation = useNavigation();
  const { environmentId, orgId, agentId } = props;
  // The owner's list keeps their retired agents, so one still has details and a way back.
  const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
  const canRetire = useAtomValue(avalonClient.leadRetire.permissionAtom(environmentId));
  const working = useAvalonWorkingAgents(environmentId, orgId);
  const names = useAvalonWorkDirectory({ environmentId, orgId }, true).names;
  const atom = canRestore
    ? avalonClient.agents({ environmentId, orgId })
    : avalonClient.leads({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const retire = useAvalonAgentRetire(environmentId);
  // What was last read stays up while a change is read again.
  const held = Option.getOrNull(AsyncResult.value(result));
  const managed = held === null ? [] : avalonManagedAgents(held);
  const lead = managed.find((entry) => entry.agentId === agentId) ?? null;
  const isRetired = lead?.retired !== undefined;
  // A retired agent takes no changes; it is restored first.
  const canEdit = useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId)) && !isRetired;
  const retireOffer =
    lead === null || held === null
      ? null
      : avalonRetireOffer(lead, avalonAgentGroups(managed).active.length);
  // Retiring the team agent first asks who teammates talk to instead.
  const nextChoices = held === null ? null : avalonNextTeamAgentChoices(held, agentId);
  const contact =
    lead === null ? (held?.contacts?.find((entry) => entry.agentId === agentId) ?? null) : null;
  const retireRow =
    lead === null ||
    !canRetire ||
    isRetired ||
    retireOffer === null ? null : retireOffer.offered ? (
      <ListSection>
        {nextChoices === null ? (
          <ListActionRow
            label={AVALON_RETIRE_ACTION}
            icon="archivebox"
            tone="danger"
            loading={retire.busy === lead.agentId}
            onPress={() => retire.retire(lead)}
          />
        ) : (
          <Menu
            title={AVALON_RETIRE_NEXT_TEAM_AGENT}
            accessibilityRole="button"
            accessibilityLabel={AVALON_RETIRE_ACTION}
            actions={nextChoices.map((next) => ({
              id: next.agentId,
              title: next.name,
            }))}
            onPressAction={({ nativeEvent }) => {
              const next = nextChoices.find((one) => one.agentId === nativeEvent.event);
              if (next !== undefined && retire.busy === null) retire.retire(lead, undefined, next);
            }}
          >
            <View pointerEvents="none" className="bg-grouped-card">
              <ListRowLayout
                label={AVALON_RETIRE_ACTION}
                icon="archivebox"
                tone="danger"
                disabled={retire.busy === lead.agentId || nextChoices.length === 0}
              />
            </View>
          </Menu>
        )}
      </ListSection>
    ) : (
      <Text textRole="footnote" className="px-4 text-foreground-muted">
        {retireOffer.why}
      </Text>
    );
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title="Agent details"
        onClose={() => navigation.goBack()}
        actions={
          lead === null || !canEdit
            ? undefined
            : [
                {
                  accessibilityLabel: `Edit ${lead.name}`,
                  icon: "pencil",
                  onPress: () =>
                    navigation.navigate("AvalonLeadForm", { environmentId, orgId, agentId }),
                },
              ]
        }
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
        >
          {lead !== null ? (
            <>
              <AvalonLeadHeader lead={lead} working={working.has(lead.agentId)} />
              {isRetired && canRestore ? (
                <ListSection footer={avalonRestoreCopy(lead.name).detail}>
                  <ListActionRow
                    label="Restore agent"
                    icon="arrow.uturn.backward"
                    loading={retire.busy === lead.agentId}
                    onPress={() => retire.restore(lead)}
                  />
                </ListSection>
              ) : null}
              <AvalonAgentSections
                environmentId={environmentId}
                orgId={orgId}
                lead={lead}
                top={
                  // Mute, pin and clear are about the viewer's own chat with it.
                  lead.ownerChatId === undefined ? null : (
                    <AvalonLeadNotifications
                      environmentId={environmentId}
                      orgId={lead.orgId}
                      chatId={lead.ownerChatId}
                      pinnable={held?.teamAgentId !== agentId}
                    />
                  )
                }
                middle={
                  <>
                    <AvalonLeadCharterView lead={lead} names={names} />
                    <AvalonAgentInstructions
                      environmentId={environmentId}
                      orgId={orgId}
                      agentId={lead.agentId}
                      name={lead.name}
                      retired={isRetired}
                    />
                  </>
                }
                advanced={
                  <>
                    {isRetired ? null : (
                      <AvalonAgentReachSection environmentId={environmentId} lead={lead} />
                    )}
                    {lead.ownerChatId === undefined ? null : (
                      <AvalonLeadClearChat
                        environmentId={environmentId}
                        orgId={lead.orgId}
                        chatId={lead.ownerChatId}
                        remembers={lead.name}
                      />
                    )}
                    {retireRow}
                  </>
                }
              />
            </>
          ) : contact !== null ? (
            <>
              <AvalonLeadContactView contact={contact} />
              <AvalonLeadNotifications
                environmentId={environmentId}
                orgId={contact.orgId}
                chatId={contact.chatId}
                pinnable={held?.teamAgentId !== agentId}
              />
              <AvalonAgentInstructions
                environmentId={environmentId}
                orgId={contact.orgId}
                agentId={contact.agentId}
                name={contact.name}
              />
              <AvalonLeadClearChat
                environmentId={environmentId}
                orgId={contact.orgId}
                chatId={contact.chatId}
                remembers={null}
              />
            </>
          ) : held === null && !AsyncResult.isFailure(result) ? (
            <View
              className="items-center py-6"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Loading agent"
            >
              <AppActivityIndicator />
            </View>
          ) : held === null ? (
            <AvalonLoadFailed
              title={AVALON_AGENT_PAGE.loadFailed}
              cause={result}
              onRetry={() => appAtomRegistry.refresh(atom)}
            />
          ) : (
            <EmptyState
              variant="plain"
              title="Not one of your agents"
              detail="Only the person who set up an agent can see its details."
            />
          )}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

/** Read at render: a mute only ends when its time passes, and a re-render reads it again. */
const mutedNow = (chat: AvalonChatSummary, personId: string) =>
  avalonChatMuted(chat, new Set([personId]), Date.now());

/** The viewer's mute and pin for their chat with this lead; nothing until both are known. */
function AvalonLeadNotifications(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  /** The main agent's chat is always on top, so it offers no pin. */
  readonly pinnable: boolean;
}) {
  const { environmentId } = props;
  const host = useAvalonHostAt(environmentId);
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(environmentId));
  const m = useMessages();
  const runMute = useAtomCommand(avalonClient.mute, m(AVALON_CHAT_COPY.muting));
  const canPin = useAtomValue(avalonClient.pin.permissionAtom(environmentId)) && props.pinnable;
  const runPin = useAtomCommand(avalonClient.pin, AVALON_CHATS_PIN.failed);
  const { personId } = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const chat =
    inbox._tag === "Success"
      ? inbox.value.value.chats.find((held) => held.chatId === props.chatId)
      : undefined;
  if (!canMute || chat === undefined || personId === null) return null;
  const muted = mutedNow(chat, personId);
  return (
    <ListSection>
      <AvalonWorkToggleRow
        label="Mute notifications"
        value={muted}
        onValueChange={(next) =>
          void runMute({ environmentId, input: { chatId: chat.chatId, muted: next } })
        }
      />
      {canPin ? (
        <AvalonWorkToggleRow
          label={AVALON_CHATS_PIN.setting}
          value={avalonChatPinned(chat, new Set([personId]))}
          onValueChange={(next) =>
            void runPin({ environmentId, input: { chatId: chat.chatId, pinned: next } })
          }
        />
      ) : null}
    </ListSection>
  );
}

/** Empties the viewer's chat with this lead, once they confirm; the chat behind shows it. */
function AvalonLeadClearChat(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  /** The viewer's own lead, which keeps what it remembers; null for someone else's lead. */
  readonly remembers: string | null;
}) {
  const { environmentId } = props;
  const navigation = useNavigation();
  const host = useAvalonHostAt(environmentId);
  const inbox = useAtomValue(avalonClient.inbox({ environmentId, input: {} }));
  const canClear = useAtomValue(avalonClient.clear.permissionAtom(environmentId));
  const runClear = useAtomCommand(avalonClient.clear, "Clearing this chat");
  const preview = useAtomCommand(avalonClient.clearPreview, { reportFailure: false });
  const pending = useAvalonPendingGuard();
  const { personId } = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const chat =
    inbox._tag === "Success"
      ? inbox.value.value.chats.find((held) => held.chatId === props.chatId)
      : undefined;
  // The host decides again on the call; this only hides what it would refuse.
  if (!canClear || chat === undefined || !avalonOwnsDirectChat(chat.kind, chat.members, personId))
    return null;
  return (
    <ListSection>
      <ListActionRow
        label={AVALON_CLEAR_CHAT_ACTION}
        icon="trash"
        tone="danger"
        loading={pending.busy}
        onPress={() =>
          void pending.run(async () => {
            // The confirm says what a doc keeps, so it opens once the host has said.
            const asked = await preview({
              environmentId,
              input: { chatId: chat.chatId, preview: true },
            });
            Dialog.confirm({
              title: AVALON_CLEAR_CHAT_TITLE,
              message: avalonClearChatBody(
                props.remembers,
                AsyncResult.isSuccess(asked) ? asked.value.keptFiles : undefined,
                "unknown",
              ),
              confirmText: AVALON_CLEAR_CHAT_ACTION,
              destructive: true,
              onConfirm: () =>
                void pending.run(async () => {
                  const result = await runClear({
                    environmentId,
                    input: { chatId: chat.chatId },
                  });
                  if (!AsyncResult.isSuccess(result)) return;
                  void avalonWaiting.clearChat(environmentId, chat.chatId);
                  const kept = avalonClearChatKept(result.value.keptFiles);
                  if (kept !== null) Dialog.alert(AVALON_CLEAR_CHAT_DONE, kept);
                  navigation.goBack();
                }),
            });
          })
        }
      />
    </ListSection>
  );
}

/** A lead someone else set up, as a person let message it sees it. */
function AvalonLeadContactView({ contact }: { readonly contact: AvalonLeadContact }) {
  const m = useMessages();
  return (
    <>
      <View className="items-center gap-3 pt-2">
        <AvalonAvatar avatar={avalonAgentAvatar(contact.agentId)} size="large" />
        <Text textRole="title" className="text-center font-t3-bold text-foreground">
          {contact.name}
        </Text>
      </View>
      <ListSection title="About" footer={m(AVALON_AGENT_CHAT_PRIVACY)}>
        <View className="px-4 py-3">
          <Text textRole="body" selectable className="text-foreground">
            {avalonLeadContactAbout(contact)}
          </Text>
        </View>
      </ListSection>
    </>
  );
}

/** Who the agent is and what it is doing now, at the top of its page. */
function AvalonLeadHeader(props: { readonly lead: AvalonManagedLead; readonly working: boolean }) {
  const { lead } = props;
  const retired = lead.retired;
  const detail = avalonSentenceParts([
    avalonAgentArea(lead),
    retired !== undefined
      ? avalonRetiredWhenNow(retired.at)
      : lead.paused !== undefined
        ? "Paused"
        : props.working
          ? "Working now"
          : null,
  ]);
  return (
    <View className="items-center gap-3 pt-2">
      <AvalonAvatar avatar={avalonAgentAvatar(lead.agentId)} size="large" />
      <View className="items-center gap-1">
        <Text textRole="title" className="text-center font-t3-bold text-foreground">
          {lead.name}
        </Text>
        {detail === null ? null : (
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {detail}
          </Text>
        )}
      </View>
    </View>
  );
}

/** What it is for, and what it has in hand only when it holds something. */
function AvalonLeadCharterView(props: {
  readonly lead: AvalonManagedLead;
  readonly names: AvalonWorkNames | null;
}) {
  const { lead } = props;
  const charter = lead.charter.trim();
  const inHand = avalonAgentInHand(lead.tracking);
  return (
    <>
      <ListSection title="Responsible for">
        <View className="px-4 py-3">
          <Text
            textRole="body"
            selectable
            className={charter === "" ? "text-foreground-muted" : "text-foreground"}
          >
            {charter === "" ? AVALON_AGENT_PAGE.charterNone : charter}
          </Text>
        </View>
      </ListSection>
      {inHand.length === 0 ? null : (
        <ListSection title={lead.retired === undefined ? AVALON_AGENT_PAGE.activity : "On hold"}>
          {inHand.map((item, index) => (
            // Titles can repeat and items carry no id; the host's order is stable.
            <View
              key={item.record?.id ?? index}
              className={index === 0 ? undefined : "border-t border-border-subtle"}
            >
              <ListRowLayout
                label={item.title}
                description={
                  avalonLeadTrackingDetail(item, undefined, undefined, props.names) ?? undefined
                }
              />
            </View>
          ))}
        </ListSection>
      )}
    </>
  );
}

/** Also drawn from fixtures in the component catalog. */
export function AvalonLeadProfileView({
  lead,
  working = false,
  names = null,
}: {
  readonly lead: AvalonManagedLead;
  /** On a live run now, from the chat list (`avalonWorkingAgents`). */
  readonly working?: boolean;
  /** Who a waiting task waits on is named from these, as Tasks names them. */
  readonly names?: AvalonWorkNames | null;
}) {
  return (
    <>
      <AvalonLeadHeader lead={lead} working={working} />
      <AvalonLeadCharterView lead={lead} names={names} />
    </>
  );
}
