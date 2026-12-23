import { useMessages } from "gt-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_COMPANY, KIN_COMPANY_SETTINGS } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { kinZoneLabel, kinZoneName } from "@t3tools/client-runtime/kin/kinTimeZone";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useAtomCommand } from "../state/use-atom-command";
import { kinNewLeadTarget } from "./KinNewLeadButton";
import { kinClient } from "./kinClient";
import { KinTimeZoneCombobox } from "./KinTimeZoneCombobox";
import { KinSettingsRow } from "./settings/KinSettingsLayout";
import { useKinHost } from "./useKinHost";
import type { KinWorkTarget } from "./useKinWork";

/** Whether this person may set the company's time zone, so its section knows to show. */
export function useKinCanSetTimeZone(environmentId: KinWorkTarget["environmentId"]) {
  return useAtomValue(kinClient.timeZoneSet.permissionAtom(environmentId));
}

/** The company's time zone, one row: what check-ins, due days and the agents' times follow. */
export function KinCompanyTimeZoneSetting() {
  const searchableSetting = useSearchableSetting();
  const target = kinNewLeadTarget(useKinHost());
  return target === null ? null : (
    <CompanyTimeZone {...target} searchId={searchableSetting("kin-time-zone").id} />
  );
}

function CompanyTimeZone(props: KinWorkTarget & { readonly searchId: string }) {
  const m = useMessages();
  const query = { environmentId: props.environmentId, input: { orgId: props.orgId } };
  const result = useAtomValue(kinClient.workZone(query));
  const canSet = useKinCanSetTimeZone(props.environmentId);
  const set = useAtomCommand(kinClient.timeZoneSet, { reportFailure: false });
  const [problem, setProblem] = useState<string | null>(null);
  const zone = Option.getOrNull(AsyncResult.value(result));
  if (!canSet || AsyncResult.isFailure(result) || zone === null) return null;
  const choose = async (timeZone: string) => {
    if (timeZone === "") return;
    setProblem(null);
    const outcome = await set({ ...query, input: { orgId: props.orgId, timeZone, chosen: true } });
    if (AsyncResult.isSuccess(outcome)) return;
    const why = squashAtomCommandFailure(outcome);
    setProblem(kinFailureText(why, KIN_COMPANY_SETTINGS.timeZoneFailed, undefined, m));
  };
  return (
    <KinSettingsRow
      searchId={props.searchId}
      title={KIN_COMPANY.timeZone}
      wrap
      detail={
        problem !== null ? (
          <span role="alert" className="text-destructive-foreground">
            {problem}
          </span>
        ) : zone.fromHost === true ? (
          m(KIN_COMPANY.timeZoneFromHost)
        ) : (
          KIN_COMPANY_SETTINGS.timeZoneDetail(kinZoneLabel(zone.timeZone))
        )
      }
      control={
        <KinTimeZoneCombobox
          id="kin-company-time-zone"
          label={KIN_COMPANY.timeZone}
          value={kinZoneName(zone.timeZone)}
          onChange={(timeZone) => void choose(timeZone)}
        />
      }
    />
  );
}
