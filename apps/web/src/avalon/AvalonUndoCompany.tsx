import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";

import { avalonUndoIn } from "./avalonUndoToast";
import { avalonHostAtom, avalonRouteHostAtom } from "./useAvalonHost";

const COMPANY_PATH = /^\/avalon\/([^/]+)\/([^/]+)/;

/** Tells the undo notice whose company is on screen: the one the address names, else the host's. */
export function AvalonUndoCompany() {
  const path = useLocation({ select: ({ pathname }) => COMPANY_PATH.exec(pathname)?.[0] ?? null });
  const [, environment, org] = (path === null ? null : COMPANY_PATH.exec(path)) ?? [];
  const named = environment === undefined ? null : decodeURIComponent(environment);
  const host = useAtomValue(
    named === null ? avalonHostAtom : avalonRouteHostAtom(EnvironmentId.make(named)),
  );
  const me = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs.me : [];
  const environmentId = named ?? (host._tag === "host" ? host.environmentId : undefined);
  const orgId = org === undefined ? me[0]?.orgId : decodeURIComponent(org);
  const personId = me.find((one) => one.orgId === orgId)?.personId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the notice lives in the toast manager, outside React
  useEffect(() => {
    if (environmentId !== undefined && orgId !== undefined)
      avalonUndoIn({ environmentId, orgId, personId });
  }, [environmentId, orgId, personId]);
  return null;
}
