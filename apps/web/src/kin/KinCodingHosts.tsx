import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { kinLazy, KinLazy } from "./KinLazy";
import { kinListAt } from "./kinListSwitch";

const T3CodingHosts = kinLazy(() =>
  import("./T3CodingHosts").then((module) => ({ default: module.T3CodingHosts })),
);

/**
 * T3's coding-only hosts, loaded with the first screen that is not Avalon Flow's and kept from
 * then on, so a dialog open on a coding screen survives a visit to Chats. Confirmations, device
 * approval, the running-thread keep-alive, desktop links and the theme editor stay in the root on every route.
 */
export function KinCodingHosts(props: { readonly primaryEnvironmentAuthenticated: boolean }) {
  const onCodingScreen = useLocation({
    select: (location) => kinListAt(location.pathname) !== "kin",
  });
  const [shown, setShown] = useState(onCodingScreen);
  if (onCodingScreen && !shown) setShown(true);
  if (!shown) return null;
  return (
    <KinLazy line fallback={null}>
      <T3CodingHosts primaryEnvironmentAuthenticated={props.primaryEnvironmentAuthenticated} />
    </KinLazy>
  );
}
