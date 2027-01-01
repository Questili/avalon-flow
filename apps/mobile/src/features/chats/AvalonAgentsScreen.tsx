import { useGT, useMessages } from "gt-react-native";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_RESTORE_ACTION,
  AVALON_RETIRED_LABEL,
  avalonAgentGroups,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import {
  avalonAgentRowLine,
  AVALON_AGENTS_COPY,
} from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  AVALON_DAILY_LIMIT,
  avalonDailyLimitWaiting,
} from "@t3tools/client-runtime/avalon/avalonBudget";
import { avalonCount } from "@t3tools/client-runtime/avalon/avalonCount";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_SET_UP_ON_COMPUTER } from "@t3tools/client-runtime/avalon/avalonNavigation";
import {
  AVALON_COMPANY_CHAT_COPY,
  AVALON_TEAM_AGENT_COPY,
  avalonTeamAgentChoices,
  avalonTeamAgentLabel,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { avalonTeamAgentDetail } from "@t3tools/client-runtime/avalon/avalonReach";
import { AvalonOrgId, type AvalonAgentId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "./components/AvalonMenu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonNeedsAiLine } from "./components/AvalonIntro";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { appAtomRegistry } from "../../state/atom-registry";
import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { avalonClient } from "./state/avalonClient";
import { useAvalonWorkingAgents } from "./state/useAvalonInbox";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonRetiredWhenNow, useAvalonAgentRetire } from "./state/useAvalonAgentRetire";

const noBudgetAtom = Atom.make(AsyncResult.initial<never, never>());

export type AvalonAgentsParams = { readonly environmentId: string; readonly orgId: string };

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Every agent the owner has made: what each is for, a way to open one, and a way to add another. */
export function AvalonAgentsScreen({ route }: StaticScreenProps<AvalonAgentsParams>) {
  const gt = useGT();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <AvalonAgentsFrame>
        <EmptyState
          variant="plain"
          title={gt`This link doesn't open anything`}
          detail={gt`Open Agents from Settings.`}
        />
      </AvalonAgentsFrame>
    );
  }
  return <AvalonAgentsBody environmentId={environmentId} orgId={orgId} />;
}

