import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_SCHEDULED } from "@t3tools/client-runtime/avalon/avalonScheduled";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { avalonPlacesAtom } from "./avalonChatOnly";
import { avalonScheduled } from "./avalonScheduled";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Settings carries the same menu only for people without Tasks. */
export function useAvalonTaskMenus(
  target: AvalonWorkTarget,
  page: "tasks" | "settings" | "project",
): ReadonlyArray<AppBarMenu> {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const places = useAtomValue(avalonPlacesAtom(target));
  const shown = page === "tasks" || (page === "settings" && !places.destinations.includes("tasks"));
  const scheduled = useAtomValue(avalonScheduled.listRead.permissionAtom(target.environmentId));
  if (!shown) return [];

  const params = { environmentId: String(target.environmentId), orgId: String(target.orgId) };
  const items: AppBarMenuItem[] = [];
  if (scheduled) {
    items.push({
      id: "scheduled",
      title: m(AVALON_SCHEDULED.title),
      icon: "calendar.badge.clock",
      onPress: () => navigation.dispatch(StackActions.push("AvalonScheduled", params)),
    });
  }
  return items.length ? [{ title: gt`More actions`, icon: "ellipsis", items }] : [];
}
