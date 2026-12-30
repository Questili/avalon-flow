import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_GATE_FAILED,
  avalonTeamAccessAtom,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import type { AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";
import { Fragment, type ReactNode } from "react";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { avalonClient } from "../state/avalonClient";
import { useAvalonGate } from "../state/useAvalonHost";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonGateView, AvalonWorkFrame } from "./AvalonWorkPieces";

/** Remount locally held results and the query together if the viewer or their reach changes. */
export function AvalonResultGate(
  props: AvalonWorkTarget & {
    readonly title: string;
    readonly renderFallback?: (failure: ReactNode) => ReactNode;
    readonly refused: { readonly title: string; readonly detail: string };
    readonly children: (me: AvalonAccessMeResult) => ReactNode;
  },
) {
  const { environmentId, orgId, title, refused } = props;
  const navigation = useNavigation();
  const gate = useAvalonGate(avalonClient.search.permissionStateAtom(environmentId), environmentId);
  const atom = avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId);
  const access = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  const me = access._tag === "Success" ? access.value : null;
  if (gate !== null || !me) {
    const problem =
      gate === null && access._tag === "Failure" ? (
        <AvalonLoadFailed
          title={AVALON_GATE_FAILED}
          cause={access.cause}
          onRetry={retry}
          retrying={access.waiting}
        />
      ) : (
        <AvalonGateView
          gate={gate ?? (me ? "refused" : "loading")}
          label={title}
          refused={refused}
        />
      );
    if (props.renderFallback)
      return props.renderFallback(gate === null && access._tag === "Failure" ? problem : null);
    return (
      <AvalonWorkFrame title={title} onBack={() => navigation.goBack()}>
        {problem}
      </AvalonWorkFrame>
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
