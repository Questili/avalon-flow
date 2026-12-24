import { useMessages } from "gt-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonZoneLabel, avalonZoneName } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { avalonClient } from "./avalonClient";
import { AvalonTimeZoneCombobox } from "./AvalonTimeZoneCombobox";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";
import { useAvalonHost } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Whether this person may set the company's time zone, so its section knows to show. */
export function useAvalonCanSetTimeZone(environmentId: AvalonWorkTarget["environmentId"]) {
  return useAtomValue(avalonClient.timeZoneSet.permissionAtom(environmentId));
}

/** The company's time zone, one row: what check-ins, due days and the agents' times follow. */
export function AvalonCompanyTimeZoneSetting() {
  const searchableSetting = useSearchableSetting();
  const target = avalonNewLeadTarget(useAvalonHost());
  return target === null ? null : (
    <CompanyTimeZone {...target} searchId={searchableSetting("avalon-time-zone").id} />
  );
}

function CompanyTimeZone(props: AvalonWorkTarget & { readonly searchId: string }) {
  const m = useMessages();
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const result = useAtomValue(avalonClient.workZone(query));
  const canSet = useAvalonCanSetTimeZone(props.environmentId);
  const set = useAtomCommand(avalonClient.timeZoneSet, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const zone = Option.getOrNull(AsyncResult.value(result));
  if (!canSet || AsyncResult.isFailure(result) || zone === null) return null;
  const choose = async (timeZone: string) => {
    if (timeZone === "") return;
    setProblem(null);
    const outcome = await set({ ...query, input: { orgId: props.orgId, timeZone, chosen: true } });
    if (AsyncResult.isSuccess(outcome)) return;
    const why = squashAtomCommandFailure(outcome);
    setProblem(avalonFailureText(why, AVALON_COMPANY_SETTINGS.timeZoneFailed, undefined, m));
  };
  return (
    <AvalonSettingsRow
      searchId={props.searchId}
      title={AVALON_COMPANY.timeZone}
      wrap
      detail={
        problem !== null ? (
          <span role="alert" className="text-destructive-foreground">
            {problem}
          </span>
        ) : zone.fromHost === true ? (
          m(AVALON_COMPANY.timeZoneFromHost)
        ) : (
          AVALON_COMPANY_SETTINGS.timeZoneDetail(avalonZoneLabel(zone.timeZone))
        )
      }
      control={
        <AvalonTimeZoneCombobox
          id="avalon-company-time-zone"
          label={AVALON_COMPANY.timeZone}
          value={avalonZoneName(zone.timeZone)}
          onChange={(timeZone) => void choose(timeZone)}
        />
      }
    />
  );
}
