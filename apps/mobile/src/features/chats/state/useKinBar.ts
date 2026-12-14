import { useAtomValue } from "@effect/atom-react";
import { kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinPlacesFromMe } from "@t3tools/client-runtime/kin/kinPlaces";
import { kinListSections } from "@t3tools/client-runtime/kin/kinShell";
import { kinSeesClients } from "@t3tools/client-runtime/kin/kinWorkClients";
import { kinOwnerLevel, type KinSpaceSetBarInput } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  KIN_DEALS_TAB,
  KIN_PROSPECTS_NAME,
  kinDockNativeTab,
  kinDockNativeTitles,
} from "../components/kinDockTitles";
import { kinBarLayout } from "@t3tools/client-runtime/kin/kinBar";
import {
  kinBarChoiceTitle,
  kinBarSpaceNeedsYou,
  kinBarSpaceTitle,
  type KinBarSpace,
} from "../kinBar";
import { kinPlacesAtom } from "./kinChatOnly";
import { kinClient, kinReads } from "./kinClient";
import type { KinWorkTarget } from "./useKinWork";

const directory = ({ environmentId, orgId }: KinWorkTarget) =>
  kinClient.spacesList({ environmentId, input: { orgId } });

const family = Atom.family((key: string) => {
  const target = JSON.parse(key) as KinWorkTarget;
  const { environmentId } = target;
  return Atom.make((get) => {
    const access = get(kinTeamAccessAtom(connectionAtomRuntime, environmentId, target.orgId));
    const me = access._tag === "Success" ? access.value : null;
    const owner = kinOwnerLevel(me?.access);
    const allowed = get(kinClient.workRead.permissionStateAtom(environmentId));
    const places =
      kinPlacesFromMe({ me, ownerLevel: owner, work: allowed === "granted" }) ??
      get(kinPlacesAtom(target));
    const work = places.answered && places.destinations.includes("tasks");
    const result = work ? get(directory(target)) : null;
    const snapshot = result ? AsyncResult.getOrElse(result, () => null) : null;
    const spaces: readonly KinBarSpace[] = work ? (snapshot?.spaces ?? []) : [];
    const lists =
      work && kinListSections(me?.shell).some((section) => section.on)
        ? get(kinReads.lists(target, false))
        : null;
    const layout = kinBarLayout({
      destinations: work ? places.destinations : ["chats"],
      shell: me?.shell,
      seesClients: me != null && kinSeesClients(me),
      bar: snapshot?.bar,
      spaces,
      lists: lists ? (AsyncResult.getOrElse(lists, () => null)?.lists ?? []) : [],
    });
    const loading =
      access._tag === "Initial" || result?._tag === "Initial" || lists?._tag === "Initial";
    const status = loading ? "loading" : snapshot?.bar === undefined ? "unavailable" : "ready";
    return {
      ...layout,
      work,
      spaces,
      spaceNeedsYou: kinBarSpaceNeedsYou(spaces),
      refreshing: result !== null && AsyncResult.isWaiting(result),
      answered: places.answered && (allowed === "granted" || allowed === "refused"),
      known: !loading && result?._tag !== "Failure" && lists?._tag !== "Failure",
      status,
      bar: snapshot?.bar ?? null,
      owner,
    } as const;
  });
});

export const kinBarAtom = ({ environmentId, orgId }: KinWorkTarget) =>
  family(JSON.stringify({ environmentId, orgId }));

/** The dock's names in the language on screen, and the one Deals takes while it opens Prospects. */
function useBarLabels() {
  const m = useMessages();
  return { ...kinDockNativeTitles(undefined, m), prospects: m(KIN_PROSPECTS_NAME) };
}

export function useKinBarSpaceTitle(target: KinWorkTarget, space: string) {
  const model = useAtomValue(kinBarAtom(target));
  return kinBarSpaceTitle(model.choices, space, useBarLabels());
}

/** What the bar calls the place deals live in: Prospects, or the name the team gave it. */
export function useKinDealsTitle(target: KinWorkTarget) {
  const m = useMessages();
  return useKinBarSpaceTitle(target, "prospects") ?? m(KIN_DEALS_TAB);
}

export function useKinBar(target: KinWorkTarget) {
  const model = useAtomValue(kinBarAtom(target));
  const labels = useBarLabels();
  const choices = model.choices.map((choice) => ({
    ...choice,
    title: kinBarChoiceTitle(choice, labels, kinDockNativeTab(choice.id)),
  }));
  const canEditBar = useAtomValue(kinClient.spacesSetBar.permissionAtom(target.environmentId));
  const run = useAtomCommand(kinClient.spacesSetBar, { reportFailure: false });
  const refresh = () => {
    appAtomRegistry.refresh(directory(target));
  };
  const save = async (
    scope: KinSpaceSetBarInput["scope"],
    rev: number,
    tabs: KinSpaceSetBarInput["tabs"],
  ) => {
    if (!canEditBar) return false;
    const result = await run({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, scope, rev, tabs },
    });
    appAtomRegistry.refresh(directory(target));
    return result._tag === "Success";
  };
  return { ...model, choices, save, refresh, canEditBar };
}
