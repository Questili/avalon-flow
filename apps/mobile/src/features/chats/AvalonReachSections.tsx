import { AVALON_READ_COPY, avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useNavigation } from "@react-navigation/native";
import { AVALON_AGENTS_COPY } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import {
  AVALON_REACH_COPY,
  avalonAgentReach,
  avalonPersonReach,
  avalonReachRows,
  avalonReachShared,
} from "@t3tools/client-runtime/avalon/avalonReach";
import { useMessages } from "gt-react-native";
import { makeAvalonReachHooks } from "@t3tools/client-runtime/avalon/react/avalonReachHooks";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile, AvalonReachParty } from "@t3tools/contracts/avalonLead";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "./components/AvalonMenu";
import { AvalonPageFold } from "./components/AvalonPageFold";
import { AvalonFoldSection } from "./components/AvalonWorkPieces";
import { AvalonAvatar } from "./components/AvalonAvatar";
import { avalonHookApp } from "./state/avalonHookApp";
import { cn } from "../../lib/cn";
import { useAvalonTextStacks } from "./components/avalonTextGrows";

interface AvalonReachTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

interface AvalonReachChange {
  readonly a: AvalonReachParty;
  readonly b: AvalonReachParty;
  readonly names: readonly [string, string];
  readonly agent: boolean;
}

const { useMayRestrict, useAvalonReachData } = makeAvalonReachHooks(avalonHookApp);

function useAvalonReach(target: AvalonReachTarget) {
  const m = useMessages();
  const { change, input, failed, cause, busy, note } = useAvalonReachData(target, m);
  return {
    input,
    failed,
    cause,
    busy,
    note: note?.text ?? null,
    /** Restricting asks first; lifting needs no confirm. */
    restrict: (pair: AvalonReachChange) => {
      const [a, b] = pair.names;
      Dialog.confirm({
        title: AVALON_REACH_COPY.confirmTitle(a, b),
        message: pair.agent
          ? AVALON_REACH_COPY.confirmAgent(a, b)
          : AVALON_REACH_COPY.confirmPeople(a, b),
        confirmText: AVALON_REACH_COPY.restrict,
        destructive: true,
        onConfirm: () => void change(pair, true),
      });
    },
    lift: (pair: AvalonReachChange) => void change(pair, false),
  };
}

type AvalonReachState = ReturnType<typeof useAvalonReach>;

function Line(props: { readonly text: string }) {
  return (
    <View className="px-4 py-3">
      <Text textRole="body" className="text-foreground-muted">
        {props.text}
      </Text>
    </View>
  );
}

function Waiting(props: { readonly state: AvalonReachState }) {
  const m = useMessages();
  return (
    <Line
      text={
        props.state.failed
          ? avalonFailureText(props.state.cause, AVALON_REACH_COPY.loadFailed, undefined, m)
          : m(AVALON_READ_COPY.loading)
      }
    />
  );
}

function Rows<T>(props: {
  readonly rows: ReadonlyArray<T>;
  readonly keyOf: (row: T) => string;
  readonly render: (row: T) => React.ReactNode;
  readonly first?: boolean;
}) {
  return props.rows.map((row, index) => (
    <View
      key={props.keyOf(row)}
      className={index === 0 && props.first !== false ? undefined : "border-t border-border-subtle"}
    >
      {props.render(row)}
    </View>
  ));
}

function PickRow(props: {
  readonly label: string;
  readonly choices: ReadonlyArray<{ readonly personId: AvalonPersonId; readonly name: string }>;
  readonly busy: boolean;
  readonly onPick: (personId: string) => void;
}) {
  return (
    <View className="border-t border-border-subtle">
      <Menu
        title={props.label}
        accessibilityLabel={props.label}
        actions={props.choices.map((one) => ({ id: one.personId, title: one.name }))}
        onPressAction={({ nativeEvent }) => {
          if (!props.busy) props.onPick(nativeEvent.event);
        }}
      >
        <View pointerEvents="none">
          <ListRowLayout icon="person.fill.xmark" label={props.label} disabled={props.busy} />
        </View>
      </Menu>
    </View>
  );
}

