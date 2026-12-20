import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { KIN_SCHEDULED } from "@t3tools/client-runtime/kin/kinScheduled";
import { useGT, useMessages } from "gt-react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { kinPlacesAtom } from "./kinChatOnly";
import { kinScheduled } from "./kinScheduled";
import type { KinWorkTarget } from "./useKinWork";

/** Settings carries the same menu only for people without Tasks. */
export function useKinTaskMenus(
  target: KinWorkTarget,
  page: "tasks" | "settings" | "project",
): ReadonlyArray<AppBarMenu> {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const places = useAtomValue(kinPlacesAtom(target));
  const shown = page === "tasks" || (page === "settings" && !places.destinations.includes("tasks"));
  const scheduled = useAtomValue(kinScheduled.listRead.permissionAtom(target.environmentId));
  if (!shown) return [];

  const params = { environmentId: String(target.environmentId), orgId: String(target.orgId) };
  const items: AppBarMenuItem[] = [];
  if (scheduled) {
    items.push({
      id: "scheduled",
      title: m(KIN_SCHEDULED.title),
      icon: "calendar.badge.clock",
      onPress: () => navigation.dispatch(StackActions.push("KinScheduled", params)),
    });
  }
  return items.length ? [{ title: gt`More actions`, icon: "ellipsis", items }] : [];
}
