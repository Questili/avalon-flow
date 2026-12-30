import { useAtomValue } from "@effect/atom-react";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { makeAvalonRecordLanding } from "@t3tools/client-runtime/avalon/engine/landing";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages } from "gt-react";
import { useEffect } from "react";

import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonHookApp } from "./avalonHookApp";
import { AVALON_ENGINE_PATH } from "./avalonPlaceSearch";
import { AvalonReadProblem } from "./AvalonReadProblem";
import { SpaceRowSkeletons } from "./space/surfaces";

const COPY = {
  gone: msg("That record isn't there any more, or it isn't shared with you."),
  failed: msg("Couldn't open that record."),
} as const;

const landing = makeAvalonRecordLanding(avalonHookApp.runtime);

/**
 * Finds the Space a record lives in and opens it there; one this person can't open lands on home. A
 * link often opens the app, so it waits here until the app is connected, and says so if it can't be.
 */
export function AvalonRecordOpen(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly record: string;
}) {
  const { environmentId, orgId, record } = props;
  const m = useMessages();
  const navigate = useNavigate();
  const atom = landing({ environmentId, input: { orgId, key: record } });
  const state = avalonWorkReadState(useAtomValue(atom));
  const found = state._tag === "ready" ? state.value.found : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the address names a record whose Space only the host knows; its answer moves the address on
  useEffect(() => {
    if (found === undefined) return;
    const params = { environmentId, orgId };
    if (found !== null) {
      void navigate({
        to: AVALON_ENGINE_PATH,
        params: { ...params, space: found.space },
        search: { record: found.id },
        replace: true,
      });
      return;
    }
    toastManager.add({ type: "info", title: m(COPY.gone) });
    void navigate({ to: "/avalon/$environmentId/$orgId", params, replace: true });
  }, [found, environmentId, orgId, navigate, m]);
  return (
    <div className="mx-auto w-full max-w-5xl p-4">
      <AvalonReadProblem
        environmentId={environmentId}
        state={state}
        words={{ what: m(COPY.failed) }}
        onRetry={() => appAtomRegistry.refresh(atom)}
        placeholder={<SpaceRowSkeletons />}
      >
        <SpaceRowSkeletons />
      </AvalonReadProblem>
    </div>
  );
}
