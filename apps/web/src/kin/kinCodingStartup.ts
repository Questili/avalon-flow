import type { AppRouter } from "../router";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinListAt } from "./kinListSwitch";

/**
 * Starts T3's coding-only services the first time the page shows a coding screen, and keeps
 * them for the rest of the page. Over Avalon Flow's screens their shortcuts do nothing (see
 * `CODING_COMMANDS` in kinListSwitch) and their notices follow runs a coding screen starts, so
 * a person who only opens Chats or Tasks never downloads them.
 */
export function startCodingServicesOnCodingScreen(router: AppRouter): void {
  let started = false;
  const startOnCodingScreen = () => {
    if (started || kinListAt(router.state.location.pathname) === "kin") return;
    started = true;
    void import("../browser/BrowserProfileReporter").then((module) =>
      module.startBrowserProfileReporting(),
    );
    void import("../shortcuts/chatRouteCommands").then((module) =>
      module.installChatRouteCommands(router),
    );
    void import("../components/chat/OpenInPickerShortcut").then((module) =>
      module.registerOpenFavoriteEditorCommand(),
    );
    void import("../components/pullRequest/guide/PullRequestGuideRunCoordinator").then((module) =>
      module.startGuideRunNotifications(appAtomRegistry, router),
    );
  };
  startOnCodingScreen();
  router.subscribe("onResolved", startOnCodingScreen);
}
