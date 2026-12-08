import type { AppRouter } from "../router";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinListAt } from "./kinListSwitch";

type CodingService = (router: AppRouter) => Promise<unknown>;

const CODING_SERVICES: ReadonlyArray<CodingService> = [
  // The thread list's code, asked for with the page's own so the list doesn't wait to mount first.
  () => import("../components/Sidebar"),
  () =>
    import("../browser/BrowserProfileReporter").then((module) =>
      module.startBrowserProfileReporting(),
    ),
  (router) =>
    import("../shortcuts/chatRouteCommands").then((module) =>
      module.installChatRouteCommands(router),
    ),
  () =>
    import("../components/chat/OpenInPickerShortcut").then((module) =>
      module.registerOpenFavoriteEditorCommand(),
    ),
  (router) =>
    import("../components/pullRequest/guide/PullRequestGuideRunCoordinator").then((module) =>
      module.startGuideRunNotifications(appAtomRegistry, router),
    ),
];

/**
 * Starts T3's coding-only services, and fetches the thread list, on the first coding screen: over Avalon Flow's screens they do
 * nothing (see `CODING_COMMANDS` in kinListSwitch), so Chats and Tasks never download them. One
 * whose code failed to arrive is tried again on the next coding screen.
 */
export function startCodingServicesOnCodingScreen(
  router: AppRouter,
  services: ReadonlyArray<CodingService> = CODING_SERVICES,
): void {
  const states = services.map(() => "waiting" as "waiting" | "loading" | "started");
  const startOnCodingScreen = () => {
    if (kinListAt(router.state.location.pathname) === "kin") return;
    services.forEach((start, index) => {
      if (states[index] !== "waiting") return;
      states[index] = "loading";
      start(router).then(
        () => {
          states[index] = "started";
        },
        () => {
          states[index] = "waiting";
        },
      );
    });
  };
  startOnCodingScreen();
  router.subscribe("onResolved", startOnCodingScreen);
}
