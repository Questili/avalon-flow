import {
  CommonActions,
  type StaticScreenProps,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import {
  kinRecordSpace,
  kinRecordSpaceReached,
  type KinSpaceRowRecordKind,
} from "@t3tools/client-runtime/kin/kinSpaceRowOpen";
import type { KinRecordKey } from "@t3tools/contracts";
import { useEffect } from "react";

import { KinClientScreen } from "./KinClientScreen";
import { KinDealScreen } from "./KinDealScreen";
import { KinProjectScreen } from "./KinProjectScreen";
import { KinWorkItemScreen } from "./KinWorkItemScreen";
import { keyParam, targetOf } from "./KinWorkFormScreens";
import { useKinSeesClients } from "./state/kinChatOnly";
import { kinSpaceUnder } from "./state/kinLinkStack";
import { useKinSectionOn } from "./state/useKinShell";
import { useKinSpaceDirectory } from "./state/useKinSpaces";
import type { KinWorkTarget } from "./state/useKinWork";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly kind: string;
  readonly key: string;
};

const KINDS: ReadonlyArray<string> = ["task", "entry", "client", "project", "deal"];
const isKind = (kind: string): kind is KinSpaceRowRecordKind => KINDS.includes(kind);

/**
 * A record a notification opens: its own screen, as a Space's row opens it, with the Space that
 * owns it now put under it once the host says this person has that Space. Without one, the
 * record opens as it did before Spaces.
 */
export function KinRecordLandingScreen({ route }: StaticScreenProps<Params>) {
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
        <KinClientScreen route={{ params: { ...at, party: key } }} />
      ) : kind === "project" ? (
        <KinProjectScreen route={{ params: { ...at, project: key } }} />
      ) : kind === "deal" ? (
        <KinDealScreen route={{ params: { ...at, deal: key } }} />
      ) : (
        <KinWorkItemScreen route={{ params: { ...at, task: key } }} />
      )}
    </>
  );
}

function SpaceUnder(props: {
  readonly target: KinWorkTarget;
  readonly kind: KinSpaceRowRecordKind;
  readonly record: KinRecordKey;
}) {
  const { target } = props;
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  const spaces = useKinSpaceDirectory(target);
  const seesClients = useKinSeesClients(target.environmentId);
  const clientsOff = !useKinSectionOn(target.environmentId, "clients");
  const wanted = kinRecordSpace(props.kind, props.record, clientsOff);
  const space =
    wanted === null
      ? null
      : (kinRecordSpaceReached({ space: wanted }, spaces, seesClients) ?? null);
  const under = space?.space ?? null;
  const { environmentId, orgId } = target;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the navigation stack lives outside React; the Space goes under the record once the host has said this person has it
  useEffect(() => {
    if (under === null) return;
    const state = navigation.getState();
    if (state === undefined) return;
    const routes = kinSpaceUnder(state.routes, routeKey, {
      name: "KinSpace",
      params: { environmentId, orgId, space: under },
    });
    if (routes === null) return;
    navigation.dispatch(CommonActions.reset({ ...state, index: state.index + 1, routes }));
  }, [navigation, routeKey, under, environmentId, orgId]);
  return null;
}
