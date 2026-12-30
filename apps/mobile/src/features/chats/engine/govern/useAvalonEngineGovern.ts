import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { makeAvalonEngineAdjustHooks } from "@t3tools/client-runtime/avalon/engine/adjustHooks";
import { AVALON_ENGINE_CHANGE_COPY as COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  makeAvalonEngineGovernHooks,
  type AvalonEngineReview,
} from "@t3tools/client-runtime/avalon/engine/governHooks";
import { avalonPlacesFor, avalonSpacePlaces } from "@t3tools/client-runtime/avalon/engine/places";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";

import { AVALON_ACTION_ICONS, type AvalonBarAct } from "../../components/avalonMenus";
import { avalonOwnerLevelAtom } from "../../state/avalonChatOnly";
import { avalonHookApp } from "../../state/avalonHookApp";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { sayAvalonEngineDone, engineDefinitions, avalonEngineShownAtom } from "../useAvalonEngine";
import { governMenuEntries, type GovernMenuEntry } from "./governState";
import { mayShowAgain } from "./mayShowAgain";

export const {
  useAvalonAskToOpen,
  useAvalonTaskAccessCalls,
  useAvalonEnginePeople,
  useAvalonEnginePersonSpaces,
  useAvalonEngineRestore,
  useAvalonEngineVersions,
  useAvalonEngineNewer,
  useAvalonSpaceLooks,
  useAvalonEngineNotes,
  useAvalonEngineArchive,
  useAvalonEngineFeeds,
  useAvalonEnginePlace,
  useAvalonEngineAutomations,
} = makeAvalonEngineGovernHooks(avalonHookApp, {
  engineDefinitions,
  avalonEngineShownAtom,
  mayShow: mayShowAgain,
});

export const { useAvalonEngineAdjust } = makeAvalonEngineAdjustHooks(avalonHookApp, {
  engineDefinitions,
  mayShow: mayShowAgain,
});

/** Whether the viewer runs this company (owner or co-owner), including on an offline owner phone. */
export const useAvalonEngineOwner = (environmentId: EnvironmentId): boolean =>
  useAtomValue(avalonOwnerLevelAtom(environmentId));

/** Whether one of this Space is waiting that isn't live, which bringing it back would replace. */
export const useEngineDraftWaits = (target: AvalonWorkTarget, space: string): boolean =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some((one) => one.draftId === space);

/** Whether a change to this live Space waits for its owner. */
export const useEngineChangeWaits = (target: AvalonWorkTarget, space: string): boolean =>
  useAtomValue(avalonEngineShownAtom(target)).drafts.some(
    (one) => one.changes && one.draftId === space,
  );

/** From settings, return to the Space. From a dock tab, keep Home underneath it for Back. */
export function useOpenEngineChange(target: AvalonWorkTarget, onPage = false) {
  const navigation = useNavigation();
  return (space: string, made: "offer" | number = 0) => {
    const params = { ...target, space, change: made };
    if (onPage) navigation.navigate("AvalonEngine", params);
    else navigation.dispatch(StackActions.popTo("AvalonEngine", params));
  };
}

/** An owner's "Move into…" and "Take out" for one Space. The page then offers the way back. */
function useEnginePlaceItems(
  target: AvalonWorkTarget,
  space: string | undefined,
): ReadonlyArray<AvalonBarAct> {
  const gt = useGT();
  const m = useMessages();
  const { may, place } = useAvalonEnginePlace(target);
  const { spaces } = useAtomValue(avalonEngineShownAtom(target));
  const card = spaces.find((one) => one.space === space);
  if (!may || card === undefined) return [];
  const here = { ...target, space: card.space };
  const move = async (into: { readonly space: string; readonly name: string } | null) => {
    const done = await place(card.space, into?.space ?? null);
    if (!done.ok) return sayAvalonEngineDone(here, done.problem, null);
    const { was } = done.value;
    sayAvalonEngineDone(
      here,
      into === null
        ? gt`${{ name: card.name }} has its own place now`
        : gt`${{ name: card.name }} is in ${{ place: into.name }} now`,
      async () => {
        const back = await place(card.space, was?.space ?? null, was?.at);
        return back.ok ? null : back.problem;
      },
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
            icon: AVALON_ACTION_ICONS.move,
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
            icon: AVALON_ACTION_ICONS.takeOut,
            onPress: () => void move(null),
          },
        ]),
  ];
}

/** Owner-only Space management items for a live Space's overflow menu; empty for everyone else. */
export function useEngineManageMenuItems(
  target: AvalonWorkTarget,
  space: Pick<AvalonEngineCard, "space" | "name"> | null,
  reviews: ReadonlyArray<AvalonEngineReview>,
  review: (one: AvalonEngineReview) => void,
): ReadonlyArray<AvalonBarAct> {
  const navigation = useNavigation();
  const gt = useGT();
  const owner = useAvalonEngineOwner(target.environmentId);
  const m = useMessages();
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
    ...reviews.map((one) => ({
      id: one.update ? "review-update" : "review-draft",
      title: m(one.update ? COPY.reviewUpdate : COPY.reviewDraft),
      icon: AVALON_ACTION_ICONS.edit,
      onPress: () => review(one),
    })),
    {
      id: "govern",
      title: gt`Manage Space`,
      icon: AVALON_ACTION_ICONS.manage,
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
): AvalonBarAct | null {
  const navigation = useNavigation();
  const m = useMessages();
  if (space?.ownMail === undefined) return null;
  return {
    id: "own-mail",
    title: m(AVALON_ENGINE_MAIL_COPY.whatIPaid),
    icon: AVALON_ACTION_ICONS.paid,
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
