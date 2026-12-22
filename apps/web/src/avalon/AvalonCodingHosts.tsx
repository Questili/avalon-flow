import { useLocation } from "@tanstack/react-router";
import { useState } from "react";

import { isElectron } from "../env";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { avalonListAt } from "./avalonListSwitch";

const T3CodingHosts = avalonLazy(() =>
  import("./T3CodingHosts").then((module) => ({ default: module.T3CodingHosts })),
);

const SnapShotCoordinator = avalonLazy(() =>
  import("../components/desktop/SnapShotCoordinator").then((module) => ({
    default: module.SnapShotCoordinator,
  })),
);

/**
 * T3's coding-only hosts, loaded with the first coding screen and kept, so a dialog open there
 * survives a visit to Chats. The root's own hosts stay on every route; so does the desktop's
 * screen capture, whose shortcut works from any screen.
 */
export function AvalonCodingHosts(props: { readonly primaryEnvironmentAuthenticated: boolean }) {
  const onCodingScreen = useLocation({
    select: (location) => avalonListAt(location.pathname) !== "avalon",
  });
  const [shown, setShown] = useState(onCodingScreen);
  if (onCodingScreen && !shown) setShown(true);
  return (
    <>
      {isElectron ? (
        <AvalonLazy line fallback={null}>
          <SnapShotCoordinator />
        </AvalonLazy>
      ) : null}
      {shown ? (
        <AvalonLazy line fallback={null}>
          <T3CodingHosts primaryEnvironmentAuthenticated={props.primaryEnvironmentAuthenticated} />
        </AvalonLazy>
      ) : null}
    </>
  );
}
