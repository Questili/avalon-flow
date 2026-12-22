import { useMessages } from "gt-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_COMPANY,
  AVALON_COMPANY_SETTINGS,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonSameTimeZone, avalonZoneLabel } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonNewLeadTarget } from "./AvalonNewLeadButton";
import { avalonClient } from "./avalonClient";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";
import { useAvalonHost } from "./useAvalonHost";
import type { AvalonWorkTarget } from "./useAvalonWork";

const browserZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
})();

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
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const [problem, setProblem] = useState("");
  const zone = Option.getOrNull(AsyncResult.value(result));
  if (!canSet || AsyncResult.isFailure(result) || zone === null) return null;
  const label = avalonZoneLabel(zone.timeZone);
  const offer =
    browserZone !== null &&
    (zone.fromHost === true || !avalonSameTimeZone(browserZone, zone.timeZone));
  return (
    <AvalonSettingsRow
      searchId={props.searchId}
      title={AVALON_COMPANY.timeZone}
      wrap
      detail={
        state === "failed" ? (
          <span role="alert" className="text-destructive-foreground">
            {problem}
          </span>
        ) : zone.fromHost === true ? (
          AVALON_COMPANY_SETTINGS.timeZoneFromHost(label)
        ) : (
          AVALON_COMPANY_SETTINGS.timeZoneDetail(label)
        )
      }
      control={
        offer ? (
          <Button
            size="xs"
            variant="outline"
            disabled={state === "saving"}
            onClick={() => {
              setState("saving");
              void set({ ...query, input: { orgId: props.orgId, timeZone: browserZone } }).then(
                (outcome) => {
                  if (AsyncResult.isSuccess(outcome)) return setState("idle");
                  const why = squashAtomCommandFailure(outcome);
                  setProblem(
                    avalonFailureText(why, AVALON_COMPANY_SETTINGS.timeZoneFailed, undefined, m),
                  );
                  setState("failed");
                },
              );
            }}
          >
            {AVALON_COMPANY_SETTINGS.takeZone(avalonZoneLabel(browserZone))}
          </Button>
        ) : null
      }
    />
  );
}
