import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { KIN_BELL } from "@t3tools/client-runtime/kin/kinBell";
import { useKinBellUnread } from "@t3tools/client-runtime/kin/react/useKinBell";
import { useMessages } from "gt-react-native";

import type { KinBarAction } from "../components/KinAppBar";
import { kinBell } from "./kinClient";
import type { KinWorkTarget } from "./useKinWork";

/** The bell over Chats, with how many are unread; null where this person has none. */
export function useKinBellAction(target: KinWorkTarget | null): KinBarAction | null {
  const m = useMessages();
  const navigation = useNavigation();
  const allowed = useAtomValue(kinBell.listRead.permissionAtom(target?.environmentId ?? null));
  const count = kinAttentionBadge(useKinBellUnread(kinBell, allowed ? target : null));
  if (target === null || !allowed) return null;
  return {
    accessibilityLabel: m(count === null ? KIN_BELL.title : KIN_BELL.unread(count)),
    icon: "bell",
    primary: true,
    onPress: () => navigation.navigate("KinBell", target),
    ...(count === null ? {} : { count }),
  };
}
