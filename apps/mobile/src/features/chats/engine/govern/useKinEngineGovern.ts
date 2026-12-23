import { KIN_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/kin/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { makeKinEngineAdjustHooks } from "@t3tools/client-runtime/kin/engine/adjustHooks";
import { makeKinEngineGovernHooks } from "@t3tools/client-runtime/kin/engine/governHooks";
import { kinPlacesFor, kinSpacePlaces } from "@t3tools/client-runtime/kin/engine/places";
import type { EnvironmentId, KinEngineCard } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { kinOwnerLevelAtom } from "../../state/kinChatOnly";
import { kinHookApp } from "../../state/kinHookApp";
import type { KinWorkTarget } from "../../state/useKinWork";
import {
  dismissKinEngineDone,
  engineDefinitions,
  kinEngineShownAtom,
  sayKinEngineDone,
} from "../useKinEngine";
import { governMenuEntries, type GovernMenuEntry } from "./governState";

export const {
  useKinEnginePeople,
  useKinEnginePersonSpaces,
  useKinEngineVersions,
  useKinEngineNotes,
  useKinEngineArchive,
  useKinEngineFeeds,
  useKinEnginePlace,
  useKinEngineAutomations,
} = makeKinEngineGovernHooks(kinHookApp, { engineDefinitions });

export const { useKinEngineAdjust } = makeKinEngineAdjustHooks(kinHookApp, { engineDefinitions });

/** Whether the viewer runs this company (owner or co-owner), including on an offline owner phone. */
export const useKinEngineOwner = (environmentId: EnvironmentId): boolean =>
  useAtomValue(kinOwnerLevelAtom(environmentId));

/** Whether a draft of this Space is waiting, which going back or bringing back would replace. */
export const useEngineDraftWaits = (target: KinWorkTarget, space: string): boolean =>
  useAtomValue(kinEngineShownAtom(target)).drafts.some((one) => one.draftId === space);

/** Opens a Space's draft on the phone, where it is checked and put live. */
export function useOpenEngineDraft(target: KinWorkTarget) {
  const navigation = useNavigation();
  /** `made` is the revision Settings just made, which then checks itself. */
  return (space: string, draftId = space, mode: "push" | "replace" = "push", made?: number) => {
    const params = {
      ...target,
      space,
      draft: draftId,
      ...(made === undefined ? {} : { made }),
    };
    navigation.dispatch(
      mode === "replace"
        ? StackActions.replace("KinEngine", params)
        : StackActions.push("KinEngine", params),
    );
  };
}

/** An owner's "Move into…" and "Take out" for one Space. The page then offers the way back. */
function useEnginePlaceItems(
  target: KinWorkTarget,
  space: string | undefined,
): ReadonlyArray<AppBarMenuItem> {
  const gt = useGT();
  const m = useMessages();
  const { may, place } = useKinEnginePlace(target);
  const { spaces } = useAtomValue(kinEngineShownAtom(target));
  const card = spaces.find((one) => one.space === space);
  if (!may || card === undefined) return [];
  const say = (text: string, back: (() => void) | null) => sayKinEngineDone(target, text, back);
  const move = async (into: { readonly space: string; readonly name: string } | null) => {
    const done = await place(card.space, into?.space ?? null);
    if (!done.ok) return say(done.problem, null);
    const { was } = done.value;
    say(
      into === null
        ? gt`${{ name: card.name }} has its own place now`
        : gt`${{ name: card.name }} is in ${{ place: into.name }} now`,
      () =>
        void place(card.space, was?.space ?? null, was?.at).then((back) =>
          back.ok ? dismissKinEngineDone() : say(back.problem, null),
        ),
    );
  };
  const into = kinPlacesFor(kinSpacePlaces(spaces), card.space);
  return [
    ...(into.length === 0
      ? []
      : [
          {
            id: "place:into",
            title: gt({ context: "menu, keeps a Space inside another" })`Move into…`,
            icon: "folder",
            items: into.map((one) => ({
              id: `place:into:${one.space}`,
              title: one.name,
              onPress: () => void move(one),
            })),
          },
        ]),
    ...(card.inside === undefined
      ? []
      : [
          {
            id: "place:out",
            title: m(KIN_ENGINE_MANAGE_COPY.takeOutOf(card.inside.name)),
            icon: "arrow.up.right",
            onPress: () => void move(null),
          },
        ]),
  ];
}

/** Owner-only Space management items for a live Space's overflow menu; empty for everyone else. */
export function useEngineManageMenuItems(
  target: KinWorkTarget,
  space: Pick<KinEngineCard, "space" | "name"> | null,
): ReadonlyArray<AppBarMenuItem> {
  const navigation = useNavigation();
  const gt = useGT();
  const owner = useKinEngineOwner(target.environmentId);
  const entries = governMenuEntries(owner, space);
  const places = useEnginePlaceItems(target, space?.space);
  if (entries.length === 0 || space === null) return [];
  const open = ({ part, kind }: GovernMenuEntry) =>
    navigation.dispatch(
      StackActions.push("KinEngineManage", {
        ...target,
        space: space.space,
        name: space.name,
        ...(part === null ? {} : { part }),
        ...(kind === "icon" ? { pickIcon: true } : {}),
      }),
    );
  const titles = {
    people: gt({ context: "tab, who can open a Space" })`People`,
    icon: gt`Change the icon`,
    manage: gt`All settings`,
  };
  return [
    {
      id: "govern",
      title: gt`Manage Space`,
      icon: "gearshape",
      items: [
        ...entries.map((entry) => ({
          id: entry.id,
          title: titles[entry.kind],
          icon: entry.icon,
          onPress: () => open(entry),
        })),
        ...places,
      ],
    },
  ];
}
