import { useNavigation, usePreventRemove } from "@react-navigation/native";

const accessEnded = Symbol("kinAccessEnded");

type StackRoute = { readonly name: string; readonly key: string; readonly params?: object };

/** Remove the ended company's screens, not another company's form or a coding workspace. */
export function kinRevocationReset(
  current: readonly StackRoute[],
  ended: readonly string[],
  homeEnded: boolean,
) {
  const routes = current.filter(({ name, params }) => {
    if (name === "KinJoin") return true;
    if (!name.startsWith("Kin") && name !== "SettingsKin" && name !== "ThreadAttachment")
      return true;
    const id = params && "environmentId" in params ? params.environmentId : undefined;
    return typeof id === "string" ? !ended.includes(id.trim()) : !homeEnded;
  });
  if (routes.length === current.length) return undefined;
  const kept = routes.length === 0 ? [{ name: "Home" }] : routes;
  return {
    type: "RESET" as const,
    [accessEnded]: true,
    payload: { index: kept.length - 1, routes: kept },
  };
}

export function useKinPreventRemove(
  prevent: boolean,
  confirm: Parameters<typeof usePreventRemove>[1],
) {
  const navigation = useNavigation();
  usePreventRemove(prevent, (event) => {
    // Continue the exact action so React Navigation remembers the guards it already visited.
    if (accessEnded in event.data.action) return navigation.dispatch(event.data.action);
    confirm(event);
  });
}