/** An agent's "Who can message": who can, who is restricted, and the way to change it. */
export function AvalonAgentReachSection(props: {
  readonly environmentId: EnvironmentId;
  readonly lead: AvalonLeadProfile;
}) {
  if (!useMayRestrict(props.environmentId)) return null;
  return <AgentReachBody {...props} />;
}

function AgentReachBody(props: Parameters<typeof AvalonAgentReachSection>[0]) {
  const { lead } = props;
  const state = useAvalonReach({ environmentId: props.environmentId, orgId: lead.orgId });
  const view = state.input === null ? null : avalonAgentReach(state.input, lead.agentId);
  const agent: AvalonReachParty = { kind: "agent", agentId: lead.agentId };
  const pairOf = (one: { readonly name: string; readonly party: AvalonReachParty }) => ({
    a: one.party,
    b: agent,
    names: [one.name, lead.name] as const,
    agent: true,
  });
  const intro = (lead.intro ?? "").trim();
  const footer =
    state.note ??
    (view === null
      ? undefined
      : intro === ""
        ? AVALON_AGENTS_COPY.nameOnly
        : AVALON_AGENTS_COPY.seesIntro(intro));
  return (
    <>
      <ListSection title={AVALON_REACH_COPY.title} footer={footer}>
        {view === null ? (
          <Waiting state={state} />
        ) : (
          <>
            <Line text={AVALON_REACH_COPY.agentBody(lead.name, view.restricted.length > 0)} />
            {view.canMessage.length === 0 ? null : (
              <PickRow
                label={AVALON_REACH_COPY.restrictSomeone}
                choices={view.canMessage}
                busy={state.busy}
                onPick={(id) => {
                  const one = view.canMessage.find((person) => person.personId === id);
                  if (one !== undefined) state.restrict(pairOf(one));
                }}
              />
            )}
          </>
        )}
      </ListSection>
      {view === null || view.restricted.length === 0 ? null : (
        <ListSection title={AVALON_REACH_COPY.restricted}>
          <Rows
            rows={view.restricted}
            keyOf={(one) => one.personId}
            render={(one) => (
              <ListRow
                label={one.name}
                description={
                  (state.input && avalonReachShared(state.input, one.party, agent)) ?? undefined
                }
                leading={
                  <AvalonAvatar
                    avatar={{ kind: "person", seed: `person:${one.personId}` }}
                    size="small"
                  />
                }
                detail={AVALON_REACH_COPY.lift}
                disabled={state.busy}
                onPress={() => state.lift(pairOf(one))}
              />
            )}
          />
        </ListSection>
      )}
    </>
  );
}

/**
 * A person's page: each agent they can or can't message, and the people they can't. The owner
 * and co-owners only; an owner-level person can't be restricted, and their page says so.
 */
export function AvalonPersonReachSections(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly name: string;
  readonly agentsLine: string | null;
}) {
  const mayRestrict = useMayRestrict(props.environmentId);
  if (props.agentsLine !== null)
    return (
      <ListSection title={AVALON_REACH_COPY.title}>
        <Line
          text={
            mayRestrict
              ? `${props.agentsLine} ${AVALON_REACH_COPY.ownerLevel(props.name)}`
              : props.agentsLine
          }
        />
      </ListSection>
    );
  if (!mayRestrict) return null;
  return (
    <AvalonPageFold title={AVALON_REACH_COPY.title} summary={null}>
      <PersonReachBody {...props} />
    </AvalonPageFold>
  );
}

