import { StackActions, useNavigation } from "@react-navigation/native";

import type { KinWorkTarget } from "../state/useKinWork";

/** Opens a record's file on the screen Files opens it on. */
export function useEngineOpenFile(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (id: string, name: string) =>
    navigation.dispatch(StackActions.push("KinFile", { ...target, file: id, name }));
}
