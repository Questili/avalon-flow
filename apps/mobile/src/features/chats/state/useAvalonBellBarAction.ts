import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { useAvalonBellUnread } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import { useGT, useMessages } from "gt-react-native";

import { avalonBellBarAction } from "../avalonHomeTabs";
import type { AvalonBarAction } from "../components/AvalonAppBar";
import { avalonBell } from "./avalonClient";
import { useAvalonOpenState } from "./useAvalonAttention";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** The Bell for a company's bar: how many things need this person, else a dot for news. */
export function useAvalonBellBarAction(
  target: AvalonWorkTarget | null,
  needs: number,
): AvalonBarAction | null {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const mayRead = useAtomValue(avalonBell.listRead.permissionAtom(target?.environmentId ?? null));
  const news = useAvalonBellUnread(avalonBell, mayRead ? target : null) > 0;
  const needsFailed = useAvalonOpenState(target).failed;
  if (target === null) return null;
  return avalonBellBarAction({
    workTarget: target,
    needs,
    needsFailed,
    news,
    bellLabel: m(AVALON_HOME.title),
    needYouLabel: (count) => gt`${{ count }} need you`,
    newUpdatesLabel: gt`new updates`,
    onOpen: (to) => navigation.navigate("AvalonWaiting", to),
  });
}
