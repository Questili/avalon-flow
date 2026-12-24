import { StackActions, useNavigation } from "@react-navigation/native";

import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** Opens a record's file on the screen Files opens it on. */
export function useEngineOpenFile(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  return (id: string, name: string) =>
    navigation.dispatch(StackActions.push("AvalonFile", { ...target, file: id, name }));
}
