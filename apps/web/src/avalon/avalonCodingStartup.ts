import type { MessageResolver } from "../i18n/messages";
import type { AppRouter } from "../router";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonListAt } from "./avalonListSwitch";

/** Resolves to the service's stop, when it has one. */
type CodingService = (router: AppRouter, m: MessageResolver) => Promise<unknown>;

const isStop = (value: unknown): value is () => void => typeof value === "function";

const CODING_SERVICES: ReadonlyArray<CodingService> = [
  // The thread list's code, asked for with the page's own so the list doesn't wait to mount first.
  () => import("../components/Sidebar"),
  () =>
    import("../browser/BrowserProfileReporter").then((module) =>
      module.startBrowserProfileReporting(),
    ),
  (router, m) =>
    import("../shortcuts/chatRouteCommands").then((module) =>
      module.installChatRouteCommands(router, m),
    ),
  () =>
    import("../components/chat/OpenInPickerShortcut").then((module) =>
      module.registerOpenFavoriteEditorCommand(),
    ),
  (router, m) =>
    import("../components/pullRequest/guide/PullRequestGuideRunCoordinator").then((module) =>
      module.startGuideRunNotifications(appAtomRegistry, router, m),
    ),
];

/**
 * Starts T3's coding-only services, and fetches the thread list, on the first coding screen: over Avalon Flow's screens they do
 * nothing (see `CODING_COMMANDS` in avalonListSwitch), so Chats and Tasks never download them. One
 * whose code failed to arrive is tried again on the next coding screen. The returned function
 * stops the ones started and starts no more.
 */
export function startCodingServicesOnCodingScreen(
  router: AppRouter,
  m: MessageResolver,
  services: ReadonlyArray<CodingService> = CODING_SERVICES,
): () => void {
  const states = services.map(() => "waiting" as "waiting" | "loading" | "started");
  const stops: Array<() => void> = [];
  let stopped = false;
  const startOnCodingScreen = () => {
    if (stopped || avalonListAt(router.state.location.pathname) === "avalon") return;
    services.forEach((start, index) => {
      if (states[index] !== "waiting") return;
      states[index] = "loading";
      start(router, m).then(
        (stop) => {
          states[index] = "started";
          if (!isStop(stop)) return;
          // Its code arrived after the stop.
          if (stopped) stop();
          else stops.push(stop);
        },
        () => {
          states[index] = "waiting";
        },
      );
    });
  };
  startOnCodingScreen();
  const stopWatching = router.subscribe("onResolved", startOnCodingScreen);
  return () => {
    stopped = true;
    stopWatching();
    for (const stop of stops) stop();
  };
}
