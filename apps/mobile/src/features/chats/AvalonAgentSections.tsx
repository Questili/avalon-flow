import { useAvalonChatCaps } from "@t3tools/client-runtime/avalon/react/avalonLevelHooks";
import { avalonHookApp } from "./state/avalonHookApp";
import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_AGENT_PAGE,
  avalonAgentPageFolds,
  avalonAgentQuietLine,
} from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonCheckInLine } from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonAgentPage, AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import type { AvalonCheckIn } from "@t3tools/contracts/avalonPulse";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import {
  AvalonAgentEffortAdvice,
  AvalonAgentEffortRow,
  AvalonAgentModelRow,
  avalonPickedModel,
  useAvalonAgentModelOptions,
} from "./AvalonAgentModelRow";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonWorkToggleRow } from "./components/AvalonWorkToggleRow";
import { AvalonAgentChanged } from "./AvalonAgentChanged";
import { avalonClient, refreshAvalonAgents } from "./state/avalonClient";

// Each fold's rows sit under its title row.
const ROW = "border-t border-border-subtle";

/**
 * One agent as owner-level people see it: notifications/pin on top, what it is for, instructions,
 * check-ins, what it reaches and playbooks in the main view, and Pause plus rarer controls under
 * Advanced. The current model and effort are editable above the folds.
 */
export function AvalonAgentSections(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly lead: AvalonLeadProfile;
  /** The viewer's mute and pin for its chat. */
  readonly top?: ReactNode;
  /** What it is for and the viewer's instructions. */
  readonly middle?: ReactNode;
  /** Rarer actions the screen adds at the end of Advanced: who can message, clear, retire. */
  readonly advanced?: ReactNode;
}) {
  const gt = useGT();
  const { environmentId, orgId, lead } = props;
  const seesConnections = useAtomValue(avalonClient.connectionAdd.permissionAtom(environmentId));
  const caps = useAvalonChatCaps(avalonHookApp, environmentId, lead, useMessages());
  const pageAtom = avalonClient.agentPage({
    environmentId,
    input: { orgId, agentId: lead.agentId },
  });
  const result = useAtomValue(pageAtom);
  const checkInsRead = useAtomValue(avalonClient.checkIns({ environmentId, input: { orgId } }));
  // What was last read stays up while a change is read again.
  const page = Option.getOrNull(AsyncResult.value(result));
  const changed = () => {
    appAtomRegistry.refresh(pageAtom);
    refreshAvalonAgents(environmentId, orgId);
  };
  const heldCheckIns = Option.getOrNull(AsyncResult.value(checkInsRead));
  const checkIns =
    heldCheckIns?.checkIns.filter((checkIn) => checkIn.agentId === lead.agentId) ?? null;
  const folds = page === null ? [] : avalonAgentPageFolds(page, checkIns?.length ?? null);
  const advancedSummary = [AVALON_AGENT_PAGE.pause, ...folds.map((fold) => fold.title)].join(", ");
  return (
    <>
      {page === null ? null : (
        <>
          {page.profile.paused === undefined ? null : (
            <Pause environmentId={environmentId} orgId={orgId} page={page} onChanged={changed} />
          )}
          <AgentModel environmentId={environmentId} page={page} onChanged={changed} />
        </>
      )}
      {props.top}
      {page === null && AsyncResult.isFailure(result) ? (
        <AvalonLoadFailed
          variant="card"
          title={AVALON_AGENT_PAGE.loadFailed}
          cause={result}
          onRetry={() => appAtomRegistry.refresh(pageAtom)}
        />
      ) : null}
      {props.middle}
      {page === null ? (
        AsyncResult.isFailure(result) ? null : (
          <View
            className="items-center py-8"
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading this agent"
          >
            <AppActivityIndicator />
          </View>
        )
      ) : (
        <>
          <CheckIns
            environmentId={environmentId}
            orgId={orgId}
            page={page}
            checkIns={checkIns ?? []}
          />
          {seesConnections || page.connections.length > 0 ? <Reach page={page} /> : null}
          <Playbooks environmentId={environmentId} orgId={orgId} page={page} />
        </>
      )}
      <AvalonPageFold title={gt`Advanced`} summary={advancedSummary}>
        {page === null ? null : (
          <>
            {page.profile.paused === undefined ? (
              <Pause environmentId={environmentId} orgId={orgId} page={page} onChanged={changed} />
            ) : null}
            {folds.map((fold) =>
              fold.id === "changed" && page.changed !== undefined ? (
                <AvalonFoldSection key={fold.id} title={fold.title} summary={fold.summary}>
                  <AvalonAgentChanged
                    environmentId={environmentId}
                    orgId={orgId}
                    agentId={lead.agentId}
                    changed={page.changed}
                    onChanged={changed}
                  />
                </AvalonFoldSection>
              ) : null,
            )}
          </>
        )}
        {caps.rows.map((row) => (
          <ListSection key={row.chatId} title={row.title} footer={row.detail ?? undefined}>
            <Button
              tone="text"
              label={row.label}
              disabled={caps.busy}
              onPress={() => void row.act()}
            />
            {row.confirming ? (
              <Button tone="text" label={gt`Cancel`} disabled={caps.busy} onPress={caps.cancel} />
            ) : null}
          </ListSection>
        ))}
        {caps.failed ? (
          <Text textRole="footnote" className="text-danger-foreground">
            {AVALON_AGENT_PAGE.changeFailed}
          </Text>
        ) : null}
        {props.advanced}
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {[
            page?.teamAgent === true ? AVALON_AGENT_PAGE.teamAgentDetail : null,
            gt`Character is set on your computer.`,
          ]
            .filter((line) => line !== null)
            .join(" ")}
        </Text>
      </AvalonPageFold>
    </>
  );
}

