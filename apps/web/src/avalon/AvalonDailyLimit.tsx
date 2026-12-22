import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { makeAvalonLimitsOffHooks } from "@t3tools/client-runtime/avalon/react/avalonLimitsOffHooks";
import { useMessages } from "gt-react";
import {
  AVALON_DAILY_LIMIT,
  type AvalonDailyLimitChoice,
  avalonDailyLimitAsks,
  avalonDailyLimitChoices,
  avalonDailyLimitUsed,
  avalonDailyLimitWaiting,
} from "@t3tools/client-runtime/avalon/avalonBudget";
import { avalonLimitsOn } from "@t3tools/client-runtime/avalon/avalonLimitsOff";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsChoice } from "./settings/AvalonSettingsControls";
import {
  AvalonSettingsLines,
  AvalonSettingsRow,
  AvalonSettingsStatus,
} from "./settings/AvalonSettingsLayout";
import { useAvalonHost } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { avalonHookApp } from "./avalonHookApp";

const { useAvalonLimitsOffLines } = makeAvalonLimitsOffHooks(avalonHookApp);

/** The owner's daily limit, one row with one choice; nothing shows where there is no Avalon to set. */
export function AvalonDailyLimitSetting() {
  const searchableSetting = useSearchableSetting();
  const target = avalonNewLeadTarget(useAvalonHost());
  return target === null ? null : (
    <DailyLimit {...target} searchId={searchableSetting("avalon-daily-limit").id} />
  );
}

function DailyLimit(props: AvalonWorkTarget & { readonly searchId: string }) {
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const budgetAtom = avalonClient.budget(query);
  const result = useAtomValue(budgetAtom);
  const refresh = useAtomRefresh(budgetAtom);
  const canSet = useAtomValue(avalonClient.budgetSet.permissionAtom(props.environmentId));
  const set = useAtomCommand(avalonClient.budgetSet, { reportFailure: false });
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<AvalonDailyLimitChoice | null>(null);
  const offLines = useAvalonLimitsOffLines(props.environmentId, useMessages());
  const budget = Option.getOrNull(AsyncResult.value(result));
  // Only the owner reads the limit; a teammate's read is refused, so there is nothing to show.
  if (!canSet || AsyncResult.isFailure(result)) return null;
  const used = avalonDailyLimitUsed(budget);
  // Switched off on the host, a limit holds nothing: no choice, only what today used.
  if (budget !== null && !avalonLimitsOn(budget))
    return (
      <AvalonSettingsRow
        searchId={props.searchId}
        title={AVALON_DAILY_LIMIT.title}
        wrap
        detail={
          <AvalonSettingsLines
            lines={[...offLines, used === null ? null : `${AVALON_DAILY_LIMIT.used}: ${used}`]}
          />
        }
      />
    );
  const { choices, current } = avalonDailyLimitChoices(budget);
  const waiting = avalonDailyLimitWaiting(budget);
  const choose = (picked: AvalonDailyLimitChoice) => {
    setFailed(false);
    void set({ ...query, input: { orgId: props.orgId, limits: picked.limits } }).then((outcome) => {
      setFailed(AsyncResult.isFailure(outcome));
      refresh();
    });
  };
  return (
    <>
      <AvalonSettingsRow
        searchId={props.searchId}
        title={AVALON_DAILY_LIMIT.title}
        wrap
        detail={
          failed ? (
            <span role="alert" className="text-destructive-foreground">
              {AVALON_DAILY_LIMIT.failed}
            </span>
          ) : waiting.length > 0 ? (
            `${AVALON_DAILY_LIMIT.waiting}: ${waiting.map((agent) => `${agent.name}, ${agent.line}`).join("; ")}`
          ) : used === null ? (
            AVALON_DAILY_LIMIT.detail
          ) : (
            `${AVALON_DAILY_LIMIT.used}: ${used}`
          )
        }
        status={
          waiting.length === 0 ? null : (
            <AvalonSettingsStatus tone="attention">
              {AVALON_DAILY_LIMIT.reached}
            </AvalonSettingsStatus>
          )
        }
        control={
          budget === null ? null : (
            <AvalonSettingsChoice
              label={AVALON_DAILY_LIMIT.title}
              value={current}
              options={choices.map(({ value, label }) => ({ value, label }))}
              onChange={(value) => {
                const picked = choices.find((choice) => choice.value === value);
                if (picked === undefined) return;
                if (avalonDailyLimitAsks(picked)) setAsking(picked);
                else choose(picked);
              }}
            />
          )
        }
      />
      <AvalonConfirm
        ask={
          asking === null
            ? null
            : {
                title: AVALON_DAILY_LIMIT.noneAsk.title,
                detail: AVALON_DAILY_LIMIT.noneAsk.detail,
                action: AVALON_DAILY_LIMIT.noneAsk.confirm,
              }
        }
        onConfirm={() => {
          const picked = asking;
          setAsking(null);
          if (picked !== null) choose(picked);
        }}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
