import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { makeAvalonEngineAdjustHooks } from "@t3tools/client-runtime/avalon/engine/adjustHooks";
import { makeAvalonEngineGovernHooks } from "@t3tools/client-runtime/avalon/engine/governHooks";
import { avalonPlacesFor, avalonSpacePlaces } from "@t3tools/client-runtime/avalon/engine/places";
import type { EnvironmentId, AvalonEngineCard } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenuItem } from "../../../../components/ui/AppBar.types";
import { avalonOwnerLevelAtom } from "../../state/avalonChatOnly";
import { avalonHookApp } from "../../state/avalonHookApp";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import {
  dismissAvalonEngineDone,
  engineDefinitions,
  avalonEngineShownAtom,
  sayAvalonEngineDone,
} from "../useAvalonEngine";
import { governMenuEntries, type GovernMenuEntry } from "./governState";

export const {
  useAvalonEnginePeople,
  useAvalonEnginePersonSpaces,
  useAvalonEngineVersions,
  useAvalonEngineNewer,
  useAvalonSpaceLooks,
  useAvalonEngineNotes,
  useAvalonEngineArchive,
  useAvalonEngineFeeds,
  useAvalonEnginePlace,
  useAvalonEngineAutomations,
} = makeAvalonEngineGovernHooks(avalonHookApp, { engineDefinitions });

export const { useAvalonEngineAdjust } = makeAvalonEngineAdjustHooks(avalonHookApp, {
  engineDefinitions,
});

/** Whether the viewer runs this company (owner or co-owner), including on an offline owner phone. */
export const useAvalonEngineOwner = (environmentId: EnvironmentId): boolean =>
  useAtomValue(avalonOwnerLevelAtom(environmentId));

/** Whether a draft of this Space is waiting, which going back or bringing back would replace. */
export const useEngineDraftWaits = (target: AvalonWorkTarget, space: string): boolean =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some((one) => one.draftId === space);

/** Opens a Space's draft on the phone, where it is checked and put live. */
export function useOpenEngineDraft(target: AvalonWorkTarget) {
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
        ? StackActions.replace("AvalonEngine", params)
        : StackActions.push("AvalonEngine", params),
    );
  };
}

/** An owner's "Move into…" and "Take out" for one Space. The page then offers the way back. */
function useEnginePlaceItems(
  target: AvalonWorkTarget,
  space: string | undefined,
): ReadonlyArray<AppBarMenuItem> {
  const gt = useGT();
  const m = useMessages();
  const { may, place } = useAvalonEnginePlace(target);
  const { spaces } = useAtomValue(avalonEngineShownAtom(target));
  const card = spaces.find((one) => one.space === space);
  if (!may || card === undefined) return [];
  const say = (text: string, back: (() => void) | null) => sayAvalonEngineDone(target, text, back);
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
          back.ok ? dismissAvalonEngineDone() : say(back.problem, null),
        ),
    );
  };
  const into = avalonPlacesFor(avalonSpacePlaces(spaces), card.space);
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
            title: m(AVALON_ENGINE_MANAGE_COPY.takeOutOf(card.inside.name)),
            icon: "arrow.up.right",
            onPress: () => void move(null),
          },
        ]),
  ];
}

/** Owner-only Space management items for a live Space's overflow menu; empty for everyone else. */
export function useEngineManageMenuItems(
  target: AvalonWorkTarget,
  space: Pick<AvalonEngineCard, "space" | "name"> | null,
): ReadonlyArray<AppBarMenuItem> {
  const navigation = useNavigation();
  const gt = useGT();
  const owner = useAvalonEngineOwner(target.environmentId);
  const entries = governMenuEntries(owner, space);
  const places = useEnginePlaceItems(target, space?.space);
  if (space === null) return [];
  if (entries.length === 0) return [];
  const open = ({ part, kind }: GovernMenuEntry) =>
    navigation.dispatch(
      StackActions.push("AvalonEngineManage", {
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

/** What this person paid themselves: another way to add to the Space that takes it. */
export function useEngineWhatIPaid(
  target: AvalonWorkTarget,
  space: Pick<AvalonEngineCard, "space" | "name" | "ownMail"> | null,
): AppBarMenuItem | null {
  const navigation = useNavigation();
  const m = useMessages();
  if (space?.ownMail === undefined) return null;
  return {
    id: "own-mail",
    title: m(AVALON_ENGINE_MAIL_COPY.whatIPaid),
    icon: "doc.text",
    onPress: () =>
      navigation.dispatch(
        StackActions.push("AvalonEngineManage", {
          ...target,
          space: space.space,
          name: space.name,
          part: "mail",
          own: true,
        }),
      ),
  };
}