function Empty(props: { readonly text: string }) {
  return (
    <View className="px-4 py-3">
      <Text textRole="body" className="text-foreground-muted">
        {props.text}
      </Text>
    </View>
  );
}

function CheckIns(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
  readonly checkIns: ReadonlyArray<AvalonCheckIn>;
}) {
  const { environmentId, orgId, page } = props;
  const navigation = useNavigation();
  return (
    <ListSection
      title={AVALON_AGENT_PAGE.checkIns}
      footer={avalonAgentQuietLine(page.quietHours) ?? undefined}
    >
      {props.checkIns.length === 0 ? (
        <Empty text={AVALON_AGENT_PAGE.checkInsNone} />
      ) : (
        props.checkIns.map((checkIn, index) => (
          <View key={checkIn.scheduleId} className={index > 0 ? ROW : undefined}>
            <ListRow
              label={`${checkIn.title}${checkIn.on ? "" : " (off)"}`}
              description={avalonCheckInLine(checkIn).replace(` · ${checkIn.agentName}`, "")}
              onPress={() =>
                navigation.navigate("AvalonCheckInForm", {
                  environmentId,
                  orgId,
                  checkIn: checkIn.scheduleId,
                })
              }
            />
          </View>
        ))
      )}
    </ListSection>
  );
}

function Reach(props: { readonly page: AvalonAgentPage }) {
  const { page } = props;
  return (
    <ListSection title={AVALON_AGENT_PAGE.reach} footer={AVALON_AGENT_PAGE.reachDetail}>
      {page.connections.length === 0 ? (
        <Empty text={AVALON_AGENT_PAGE.reachNone} />
      ) : (
        page.connections.map((connection, index) => (
          // Labels can repeat and carry no id here; the host's order is stable.
          // oxlint-disable-next-line react/no-array-index-key
          <View key={index} className={index > 0 ? ROW : undefined}>
            <ListRowLayout
              label={connection.label}
              description={
                connection.account === connection.label
                  ? undefined
                  : (connection.account ?? undefined)
              }
              detail={connection.paused ? "Paused" : undefined}
            />
          </View>
        ))
      )}
    </ListSection>
  );
}

