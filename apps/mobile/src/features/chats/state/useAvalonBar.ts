import { useAtomValue } from "@effect/atom-react";
import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonPlacesFromMe } from "@t3tools/client-runtime/avalon/avalonPlaces";
import { avalonSeesClients } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { avalonOwnerLevel, type AvalonSpaceSetBarInput } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  AVALON_PROSPECTS_NAME,
  avalonDockNativeTab,
  avalonDockNativeTitles,
} from "../components/avalonDockTitles";
import { avalonBarLayout } from "@t3tools/client-runtime/avalon/avalonBar";
import { avalonBarChoiceTitle, avalonBarSpaceTitle, type AvalonBarSpace } from "../avalonBar";
import { avalonPlacesAtom } from "./avalonChatOnly";
import { avalonClient } from "./avalonClient";
import type { AvalonWorkTarget } from "./useAvalonWork";

const directory = ({ environmentId, orgId }: AvalonWorkTarget) =>
  avalonClient.spacesList({ environmentId, input: { orgId } });

const family = Atom.family((key: string) => {
  const target = JSON.parse(key) as AvalonWorkTarget;
  const { environmentId } = target;
  return Atom.make((get) => {
    const access = get(avalonTeamAccessAtom(connectionAtomRuntime, environmentId, target.orgId));
    const me = access._tag === "Success" ? access.value : null;
    const owner = avalonOwnerLevel(me?.access);
    const allowed = get(avalonClient.workRead.permissionStateAtom(environmentId));
    const places =
      avalonPlacesFromMe({ me, ownerLevel: owner, work: allowed === "granted" }) ??
      get(avalonPlacesAtom(target));
    const work = places.answered && places.destinations.includes("tasks");
    const result = work ? get(directory(target)) : null;
    const snapshot = result ? AsyncResult.getOrElse(result, () => null) : null;
    const spaces: readonly AvalonBarSpace[] = work ? (snapshot?.spaces ?? []) : [];
    const layout = avalonBarLayout({
      destinations: work ? places.destinations : ["chats"],
      shell: me?.shell,
      seesClients: me != null && avalonSeesClients(me),
      bar: snapshot?.bar,
      spaces,
    });
    const loading = access._tag === "Initial" || result?._tag === "Initial";
    const status = loading ? "loading" : snapshot?.bar === undefined ? "unavailable" : "ready";
    return {
      ...layout,
      work,
      spaces,
      refreshing: result !== null && AsyncResult.isWaiting(result),
      answered: places.answered && (allowed === "granted" || allowed === "refused"),
      known: !loading && result?._tag !== "Failure",
      status,
      bar: snapshot?.bar ?? null,
      owner,
    } as const;
  });
});

export const avalonBarAtom = ({ environmentId, orgId }: AvalonWorkTarget) =>
  family(JSON.stringify({ environmentId, orgId }));

/** The dock's names in the language on screen, and the one Deals takes while it opens Prospects. */
function useBarLabels() {
  const m = useMessages();
  return { ...avalonDockNativeTitles(undefined, m), prospects: m(AVALON_PROSPECTS_NAME) };
}

export function useAvalonBarSpaceTitle(target: AvalonWorkTarget, space: string) {
  const model = useAtomValue(avalonBarAtom(target));
  return avalonBarSpaceTitle(model.choices, space, useBarLabels());
}

/** What the bar calls the place deals live in: Prospects, or the name the team gave it. */
export function useAvalonDealsTitle(target: AvalonWorkTarget) {
  const m = useMessages();
  return useAvalonBarSpaceTitle(target, "prospects") ?? m(AVALON_PROSPECTS_NAME);
}

export function useAvalonBar(target: AvalonWorkTarget) {
  const model = useAtomValue(avalonBarAtom(target));
  const labels = useBarLabels();
  const choices = model.choices.map((choice) => ({
    ...choice,
    title: avalonBarChoiceTitle(choice, labels, avalonDockNativeTab(choice.id)),
  }));
  const canEditBar = useAtomValue(avalonClient.spacesSetBar.permissionAtom(target.environmentId));
  const run = useAtomCommand(avalonClient.spacesSetBar, { reportFailure: false });
  const refresh = () => {
    appAtomRegistry.refresh(directory(target));
  };
  const save = async (
    scope: AvalonSpaceSetBarInput["scope"],
    rev: number,
    tabs: AvalonSpaceSetBarInput["tabs"],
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
