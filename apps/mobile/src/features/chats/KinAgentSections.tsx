import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_AGENT_PAGE,
  kinAgentPageFolds,
  kinAgentQuietLine,
} from "@t3tools/client-runtime/kin/kinAgentPage";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinCheckInLine } from "@t3tools/client-runtime/kin/kinCheckIns";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinAgentPage,
  KinCheckIn,
  KinLeadProfile,
  KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinPageFold } from "./components/KinPageFold";
import { KinFoldSection } from "./components/KinWorkPieces";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinWorkToggleRow } from "./components/KinWorkToggleRow";
import { KinAgentChanged } from "./KinAgentChanged";
import { kinClient, refreshKinAgents } from "./state/kinClient";

// Each fold's rows sit under its title row.
const ROW = "border-t border-border-subtle";

/**
 * One agent as owner-level people see it: notifications/pin on top, what it is for, instructions,
 * check-ins, what it reaches and playbooks in the main view, and Pause plus rarer controls under
 * Advanced. Character, model and effort are changed on the computer.
 */
export function KinAgentSections(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly lead: KinLeadProfile;
  /** The viewer's mute and pin for its chat. */
  readonly top?: ReactNode;
  /** What it is for and the viewer's instructions. */
  readonly middle?: ReactNode;
  /** Rarer actions the screen adds at the end of Advanced: who can message, clear, retire. */
  readonly advanced?: ReactNode;
}) {
  const gt = useGT();
  const { environmentId, orgId, lead } = props;
  const pageAtom = kinClient.agentPage({
    environmentId,
    input: { orgId, agentId: lead.agentId },
  });
  const result = useAtomValue(pageAtom);
  const checkInsRead = useAtomValue(kinClient.checkIns({ environmentId, input: { orgId } }));
  // What was last read stays up while a change is read again.
  const page = Option.getOrNull(AsyncResult.value(result));
  const changed = () => {
    appAtomRegistry.refresh(pageAtom);
    refreshKinAgents(environmentId, orgId);
  };
  const heldCheckIns = Option.getOrNull(AsyncResult.value(checkInsRead));
  const checkIns =
    heldCheckIns?.checkIns.filter((checkIn) => checkIn.agentId === lead.agentId) ?? null;
  const folds = page === null ? [] : kinAgentPageFolds(page, checkIns?.length ?? null);
  const advancedSummary = [KIN_AGENT_PAGE.pause, ...folds.map((fold) => fold.title)].join(", ");
  return (
    <>
      {props.top}
      {page === null && AsyncResult.isFailure(result) ? (
        <KinLoadFailed
          variant="card"
          title={KIN_AGENT_PAGE.loadFailed}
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
          <Reach page={page} />
          <Playbooks environmentId={environmentId} orgId={orgId} page={page} />
        </>
      )}
      <KinPageFold title={gt`Advanced`} summary={advancedSummary}>
        {page === null ? null : (
          <>
            <Pause environmentId={environmentId} orgId={orgId} page={page} onChanged={changed} />
            {folds.map((fold) =>
              fold.id === "changed" && page.changed !== undefined ? (
                <KinFoldSection key={fold.id} title={fold.title} summary={fold.summary}>
                  <KinAgentChanged
                    environmentId={environmentId}
                    orgId={orgId}
                    agentId={lead.agentId}
                    changed={page.changed}
                    onChanged={changed}
                  />
                </KinFoldSection>
              ) : null,
            )}
          </>
        )}
        {props.advanced}
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {[
            page?.teamAgent === true ? KIN_AGENT_PAGE.teamAgentDetail : null,
            KIN_AGENT_PAGE.setOnComputer,
          ]
            .filter((line) => line !== null)
            .join(" ")}
        </Text>
      </KinPageFold>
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
  readonly orgId: KinOrgId;
  readonly page: KinAgentPage;
  readonly checkIns: ReadonlyArray<KinCheckIn>;
}) {
  const { environmentId, orgId, page } = props;
  const navigation = useNavigation();
  return (
    <ListSection title={KIN_AGENT_PAGE.checkIns} footer={kinAgentQuietLine(page.quietHours)}>
      {props.checkIns.length === 0 ? (
        <Empty text={KIN_AGENT_PAGE.checkInsNone} />
      ) : (
        props.checkIns.map((checkIn, index) => (
          <View key={checkIn.scheduleId} className={index > 0 ? ROW : undefined}>
            <ListRow
              label={`${checkIn.title}${checkIn.on ? "" : " (off)"}`}
              description={kinCheckInLine(checkIn).replace(` · ${checkIn.agentName}`, "")}
              onPress={() =>
                navigation.navigate("KinCheckInForm", {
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

function Reach(props: { readonly page: KinAgentPage }) {
  const { page } = props;
  return (
    <ListSection title={KIN_AGENT_PAGE.reach} footer={KIN_AGENT_PAGE.reachDetail}>
      {page.connections.length === 0 ? (
        <Empty text={KIN_AGENT_PAGE.reachNone} />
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
  readonly orgId: KinOrgId;
  readonly page: KinAgentPage;
}) {
  const { environmentId, orgId, page } = props;
  const navigation = useNavigation();
  return (
    <ListSection title={KIN_AGENT_PAGE.playbooks} footer={KIN_AGENT_PAGE.playbooksDetail}>
      {page.playbooks.length === 0 ? (
        <Empty text={KIN_AGENT_PAGE.playbooksNone} />
      ) : (
        page.playbooks.map((playbook, index) => (
          <View key={playbook.key} className={index > 0 ? ROW : undefined}>
            <ListRow
              label={playbook.title}
              onPress={() =>
                navigation.navigate("KinDoc", { environmentId, orgId, doc: playbook.key })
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
  readonly orgId: KinOrgId;
  readonly page: KinAgentPage;
  readonly onChanged: () => void;
}) {
  const m = useMessages();
  const { environmentId, orgId, page } = props;
  const lead = page.profile;
  const canPause = useAtomValue(kinClient.leadPause.permissionAtom(environmentId));
  const pause = useAtomCommand(kinClient.leadPause, { reportFailure: false });
  const resume = useAtomCommand(kinClient.leadResume, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!canPause || lead.retired !== undefined) return null;
  const paused = lead.paused !== undefined;
  return (
    <ListSection
      {...(problem !== null || paused
        ? { footer: problem ?? KIN_AGENT_PAGE.pausedLine(lead.name) }
        : {})}
    >
      <KinWorkToggleRow
        icon={paused ? "play" : "pause"}
        label={`${KIN_AGENT_PAGE.pause} ${lead.name}`}
        value={paused}
        disabled={busy}
        onValueChange={(next) => {
          setBusy(true);
          void (next ? pause : resume)({
            environmentId,
            input: { orgId, agentId: lead.agentId },
          }).then((outcome) => {
            setBusy(false);
            setProblem(
              AsyncResult.isFailure(outcome)
                ? kinFailureText(
                    squashAtomCommandFailure(outcome),
                    KIN_AGENT_PAGE.changeFailed,
                    undefined,
                    m,
                  )
                : null,
            );
            props.onChanged();
          });
        }}
      />
    </ListSection>
  );
}
