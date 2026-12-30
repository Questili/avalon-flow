import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useNavigation } from "@react-navigation/native";
import type {
  AvalonEngineTrigger,
  AvalonEngineTriggerRun,
} from "@t3tools/contracts/avalonEngineTriggers";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import * as Dialog from "../../../../components/ui/Dialog";
import { EmptyState } from "../../../../components/ui/EmptyState";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import { Menu } from "../../components/AvalonMenu";
import { AVALON_ACTION_ICONS } from "../../components/avalonMenus";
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
  readonly online: boolean;
  readonly state: Automations;
  readonly onProblem: () => void;
}) {
  const { target, online, state } = props;
  const { automations, refresh, may, busy, problem, clear, switchTo, remove } = state;
  const gt = useGT();
  const m = useMessages();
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
      title: m(AVALON_ENGINE_MANAGE_COPY.removeThisAutomation),
      message: m(AVALON_ENGINE_MANAGE_COPY.removeAutomationDetail(one.name)),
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
          detail={m(AVALON_ENGINE_MANAGE_COPY.askForAutomation)}
        />
      ) : (
        <ListSection separated>
          {all.map((one) => (
            <Automation
              key={one.triggerId}
              one={one}
              target={target}
              blocked={blocked}
              online={online}
              read={state.runs}
              onSwitch={(on) => void send(() => switchTo(one.triggerId, on))}
              onRemove={() => askRemove(one)}
            />
          ))}
        </ListSection>
      )}
    </>
  );
}

function Automation(props: {
  readonly one: AvalonEngineTrigger;
  readonly target: AvalonWorkTarget;
  readonly blocked: boolean;
  readonly online: boolean;
  readonly read: Automations["runs"];
  readonly onSwitch: (on: boolean) => void;
  readonly onRemove: () => void;
}) {
  const { one, blocked } = props;
  const gt = useGT();
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const navigation = useNavigation();
  const [held, setHeld] = useState<{
    readonly runs: ReadonlyArray<AvalonEngineTriggerRun>;
    readonly next: number | undefined;
  } | null>(null);
  const [reading, setReading] = useState(false);
  const when = (at: number) => formatAvalonWhen(at, "dateTime", { locale });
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
    one.lastRanAt === null
      ? m(AVALON_ENGINE_MANAGE_COPY.hasntRunYet)
      : gt`Last ran ${{ when: when(one.lastRanAt) }}`;
  const actions = [
    ...(one.lastRanAt === null
      ? []
      : [
          {
            id: "runs",
            title: held === null ? gt`What it has done` : gt`Hide what it has done`,
            image: AVALON_ACTION_ICONS.history,
            attributes: { disabled: held === null && (!props.online || reading) },
          },
        ]),
    ...(one.part === undefined
      ? [
          {
            id: "remove",
            title: gt`Remove`,
            image: AVALON_ACTION_ICONS.remove,
            attributes: { destructive: true, disabled: blocked },
          },
        ]
      : []),
  ];
  return (
    <View>
      <ListRowLayout
        label={one.name}
        description={[
          ...(said === undefined ? [] : [`“${said}”`]),
          on
            ? `${gt`Acts as ${{ name: one.madeBy.name }}`} · ${ran}`
            : (one.pausedWhy ?? gt`Switched off.`),
        ].join("\n")}
        accessory={
          <View className="flex-row items-center gap-1">
            {actions.length === 0 ? null : (
              <Menu
                accessible
                accessibilityRole="button"
                accessibilityLabel={gt`More for ${{ name: one.name }}`}
                actions={actions}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "remove") props.onRemove();
                  else if (held === null) void more();
                  else setHeld(null);
                }}
              >
                <View className="size-11 items-center justify-center android:size-12">
                  <SymbolView
                    name="ellipsis"
                    size={18}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </View>
              </Menu>
            )}
            <ThemedSwitch
              accessibilityLabel={one.name}
              disabled={blocked}
              style={{ alignSelf: "center" }}
              onValueChange={props.onSwitch}
              value={on}
            />
          </View>
        }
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
      {held === null ? null : (
        <>
          {held.runs.map((run) => (
            <ListRowLayout
              key={`${run.at}:${run.fireKey}`}
              icon="clock"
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
            icon="chevron.up"
            label={gt`Hide what it has done`}
            onPress={() => setHeld(null)}
          />
        </>
      )}
    </View>
  );
}
