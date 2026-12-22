import {
  CommonActions,
  type StaticScreenProps,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import {
  avalonRecordSpace,
  avalonRecordSpaceReached,
  type AvalonSpaceRowRecordKind,
} from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import type { AvalonRecordKey } from "@t3tools/contracts";
import { useEffect } from "react";

import { AvalonClientScreen } from "./AvalonClientScreen";
import { AvalonDealScreen } from "./AvalonDealScreen";
import { AvalonProjectScreen } from "./AvalonProjectScreen";
import { AvalonWorkItemScreen } from "./AvalonWorkItemScreen";
import { keyParam, targetOf } from "./AvalonWorkFormScreens";
import { useAvalonSeesClients } from "./state/avalonChatOnly";
import { avalonSpaceUnder } from "./state/avalonLinkStack";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import { useAvalonSpaceDirectory } from "./state/useAvalonSpaces";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly kind: string;
  readonly key: string;
};

const KINDS: ReadonlyArray<string> = ["task", "entry", "client", "project", "deal"];
const isKind = (kind: string): kind is AvalonSpaceRowRecordKind => KINDS.includes(kind);

/**
 * A record a notification opens: its own screen, as a Space's row opens it, with the Space that
 * owns it now put under it once the host says this person has that Space. Without one, the
 * record opens as it did before Spaces.
 */
export function AvalonRecordLandingScreen({ route }: StaticScreenProps<Params>) {
  const { kind, key, environmentId, orgId } = route.params;
  const target = targetOf({ environmentId, orgId });
  const record = keyParam(key);
  const at = { environmentId, orgId };
  return (
    <>
      {target !== null && record !== null && isKind(kind) ? (
        <SpaceUnder target={target} kind={kind} record={record} />
      ) : null}
      {kind === "client" ? (
        <AvalonClientScreen route={{ params: { ...at, party: key } }} />
      ) : kind === "project" ? (
        <AvalonProjectScreen route={{ params: { ...at, project: key } }} />
      ) : kind === "deal" ? (
        <AvalonDealScreen route={{ params: { ...at, deal: key } }} />
      ) : (
        <AvalonWorkItemScreen route={{ params: { ...at, task: key } }} />
      )}
    </>
  );
}

function SpaceUnder(props: {
  readonly target: AvalonWorkTarget;
  readonly kind: AvalonSpaceRowRecordKind;
  readonly record: AvalonRecordKey;
}) {
  const { target } = props;
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  const spaces = useAvalonSpaceDirectory(target);
  const seesClients = useAvalonSeesClients(target.environmentId);
  const clientsOff = !useAvalonSectionOn(target.environmentId, "clients");
  const wanted = avalonRecordSpace(props.kind, props.record, clientsOff);
  const space =
    wanted === null
      ? null
      : (avalonRecordSpaceReached({ space: wanted }, spaces, seesClients) ?? null);
  const under = space?.space ?? null;
  const { environmentId, orgId } = target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the navigation stack lives outside React; the Space goes under the record once the host has said this person has it
  useEffect(() => {
    if (under === null) return;
    const state = navigation.getState();
    if (state === undefined) return;
    const routes = avalonSpaceUnder(state.routes, routeKey, {
      name: "AvalonSpace",
      params: { environmentId, orgId, space: under },
    });
    if (routes === null) return;
    navigation.dispatch(CommonActions.reset({ ...state, index: state.index + 1, routes }));
  }, [navigation, routeKey, under, environmentId, orgId]);
  return null;
}