function Playbooks(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
}) {
  const { environmentId, orgId, page } = props;
  const navigation = useNavigation();
  return (
    <ListSection title={AVALON_AGENT_PAGE.playbooks} footer={AVALON_AGENT_PAGE.playbooksDetail}>
      {page.playbooks.length === 0 ? (
        <Empty text={AVALON_AGENT_PAGE.playbooksNone} />
      ) : (
        page.playbooks.map((playbook, index) => (
          <View key={playbook.key} className={index > 0 ? ROW : undefined}>
            <ListRow
              label={playbook.title}
              onPress={() =>
                navigation.navigate("AvalonDoc", { environmentId, orgId, doc: playbook.key })
              }
            />
          </View>
        ))
      )}
    </ListSection>
  );
}

function Pause(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly page: AvalonAgentPage;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, page } = props;
  const lead = page.profile;
  const canPause = useAtomValue(avalonClient.leadPause.permissionAtom(environmentId));
  const pause = useAtomCommand(avalonClient.leadPause, { reportFailure: false });
  const resume = useAtomCommand(avalonClient.leadResume, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!canPause || lead.retired !== undefined) return null;
  const paused = lead.paused !== undefined;
  const change = (next: boolean) => {
    setBusy(true);
    void (next ? pause : resume)({
      environmentId,
      input: { orgId, agentId: lead.agentId },
    }).then((outcome) => {
      setBusy(false);
      setProblem(
        AsyncResult.isFailure(outcome)
          ? avalonFailureText(
              squashAtomCommandFailure(outcome),
              AVALON_AGENT_PAGE.changeFailed,
              undefined,
              m,
            )
          : null,
      );
      props.onChanged();
    });
  };
  if (paused)
    return (
      <ListSection footer={problem ?? undefined}>
        <View className="gap-2 px-4 py-3">
          <Text>{AVALON_AGENT_PAGE.pausedLine(lead.name)}</Text>
          <Button
            label={AVALON_AGENT_PAGE.resume}
            loading={busy}
            disabled={busy}
            onPress={() => change(false)}
          />
        </View>
      </ListSection>
    );
  return (
    <ListSection footer={problem ?? undefined}>
      <AvalonWorkToggleRow
        icon="pause"
        label={`${AVALON_AGENT_PAGE.pause} ${lead.name}`}
        value={false}
        disabled={busy}
        onValueChange={change}
      />
    </ListSection>
  );
}

function AgentModel(props: {
  readonly environmentId: EnvironmentId;
  readonly page: AvalonAgentPage;
  readonly onChanged: () => void;
}) {
  const { environmentId, page } = props;
  const { agentId, orgId } = page.profile;
  const { modelOptions, checking } = useAvalonAgentModelOptions(environmentId);
  const allowed = useAtomValue(avalonClient.leadUpdate.permissionAtom(environmentId));
  const update = useAtomCommand(avalonClient.leadUpdate, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const m = useMessages();
  const disabled = !allowed || page.profile.retired !== undefined || busy || checking;
  const choose = async (model: AvalonAgentPage["model"]) => {
    if (disabled) return;
    setBusy(true);
    const outcome = await update({ environmentId, input: { orgId, agentId, model } });
    setBusy(false);
    setError(
      AsyncResult.isFailure(outcome)
        ? avalonFailureText(
            squashAtomCommandFailure(outcome),
            AVALON_AGENT_PAGE.modelFailed,
            undefined,
            m,
          )
        : null,
    );
    props.onChanged();
  };
  return (
    <View className="gap-1">
      <ListSection footer={error ?? page.modelNote ?? AVALON_AGENT_PAGE.modelDetail}>
        <AvalonAgentModelRow
          label={AVALON_AGENT_PAGE.model}
          value={page.model}
          options={modelOptions}
          disabled={disabled}
          onPick={(selection) => void choose(avalonPickedModel(modelOptions, selection))}
        />
        <AvalonAgentEffortRow
          label={AVALON_AGENT_PAGE.effort}
          value={page.model}
          options={modelOptions}
          disabled={disabled}
          onPick={(selection) => void choose(selection)}
        />
      </ListSection>
      <AvalonAgentEffortAdvice value={page.model} options={modelOptions} />
    </View>
  );
}
