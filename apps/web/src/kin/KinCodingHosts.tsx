import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { isElectron } from "../env";
import { kinLazy, KinLazy } from "./KinLazy";
import { kinListAt } from "./kinListSwitch";

const T3CodingHosts = kinLazy(() =>
  import("./T3CodingHosts").then((module) => ({ default: module.T3CodingHosts })),
);

const SnapShotCoordinator = kinLazy(() =>
  import("../components/desktop/SnapShotCoordinator").then((module) => ({
    default: module.SnapShotCoordinator,
  })),
);

/**
 * T3's coding-only hosts, loaded with the first coding screen and kept, so a dialog open there
 * survives a visit to Chats. The root's own hosts stay on every route; so does the desktop's
 * screen capture, whose shortcut works from any screen.
 */
export function KinCodingHosts(props: { readonly primaryEnvironmentAuthenticated: boolean }) {
  const onCodingScreen = useLocation({
    select: (location) => kinListAt(location.pathname) !== "kin",
  });
  const [shown, setShown] = useState(onCodingScreen);
  if (onCodingScreen && !shown) setShown(true);
  return (
    <>
      {isElectron ? (
        <KinLazy line fallback={null}>
          <SnapShotCoordinator />
        </KinLazy>
      ) : null}
      {shown ? (
        <KinLazy line fallback={null}>
          <T3CodingHosts primaryEnvironmentAuthenticated={props.primaryEnvironmentAuthenticated} />
        </KinLazy>
      ) : null}
    </>
  );
}
