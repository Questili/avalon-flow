import { useWindowDimensions, View } from "react-native";

import { kinHomeTitleStyle } from "../../../components/ui/headerFit";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { KinHomeScreen } from "../../chats/KinHomeScreen";
import { KinUpdateScreen, useKinAppScreen } from "../../chats/KinUpdateScreen";
import { useKinHome } from "../../chats/state/kinHome";
import { WorkspaceRootScreen } from "./WorkspaceRootScreen";

/**
 * Home is the coding workspace, or only Kin: in a Kin-only build, on a phone that holds nothing
 * but a teammate's session, and wherever a host runs Kin.
 */
export function AppHomeScreen() {
  const home = useKinHome();
  const { fontScale } = useWindowDimensions();
  if (home === "loading") return <HomeLoading />;
  return (
    <>
      <NativeStackScreenOptions
        options={{ headerTitleStyle: kinHomeTitleStyle(fontScale, home) }}
      />
      {home === "kin" ? <KinAppHome /> : <WorkspaceRootScreen />}
    </>
  );
}

/** Kin's home, unless the host needs a newer app than this one; the coding workspace never is. */
function KinAppHome() {
  const screen = useKinAppScreen();
  return screen._tag === "home" ? (
    <KinHomeScreen hostOlder={screen.hostOlder} />
  ) : (
    <KinUpdateScreen screen={screen} />
  );
}

const HomeLoading = () => <View className="flex-1 bg-screen" />;
