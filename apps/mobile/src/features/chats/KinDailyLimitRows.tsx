import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  KIN_DAILY_LIMIT,
  type KinDailyLimitChoice,
  kinDailyLimitAsks,
  kinDailyLimitChoices,
  kinDailyLimitUsed,
  kinDailyLimitWaiting,
  kinDailyLimitWaitingFor,
} from "@t3tools/client-runtime/kin/kinBudget";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Menu } from "../../components/ui/Menu";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { kinClient } from "./state/kinClient";
import type { KinWorkTarget } from "./state/useKinWork";

/**
 * The company's daily limit, the same choice web's Company details offers. Agents stop when it is
 * reached, so the owner and co-owners can raise it from the phone. Nobody else reads it.
 */
export function KinDailyLimitRows(props: KinWorkTarget) {
  const canSet = useAtomValue(kinClient.budgetSet.permissionAtom(props.environmentId));
  return canSet ? <DailyLimit {...props} /> : null;
}

function DailyLimit(props: KinWorkTarget) {
  const m = useMessages();
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const budgetAtom = kinClient.budget(query);
  const result = useAtomValue(budgetAtom);
  const refresh = useAtomRefresh(budgetAtom);
  const set = useAtomCommand(kinClient.budgetSet, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const budget = Option.getOrNull(AsyncResult.value(result));
  // A refused read says this person may not see it; show nothing rather than a broken row.
  if (budget === null && AsyncResult.isFailure(result)) return null;
  const { choices, current } = kinDailyLimitChoices(budget, m);
  const waiting = kinDailyLimitWaiting(budget);
  const used = kinDailyLimitUsed(budget, m);
  const currentLabel = choices.find((choice) => choice.value === current)?.label ?? null;
  const choose = async (picked: KinDailyLimitChoice) => {
    setBusy(true);
    setFailed(false);
    const outcome = await set({ ...query, input: { orgId: props.orgId, limits: picked.limits } });
    setBusy(false);
    setFailed(AsyncResult.isFailure(outcome));
    refresh();
  };
  const footer =
    waiting.length > 0
      ? kinDailyLimitWaitingFor(waiting.map((agent) => agent.name).join(", "), m)
      : used === null
        ? m(KIN_DAILY_LIMIT.detail)
        : `${m(KIN_DAILY_LIMIT.used)}: ${used}`;
  const title = m(KIN_DAILY_LIMIT.title);
  return (
    <SettingsSection title={title} footer={footer}>
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={currentLabel === null ? title : `${title}, ${currentLabel}`}
        title={title}
        actions={choices.map((choice) => ({
          id: choice.value,
          title: choice.label,
          state: choice.value === current ? "on" : "off",
        }))}
        onPressAction={({ nativeEvent: { event } }) => {
          const picked = choices.find((choice) => choice.value === event);
          if (picked === undefined || picked.value === current || busy || budget === null) return;
          if (!kinDailyLimitAsks(picked)) {
            void choose(picked);
            return;
          }
          Dialog.confirm({
            title: m(KIN_DAILY_LIMIT.noneAsk.title),
            message: m(KIN_DAILY_LIMIT.noneAsk.detail),
            cancelText: m(KIN_DAILY_LIMIT.noneAsk.cancel),
            confirmText: m(KIN_DAILY_LIMIT.noneAsk.confirm),
            onConfirm: () => void choose(picked),
          });
        }}
      >
        <View pointerEvents="none">
          <ListRowLayout
            icon="timer"
            label={title}
            {...(currentLabel === null ? {} : { detail: currentLabel })}
            {...(waiting.length > 0 ? { description: m(KIN_DAILY_LIMIT.reached) } : {})}
            disabled={busy || budget === null}
            accessory={
              <SymbolView
                name="chevron.down"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
                weight="semibold"
              />
            }
          />
        </View>
      </Menu>
      {failed ? (
        <Text textRole="footnote" className="px-4 pb-3 text-danger-foreground">
          {m(KIN_DAILY_LIMIT.failed)}
        </Text>
      ) : null}
    </SettingsSection>
  );
}
