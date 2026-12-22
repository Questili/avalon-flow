import { createContext, type ComponentRef } from "react";
import type { View } from "react-native";

/** Scrolls the chat's feed until `target` sits above the composer and keyboard; outside a feed, nothing. */
export const AvalonFeedReveal = createContext<(target: ComponentRef<typeof View>) => void>(
  () => {},
);
