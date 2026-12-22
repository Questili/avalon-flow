import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { makeKinEngineGovernHooks } from "@t3tools/client-runtime/kin/engine/governHooks";
import type { EnvironmentId, KinEngineCard } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { kinOwnerLevelAtom } from "../../state/kinChatOnly";
import { kinHookApp } from "../../state/kinHookApp";
import type { KinWorkTarget } from "../../state/useKinWork";
import { engineDefinitions, kinEngineShownAtom } from "../useKinEngine";
import { governMenuEntries, type GovernPart } from "./governState";

export const {
  useKinEnginePeople,
  useKinEngineVersions,
  useKinEngineNotes,
  useKinEngineArchive,
  useKinEngineAutomations,
} = makeKinEngineGovernHooks(kinHookApp, { engineDefinitions });

/** Whether the viewer runs this company (owner or co-owner), including on an offline owner phone. */
export const useKinEngineOwner = (environmentId: EnvironmentId): boolean =>
  useAtomValue(kinOwnerLevelAtom(environmentId));

/** Whether a draft of this Space is waiting, which going back or bringing back would replace. */
export const useEngineDraftWaits = (target: KinWorkTarget, space: string): boolean =>
  useAtomValue(kinEngineShownAtom(target)).drafts.some((one) => one.draftId === space);

/** Opens a Space's draft on the phone, where it is checked and put live. */
export function useOpenEngineDraft(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (space: string, draftId = space, mode: "push" | "replace" = "push") => {
    const params = { ...target, space, draft: draftId };
    navigation.dispatch(
      mode === "replace"
        ? StackActions.replace("KinEngine", params)
        : StackActions.push("KinEngine", params),
    );
  };
}

/** Owner-only Space management items for a live Space's overflow menu; empty for everyone else. */
export function useEngineManageMenuItems(
  target: KinWorkTarget,
  space: Pick<KinEngineCard, "space" | "name" | "paused"> | null,
): ReadonlyArray<AppBarMenuItem> {
  const navigation = useNavigation();
  const gt = useGT();
  const owner = useKinEngineOwner(target.environmentId);
  const entries = governMenuEntries(owner, space);
  if (entries.length === 0 || space === null) return [];
  const open = (part: GovernPart) =>
    navigation.dispatch(
      StackActions.push("KinEngineManage", {
        ...target,
        space: space.space,
        name: space.name,
        paused: space.paused,
        part,
      }),
    );
  const titles = {
    people: gt`Who can open it`,
    automations: gt`What it does by itself`,
    versions: gt`Versions`,
    pause: gt`Pause or archive`,
    resume: gt`Turn on or archive`,
  };
  return entries.map((entry) => ({
    id: entry.id,
    title: titles[entry.kind],
    icon: entry.icon,
    onPress: () => open(entry.part),
  }));
}
