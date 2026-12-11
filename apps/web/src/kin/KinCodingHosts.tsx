import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { isElectron } from "../env";
import { kinLazy, KinLazy } from "./KinLazy";
import { kinListAt } from "./kinListSwitch";
import { useKinLoadAhead } from "./kinNextCode";
import { KIN_WEB_ONLY } from "./kinWebOnly";

const T3CodingHosts = kinLazy(() =>
  import("./T3CodingHosts").then((module) => ({ default: module.T3CodingHosts })),
);

const SnapShotCoordinator = kinLazy(() =>
  import("../components/desktop/SnapShotCoordinator").then((module) => ({
    default: module.SnapShotCoordinator,
  })),
);

const loadT3CodingHosts = () => T3CodingHosts.load();
const loadSnapShotCoordinator = () => SnapShotCoordinator.load();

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
  useKinLoadAhead(isElectron, loadSnapShotCoordinator, "quiet");
  useKinLoadAhead(
    !KIN_WEB_ONLY && props.primaryEnvironmentAuthenticated,
    loadT3CodingHosts,
    "quiet",
  );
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
