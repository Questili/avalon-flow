import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_GATE_FAILED, kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinSeesClients } from "@t3tools/client-runtime/kin/kinWorkClients";
import type { KinAccessMeResult } from "@t3tools/contracts";
import { Fragment, type ReactNode } from "react";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { kinClient } from "../state/kinClient";
import { useKinGate } from "../state/useKinHost";
import type { KinWorkTarget } from "../state/useKinWork";
import { KinLoadFailed } from "./KinLoadFailed";
import { KinGateView, KinWorkFrame } from "./KinWorkPieces";

/** Remount locally held results and the query together if the viewer or their reach changes. */
export function KinResultGate(
  props: KinWorkTarget & {
    readonly method: "search" | "workRead";
    readonly title: string;
    readonly renderFallback?: (failure: ReactNode) => ReactNode;
    readonly refused: { readonly title: string; readonly detail: string };
    readonly children: (me: KinAccessMeResult) => ReactNode;
  },
) {
  const { environmentId, orgId, method, title, refused } = props;
  const navigation = useNavigation();
  const gate = useKinGate(kinClient[method].permissionStateAtom(environmentId), environmentId);
  const atom = kinTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
  const access = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  const me = access._tag === "Success" ? access.value : null;
  if (gate !== null || !me || (method === "workRead" && !kinSeesClients(me))) {
    const problem =
      gate === null && access._tag === "Failure" ? (
        <KinLoadFailed
          title={KIN_GATE_FAILED}
          cause={access.cause}
          onRetry={retry}
          retrying={access.waiting}
        />
      ) : (
        <KinGateView gate={gate ?? (me ? "refused" : "loading")} label={title} refused={refused} />
      );
    if (props.renderFallback)
      return props.renderFallback(gate === null && access._tag === "Failure" ? problem : null);
    return (
      <KinWorkFrame title={title} onBack={() => navigation.goBack()}>
        {problem}
      </KinWorkFrame>
    );
  }
  const key = JSON.stringify([
    environmentId,
    orgId,
    me.personId,
    me.access,
    me.places,
    me.refused,
    me.leads?.map((lead) => lead.recordId),
    me.shell?.rev,
  ]);
  return <Fragment key={key}>{props.children(me)}</Fragment>;
}
