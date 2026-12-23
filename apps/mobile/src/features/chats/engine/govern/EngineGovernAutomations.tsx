import { useNavigation } from "@react-navigation/native";
import {
  formatAvalonWhen,
  type AvalonEngineTrigger,
  type AvalonEngineTriggerRun,
} from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ListToggleRow } from "../../../../components/ui/ListToggleRow";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { EngineNeedRow } from "../EngineNeedRow";
import { engineLocale } from "../enginePage";
import { GovernGap, GovernNotice } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import type { useAvalonEngineAutomations } from "./useAvalonEngineGovern";

type Automations = ReturnType<typeof useAvalonEngineAutomations>;

/** What a Space does by itself: each can be switched off without changing the Space. */
export function EngineGovernAutomations(props: {
  readonly target: AvalonWorkTarget;
  readonly zone: string | null;
  readonly online: boolean;
  readonly state: Automations;
  readonly onProblem: () => void;
}) {
  const { target, online, state } = props;
  const { automations, refresh, may, busy, problem, clear, switchTo, remove } = state;
  const gt = useGT();
  if (automations._tag !== "ready")
    return <GovernGap target={target} state={automations} online={online} onRetry={refresh} />;
  const blocked = governBlocked({ online, may, busy });
  const send = async (go: () => Promise<boolean>) => {
    clear();
    if (await go()) avalonHaptics.success();
    else {
      avalonHaptics.error();
      props.onProblem();
    }
  };
  const askRemove = (one: AvalonEngineTrigger) =>
    void Dialog.confirm({
      title: gt`Remove this automation?`,
      message: gt`“${{ name: one.name }}” stops for good. To stop it for now, switch it off instead.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () => void send(() => remove(one.triggerId)),
    });
  const all = automations.value.triggers;
  return (
    <>
      <GovernNotice online={online} may={may} problem={problem} onDismiss={clear} />
      {all.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`Nothing by itself yet`}
          detail={gt`Ask your agent to add something, like telling you when a record is late.`}
        />
      ) : (
        all.map((one) => (
          <Automation
            key={one.triggerId}
            one={one}
            target={target}
            zone={props.zone}
            blocked={blocked}
            online={online}
            read={state.runs}
            onSwitch={(on) => void send(() => switchTo(one.triggerId, on))}
            onRemove={() => askRemove(one)}
          />
        ))
      )}
    </>
  );
}

function Automation(props: {
  readonly one: AvalonEngineTrigger;
  readonly target: AvalonWorkTarget;
  readonly zone: string | null;
  readonly blocked: boolean;
  readonly online: boolean;
  readonly read: Automations["runs"];
  readonly onSwitch: (on: boolean) => void;
  readonly onRemove: () => void;
}) {
  const { one, blocked } = props;
  const gt = useGT();
  const locale = engineLocale(useLocale());
  const navigation = useNavigation();
  const [held, setHeld] = useState<{
    readonly runs: ReadonlyArray<AvalonEngineTriggerRun>;
    readonly next: number | undefined;
  } | null>(null);
  const [reading, setReading] = useState(false);
  const when = (at: number) =>
    formatAvalonWhen(at, "dateTime", { zone: props.zone ?? undefined, locale });
  const more = async (before?: number) => {
    setReading(true);
    const page = await props.read(one.triggerId, before);
    setReading(false);
    if (page === null) return;
    setHeld((had) => ({
      runs: before === undefined ? page.runs : [...(had?.runs ?? []), ...page.runs],
      next: page.next,
    }));
  };
  const on = one.state === "active";
  const said = one.action.say;
  const ran =
    one.lastRanAt === null ? gt`Hasn't run yet` : gt`Last ran ${{ when: when(one.lastRanAt) }}`;
  return (
    <ListSection>
      <ListToggleRow
        label={one.name}
        {...(said === undefined ? {} : { description: `“${said}”` })}
        value={on}
        disabled={blocked}
        onValueChange={props.onSwitch}
      />
      {on
        ? one.needs
            .filter((need) => !need.ready)
            .map((need) => (
              <EngineNeedRow
                key={need.need}
                need={need}
                onConnect={() => navigation.navigate("AvalonConnections", { ...props.target })}
              />
            ))
        : null}
      <ListRowLayout
        label={on ? gt`Acts as ${{ name: one.madeBy.name }}` : (one.pausedWhy ?? gt`Switched off.`)}
        description={ran}
      />
      {one.lastRanAt === null ? null : held === null ? (
        <ListActionRow
          tone="accent"
          label={gt`What it has done`}
          disabled={!props.online}
          loading={reading}
          onPress={() => void more()}
        />
      ) : (
        <>
          {held.runs.map((run) => (
            <ListRowLayout
              key={`${run.at}:${run.fireKey}`}
              label={run.summary}
              description={when(run.at)}
            />
          ))}
          {held.next === undefined ? null : (
            <ListActionRow
              tone="accent"
              label={gt`Show older`}
              disabled={!props.online}
              loading={reading}
              onPress={() => void more(held.next)}
            />
          )}
          <ListActionRow
            tone="accent"
            label={gt`Hide what it has done`}
            onPress={() => setHeld(null)}
          />
        </>
      )}
      {one.part === undefined ? (
        <ListActionRow
          tone="danger"
          label={gt`Remove`}
          disabled={blocked}
          onPress={props.onRemove}
        />
      ) : null}
    </ListSection>
  );
}