function PersonReachBody(props: Parameters<typeof AvalonPersonReachSections>[0]) {
  const navigation = useNavigation();
  const stacks = useAvalonTextStacks();
  const state = useAvalonReach(props);
  const view = state.input === null ? null : avalonPersonReach(state.input, props.personId);
  // Someone no longer here has nothing to restrict.
  if (state.input !== null && view === null) return null;
  const self: AvalonReachParty = { kind: "person", personId: props.personId };
  const pairWith = (one: { readonly name: string; readonly party: AvalonReachParty }) => ({
    a: self,
    b: one.party,
    names: [props.name, one.name] as const,
    agent: one.party.kind === "agent",
  });
  return (
    <>
      <ListSection title="Agents">
        {view === null ? (
          <Waiting state={state} />
        ) : view.agents.length === 0 ? (
          <Line text={AVALON_AGENTS_COPY.none} />
        ) : (
          <Rows
            rows={view.agents}
            keyOf={(agent) => agent.agentId}
            render={(agent) => (
              <View className={cn("bg-grouped-card", stacks ? "pb-2" : "flex-row items-center")}>
                <View className={stacks ? "" : "flex-1"}>
                  <ListRow
                    label={agent.name}
                    description={
                      agent.restricted
                        ? [
                            AVALON_REACH_COPY.restricted,
                            state.input && avalonReachShared(state.input, self, agent.party),
                          ]
                            .filter(Boolean)
                            .join("\n")
                        : AVALON_REACH_COPY.canMessage
                    }
                    onPress={() =>
                      navigation.navigate("AvalonLead", {
                        environmentId: props.environmentId,
                        orgId: props.orgId,
                        agentId: agent.agentId,
                      })
                    }
                  />
                </View>
                <View className={stacks ? "self-start" : "pr-2"}>
                  <Button
                    tone="text"
                    size="compact"
                    label={agent.restricted ? AVALON_REACH_COPY.lift : AVALON_REACH_COPY.restrict}
                    accessibilityLabel={`${agent.restricted ? AVALON_REACH_COPY.lift : AVALON_REACH_COPY.restrict} ${props.name} and ${agent.name}`}
                    disabled={state.busy}
                    onPress={() =>
                      agent.restricted
                        ? state.lift(pairWith(agent))
                        : state.restrict(pairWith(agent))
                    }
                  />
                </View>
              </View>
            )}
          />
        )}
      </ListSection>
      {view === null ? null : (
        <ListSection title="People" footer={state.note ?? undefined}>
          {view.cantMessage.length === 0 ? (
            <Line text={AVALON_REACH_COPY.everyone(props.name)} />
          ) : (
            <>
              <Line text={`${AVALON_REACH_COPY.cantMessage}:`} />
              <Rows
                first={false}
                rows={view.cantMessage}
                keyOf={(one) => one.personId}
                render={(one) => (
                  <ListRow
                    label={one.name}
                    description={
                      (state.input && avalonReachShared(state.input, self, one.party)) ?? undefined
                    }
                    leading={
                      <AvalonAvatar
                        avatar={{ kind: "person", seed: `person:${one.personId}` }}
                        size="small"
                      />
                    }
                    detail={AVALON_REACH_COPY.lift}
                    disabled={state.busy}
                    onPress={() => state.lift(pairWith(one))}
                  />
                )}
              />
            </>
          )}
          {view.offered.length === 0 ? null : (
            <PickRow
              label={AVALON_REACH_COPY.restrictWith}
              choices={view.offered}
              busy={state.busy}
              onPick={(id) => {
                const one = view.offered.find((person) => person.personId === id);
                if (one !== undefined) state.restrict(pairWith(one));
              }}
            />
          )}
        </ListSection>
      )}
    </>
  );
}

/** Team: every live restriction in the company, with who set it and when, to lift. */
export function AvalonReachListSection(props: AvalonReachTarget) {
  if (!useMayRestrict(props.environmentId)) return null;
  return <ReachListBody {...props} />;
}

function ReachListBody(props: AvalonReachTarget) {
  const gt = useGT();
  const state = useAvalonReach(props);
  const rows = state.input === null ? null : avalonReachRows(state.input);
  if (rows === null && !state.failed) return null;
  if (rows !== null && rows.length === 0 && state.note === null) return null;
  if (rows === null) {
    return (
      <ListSection title={gt`Messaging permissions`}>
        <Waiting state={state} />
      </ListSection>
    );
  }
  return (
    <View className="gap-2">
      {rows.length > 0 ? (
        <AvalonFoldSection title={gt`Messaging permissions`} summary={String(rows.length)}>
          <Rows
            rows={rows}
            keyOf={(row) => row.key}
            render={(row) => (
              <ListRow
                label={`${row.names[0]} and ${row.names[1]}`}
                description={row.detail}
                detail={AVALON_REACH_COPY.lift}
                disabled={state.busy}
                onPress={() =>
                  state.lift({
                    a: row.a,
                    b: row.b,
                    names: row.names,
                    agent: row.b.kind === "agent",
                  })
                }
              />
            )}
          />
        </AvalonFoldSection>
      ) : null}
      {state.note === null ? null : (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {state.note}
        </Text>
      )}
    </View>
  );
}
