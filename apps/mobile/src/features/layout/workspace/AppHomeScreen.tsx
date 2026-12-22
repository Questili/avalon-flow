import { useWindowDimensions, View } from "react-native";

import { avalonHomeTitleStyle } from "../../../components/ui/headerFit";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AvalonHomeScreen } from "../../chats/AvalonHomeScreen";
import { AvalonUpdateScreen, useAvalonAppScreen } from "../../chats/AvalonUpdateScreen";
import { useAvalonHome } from "../../chats/state/avalonHome";
import { WorkspaceRootScreen } from "./WorkspaceRootScreen";

/**
 * Home is the coding workspace, or only Avalon: in an Avalon-only build, on a phone that holds nothing
 * but a teammate's session, and wherever a host runs Avalon.
 */
export function AppHomeScreen() {
  const home = useAvalonHome();
  const { fontScale } = useWindowDimensions();
  if (home === "loading") return <HomeLoading />;
  return (
    <>
      <NativeStackScreenOptions
        options={{ headerTitleStyle: avalonHomeTitleStyle(fontScale, home) }}
      />
      {home === "avalon" ? <AvalonAppHome /> : <WorkspaceRootScreen />}
    </>
  );
}

/** Avalon's home, unless the host needs a newer app than this one; the coding workspace never is. */
function AvalonAppHome() {
  const screen = useAvalonAppScreen();
  return screen._tag === "home" ? (
    <AvalonHomeScreen hostOlder={screen.hostOlder} />
  ) : (
    <AvalonUpdateScreen screen={screen} />
  );
}

const HomeLoading = () => <View className="flex-1 bg-screen" />;
