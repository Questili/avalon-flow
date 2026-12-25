import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { avalonDeviceFile } from "../state/avalonDeviceFile";
import { createAvalonBadges } from "./avalonBadge";

export const avalonBadges =
  Platform.OS === "ios"
    ? createAvalonBadges(
        avalonDeviceFile("avalon-badge-versions.json"),
        Notifications.setBadgeCountAsync,
      )
    : null;