function AvalonAgentsFrame(props: {
  readonly onAdd?: (() => void) | undefined;
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={gt`Agents`}
        onBack={() => navigation.goBack()}
        {...(props.onAdd === undefined
          ? {}
          : {
              actions: [
                {
                  accessibilityLabel: gt`New agent`,
                  icon: "plus",
                  primary: true,
                  onPress: props.onAdd,
                },
              ],
            })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonAgentsBody(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  // Only a session that may restore an agent asks the host for the retired ones.
  const canRestore = useAtomValue(avalonClient.leadRestore.permissionAtom(environmentId));
  const working = useAvalonWorkingAgents(environmentId, orgId);
  const atom = canRestore
    ? avalonClient.agents({ environmentId, orgId })
    : avalonClient.leads({ environmentId, input: { orgId } });
  const result = useAtomValue(atom);
  const canAdd = useAtomValue(avalonClient.leadCreate.permissionAtom(environmentId));
  const retire = useAvalonAgentRetire(environmentId);
  // Work the daily limit holds shows on its agent's row; the limit itself is set on the computer.
  const budget = useAtomValue(
    canAdd ? avalonClient.budget({ environmentId, input: { orgId } }) : noBudgetAtom,
  );
  const held = new Map(
    avalonDailyLimitWaiting(Option.getOrNull(AsyncResult.value(budget))).map((agent) => [
      agent.agentId,
      agent.line,
    ]),
  );
  // What was last read stays up while a change is read again.
  const all = Option.getOrNull(AsyncResult.value(result))?.leads ?? null;
  const groups = all === null ? null : avalonAgentGroups(all);
  const agents = groups?.active ?? null;
  const retired = groups?.retired ?? [];
  const add = canAdd
    ? () => navigation.navigate("AvalonLeadForm", { environmentId, orgId })
    : undefined;
  return (
    <AvalonAgentsFrame onAdd={add}>
      <AvalonNeedsAiLine target={{ environmentId, orgId }} />
      {canAdd ? <AvalonTalkToRows environmentId={environmentId} orgId={orgId} /> : null}
      {agents === null ? (
        AsyncResult.isFailure(result) ? (
          <AvalonLoadFailed
            title={AVALON_AGENTS_COPY.loadFailedTitle}
            cause={result}
            onRetry={() => appAtomRegistry.refresh(atom)}
          />
        ) : (
          <View
            className="items-center py-6"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={gt`Loading agents`}
          >
            <AppActivityIndicator />
          </View>
        )
      ) : agents.length === 0 && retired.length === 0 ? (
        <EmptyState
          variant="plain"
          title={AVALON_AGENTS_COPY.noneTitle}
          detail={AVALON_AGENTS_COPY.explain}
          {...(add === undefined ? {} : { actionLabel: gt`New agent`, onAction: add })}
        />
      ) : (
        <ListSection>
          {agents.map((agent) => (
            <ListRow
              key={agent.agentId}
              leading={<AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="small" />}
              label={agent.name}
              description={[avalonAgentRowLine(agent), held.get(agent.agentId) ?? null]
                .filter((line) => line !== null)
                .join("\n")}
              {...(agent.paused !== undefined
                ? { detail: gt`Paused` }
                : held.has(agent.agentId)
                  ? { detail: AVALON_DAILY_LIMIT.waiting }
                  : working.has(agent.agentId)
                    ? { detail: gt`Working` }
                    : {})}
              onPress={() =>
                navigation.navigate("AvalonLead", { environmentId, orgId, agentId: agent.agentId })
              }
            />
          ))}
        </ListSection>
      )}
      {retired.length === 0 ? null : (
        <AvalonFoldSection
          title={AVALON_RETIRED_LABEL}
          summary={avalonCount(retired.length, "agent", "agents")}
        >
          {retired.map((agent) => (
            <ListRow
              key={agent.agentId}
              leading={<AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="small" />}
              label={agent.name}
              description={avalonRetiredWhenNow(agent.retired?.at)}
              detail={retire.busy === agent.agentId ? gt`Restoring…` : AVALON_RESTORE_ACTION}
              disabled={retire.busy !== null}
              onPress={() => retire.restore(agent)}
            />
          ))}
          <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
            {gt`A retired agent's chats, tasks and what it remembers are kept. Restoring it starts its reminders and scheduled tasks again.`}
          </Text>
        </AvalonFoldSection>
      )}
      {canAdd && agents !== null && agents.length > 0 ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {m(AVALON_SET_UP_ON_COMPUTER.agents)}
        </Text>
      ) : null}
    </AvalonAgentsFrame>
  );
}

/**
 * The agent every teammate can chat with, and the one that answers in the company chat, or Off:
 * the first choices on the Agents page, as in Settings › Team on a computer.
 */
function AvalonTalkToRows(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const { environmentId, orgId } = props;
  const leadsAtom = avalonClient.leads({ environmentId, input: { orgId } });
  const list = Option.getOrNull(AsyncResult.value(useAtomValue(leadsAtom)));
  const refresh = useAtomRefresh(leadsAtom);
  const canSetTeam = useAtomValue(avalonClient.teamAgentSet.permissionAtom(environmentId));
  const canSetCompany = useAtomValue(avalonClient.groupSetCompany.permissionAtom(environmentId));
  const setTeam = useAtomCommand(avalonClient.teamAgentSet, { reportFailure: false });
  const setCompany = useAtomCommand(avalonClient.groupSetCompany, { reportFailure: false });
  const reach = useAtomValue(avalonClient.reach({ environmentId, input: { orgId } }));
  const leads = list?.leads ?? null;
  const teamAgent = list?.teamAgentId ?? null;
  return (
    <>
      <AvalonTalkToRow
        icon="bubble.left.and.bubble.right"
        copy={AVALON_TEAM_AGENT_COPY}
        footer={avalonTeamAgentDetail(Option.getOrNull(AsyncResult.value(reach)), teamAgent)}
        leads={leads}
        current={teamAgent}
        suggest
        canSet={canSetTeam}
        set={(agentId) => setTeam({ environmentId, input: { orgId, agentId } })}
        refresh={refresh}
      />
      {canSetCompany ? (
        <AvalonTalkToRow
          icon="person.2"
          copy={AVALON_COMPANY_CHAT_COPY}
          footer={AVALON_COMPANY_CHAT_COPY.detail}
          leads={leads}
          current={list?.companyChat?.leadAgentId ?? null}
          canSet
          set={(leadAgentId) => setCompany({ environmentId, input: { orgId, leadAgentId } })}
          refresh={refresh}
        />
      ) : null}
    </>
  );
}

function AvalonTalkToRow(props: {
  readonly icon: ComponentProps<typeof SettingsRow>["icon"];
  readonly copy: { readonly label: string; readonly failed: string };
  readonly footer: string;
  /** Null until the host has answered. */
  readonly leads: ReadonlyArray<AvalonLeadProfile> | null;
  readonly current: AvalonAgentId | null;
  readonly suggest?: boolean;
  readonly canSet: boolean;
  readonly set: (agentId: AvalonAgentId | null) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly refresh: () => void;
}) {
  const m = useMessages();
  const { copy, current, leads } = props;
  const choices = avalonTeamAgentChoices(leads ?? []);
  return (
    <SettingsSection footer={props.footer}>
      <Menu
        actions={choices.map((choice) => ({
          id: choice.agentId ?? "off",
          title: choice.label,
          ...(props.suggest === true && choice.suggested
            ? { subtitle: AVALON_TEAM_AGENT_COPY.suggested }
            : {}),
          state: choice.agentId === current ? ("on" as const) : ("off" as const),
        }))}
        onPressAction={({ nativeEvent }) => {
          const picked = choices.find((choice) => (choice.agentId ?? "off") === nativeEvent.event);
          if (picked === undefined || picked.agentId === current) return;
          void props.set(picked.agentId).then((outcome) => {
            if (AsyncResult.isFailure(outcome))
              Dialog.alert(
                avalonFailureText(squashAtomCommandFailure(outcome), copy.failed, undefined, m),
              );
            props.refresh();
          });
        }}
      >
        <SettingsRow
          labelWholeWords
          icon={props.icon}
          label={copy.label}
          value={leads === null ? "…" : avalonTeamAgentLabel(leads, current)}
          valuePosition="trailing"
          disabled={!props.canSet || leads === null}
        />
      </Menu>
    </SettingsSection>
  );
}
