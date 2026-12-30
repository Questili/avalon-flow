import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";

import * as Electron from "electron";
import { msg } from "gt-i18n";

import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { avalonRecoveryPairPage } from "@t3tools/client-runtime/avalon/avalonRecoveryAddress";
import { AVALON_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts/avalonPeople";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopWebLinks from "../app/DesktopWebLinks.ts";
import * as ElectronDialog from "../electron/ElectronDialog.ts";
import * as ElectronMenu from "../electron/ElectronMenu.ts";
import { DESKTOP_HOST, getDesktopScheme, getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronShell from "../electron/ElectronShell.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import { m } from "../i18n/messages.ts";
import * as DesktopWindow from "../window/DesktopWindow.ts";
import {
  avalonShellAllowsPermission,
  avalonShellAllowsReveal,
  avalonShellCrashReload,
  avalonShellDownloadName,
  avalonShellNavigation,
  avalonShellOutsideOpen,
  avalonShellRedeemResult,
  avalonShellRootRedirect,
  avalonShellSessionProbe,
  avalonTeamHome,
  readAvalonDesktopLink,
  readAvalonOsLink,
} from "./avalonDesktopLink.ts";
import { isAppPageUrl } from "./appPage.ts";
import * as Channels from "./avalonShellChannels.ts";
import {
  AVALON_SHELL_COPY,
  AVALON_SHELL_PAGE_HTML,
  AVALON_SHELL_PAGE_POLICY,
  AVALON_SHELL_PAGE_SCRIPT,
  avalonShellJoinQuestion,
  type AvalonShellView,
} from "./avalonShellPages.ts";
import { makeAvalonShellTransitions } from "./avalonShellTransitions.ts";

/**
 * What this computer is to Avalon, kept in the desktop's state folder. `join` is a window on the
 * team's host; phase 2 adds `host` (this computer runs the team's Avalon).
 */
const AvalonShellSettings = Schema.Struct({
  mode: Schema.Literal("join"),
  origin: Schema.String,
});
type AvalonShellSettings = typeof AvalonShellSettings.Type;
const decodeSettings = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonShellSettings));

const AVALON_SHELL_SETTINGS_FILE = "avalon-desktop.json";
const PAIR_PAGE = "/pair";
const PAIR_SESSION_ROUTE = "/api/auth/browser-session";
const SESSION_STATE_ROUTE = "/api/auth/session";
const SESSION_PROBE_TIMEOUT_MS = 10_000;
const ERR_ABORTED = -3;
const HOST_DOWN_STATUSES = new Set([502, 503, 504]);

const { logInfo, logWarning } = makeComponentLogger("avalon-shell");

const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(AvalonShellSettings));

class AvalonShellSessionCheckError extends Schema.TaggedError<AvalonShellSessionCheckError>()(
  "AvalonShellSessionCheckError",
  { cause: Schema.Defect() },
) {}

class AvalonShellClearStorageError extends Schema.TaggedError<AvalonShellClearStorageError>()(
  "AvalonShellClearStorageError",
  { cause: Schema.Defect() },
) {}

export class AvalonShell extends Context.Service<
  AvalonShell,
  {
    /** Serves the app's own pages and their controls, in place of the bundled server. */
    readonly start: Effect.Effect<boolean, DesktopIpc.DesktopIpcRegistrationError, Scope.Scope>;
    /** A join link the operating system handed over: `kin://kin/join?link=…` or `kin://pair?…`. */
    readonly receiveLink: (url: string) => Effect.Effect<void>;
    readonly useDifferentLink: Effect.Effect<void>;
    /** Asks first, then leaves the team on this computer: the way out that needs no new link. */
    readonly signOut: Effect.Effect<void>;
    readonly openHostInBrowser: Effect.Effect<void>;
  }
>()("@t3tools/desktop/avalon/AvalonShell") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const assets = yield* DesktopAssets.DesktopAssets;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const electronDialog = yield* ElectronDialog.ElectronDialog;
  const electronMenu = yield* ElectronMenu.ElectronMenu;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronTheme = yield* ElectronTheme.ElectronTheme;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const ipc = yield* DesktopIpc.DesktopIpc;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const mainWindowMutex = yield* Semaphore.make(1);
  const transitionLock = yield* Semaphore.make(1);
  /** Open once the app's scheme, the session's rules and the IPC guard are installed. */
  const rulesInstalled = yield* Deferred.make<void>();
  const context = yield* Effect.context<Path.Path>();
  const runPromise = Effect.runPromiseWith(context);
  const runSync = Effect.runSyncWith(context);

  const appUrl = getDesktopUrl(environment.isDevelopment);
  const appScheme = getDesktopScheme(environment.isDevelopment);
  const settingsPath = path.join(environment.stateDir, AVALON_SHELL_SETTINGS_FILE);
  const preloadPath = path.join(path.dirname(environment.preloadPath), "avalon-shell-preload.cjs");
  const isAppPage = isAppPageUrl;

  const saved = Option.flatMap(
    yield* fileSystem.readFileString(settingsPath).pipe(Effect.option),
    decodeSettings,
  );
  const owner = makeAvalonShellTransitions(
    Option.getOrNull(Option.map(saved, (settings) => settings.origin)),
  );
  let view: AvalonShellView = { view: "join", host: null, problem: null, canGoBack: false };
  /** What Try again opens: the host page that failed, else the last one the shell opened. */
  let lastTarget: string | null = null;
  let retried = false;
  let crashes: ReadonlyArray<number> = [];
  /** The last click or Enter in the window; only a person's action may open the browser. */
  let lastPersonAction = Number.NEGATIVE_INFINITY;

  const readableHost = (origin: string) => new URL(origin).host;
  const hostHome = avalonTeamHome;
  const locked = <A, E, R>(effect: Effect.Effect<A, E, R>) => transitionLock.withPermits(1)(effect);

  const persist = Effect.fn("AvalonShell.persist")(
    function* (origin: string | null) {
      if (origin === null) {
        yield* fileSystem.remove(settingsPath, { force: true });
        return;
      }
      const encoded = yield* encodeSettings({ mode: "join", origin });
      yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
      const temporary = `${settingsPath}.tmp`;
      yield* fileSystem.writeFileString(temporary, `${encoded}\n`);
      yield* fileSystem.rename(temporary, settingsPath);
    },
    Effect.catch((error) =>
      logWarning("could not save which Avalon this computer joined", { message: error.message }),
    ),
  );

  /** Removes what a team's host stored on this computer; false when that failed. */
  const clearOrigin = Effect.fn("AvalonShell.clearOrigin")(
    function* (origin: string) {
      yield* Effect.tryPromise({
        try: () => Electron.session.defaultSession.clearStorageData({ origin }),
        catch: (cause) => new AvalonShellClearStorageError({ cause }),
      });
      return true;
    },
    Effect.catch((error) =>
      logWarning("could not clear a team's storage", { message: error.message }).pipe(
        Effect.as(false),
      ),
    ),
  );

  const mainWindow = electronWindow.main.pipe(
    Effect.map(Option.filter((window) => !window.isDestroyed())),
  );

  /** Every main-process load goes through here, and is checked against the current team then. */
  const load = Effect.fn("AvalonShell.load")(function* (url: string) {
    const allowed =
      isAppPage(url) ||
      avalonShellNavigation({ url, hostOrigin: owner.hostOrigin(), isAppPage }) === "stay";
    if (!allowed) {
      yield* logWarning("refused to load a page off the team's host");
      return;
    }
    const window = yield* mainWindow;
    if (Option.isNone(window)) return;
    window.value.loadURL(url).catch(() => undefined);
  });

  const showPage = Effect.fn("AvalonShell.showPage")(function* (next: AvalonShellView) {
    view = next;
    yield* load(appUrl);
  });

  const showJoin = (problem: string | null) => {
    const team = owner.remembered();
    return showPage({
      view: "join",
      host: team === null ? null : readableHost(team),
      problem,
      canGoBack: team !== null,
    });
  };

  const showUnreachable = (origin: string) =>
    showPage({
      view: "unreachable",
      host: readableHost(origin),
      problem: retried ? AVALON_SHELL_COPY.stillUnreachable : null,
      canGoBack: false,
    });

  const goHost = Effect.fn("AvalonShell.goHost")(function* (url: string) {
    lastTarget = url;
    yield* load(url);
  });

  const notify = Effect.fn("AvalonShell.notify")(function* (message: string, detail: string) {
    const window = yield* mainWindow;
    yield* electronDialog
      .showMessageBox(
        { type: "info", message, detail, buttons: ["OK"] },
        Option.getOrUndefined(window),
      )
      .pipe(Effect.ignore);
  });

  const stampPersonAction = () =>
    void runPromise(
      Effect.map(Clock.currentTimeMillis, (now) => {
        lastPersonAction = now;
      }),
    );

  const ask = Effect.fn("AvalonShell.ask")(function* (question: {
    readonly message: string;
    readonly detail: string;
    readonly confirm: string;
    readonly defaultToCancel: boolean;
  }) {
    const window = yield* mainWindow;
    const result = yield* electronDialog
      .showMessageBox(
        {
          type: "question",
          message: question.message,
          detail: question.detail,
          buttons: [question.confirm, "Cancel"],
          defaultId: question.defaultToCancel ? 1 : 0,
          cancelId: 1,
        },
        Option.getOrUndefined(window),
      )
      .pipe(Effect.orElseSucceed(() => ({ response: 1, checkboxChecked: false })));
    return result.response === 0;
  });

  /** Whether the host still knows this computer; only its own direct answer counts. */
  const sessionState = Effect.fn("AvalonShell.sessionState")(function* (origin: string) {
    const response = yield* Effect.tryPromise({
      try: async () => {
        const answer = await Electron.session.defaultSession.fetch(
          new URL(SESSION_STATE_ROUTE, origin).toString(),
          {
            credentials: "include",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(SESSION_PROBE_TIMEOUT_MS),
          },
        );
        const body: unknown = await answer.json().catch(() => null);
        return { status: answer.status, url: answer.url, redirected: answer.redirected, body };
      },
      catch: (cause) => new AvalonShellSessionCheckError({ cause }),
    }).pipe(Effect.orElseSucceed(() => null));
    return avalonShellSessionProbe({ origin, response });
  });

  /** Ends this desktop session on the host before wiping local cookies; best-effort with a short timeout. */
  const endHostSession = Effect.fn("AvalonShell.endHostSession")(function* (origin: string) {
    yield* Effect.tryPromise({
      try: () =>
        Electron.session.defaultSession.fetch(new URL("/api/auth/sign-out", origin).toString(), {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(SESSION_PROBE_TIMEOUT_MS),
        }),
      catch: (cause) => new AvalonShellSessionCheckError({ cause }),
    }).pipe(Effect.orElseSucceed(() => null));
  });

  /** A link the host is redeeming didn't work: back to the team the window was on, if any. */
  const joinFailed = Effect.fn("AvalonShell.joinFailed")(function* (seen: number, problem: string) {
    const failed = owner.failed(seen);
    if (failed === null) return;
    yield* logWarning("the link didn't sign this computer in", {
      host: readableHost(failed.origin),
    });
    if (failed.previous === null) return yield* showJoin(problem);
    yield* goHost(hostHome(failed.previous));
    void runPromise(notify(problem, AVALON_SHELL_COPY.backOnTeam(failed.previous)));
  });

  const joinFinished = Effect.fn("AvalonShell.joinFinished")(function* (
    seen: number,
    status: number | null,
  ) {
    const result = avalonShellRedeemResult(status);
    if (result !== "joined") {
      // Recovery keeps a spent code's one-time credential in page state on /pair; leaving the
      // page on a transient error or mistyped pairing code would destroy it.
      const current = owner.attempt();
      if (current !== null && current.generation === seen && current.kind === "recovery") return;
      return yield* joinFailed(
        seen,
        result === "spent" ? AVALON_SHELL_COPY.spent : AVALON_SHELL_COPY.tryAgain,
      );
    }
    const joined = owner.joined(seen);
    if (joined === null) return;
    yield* persist(joined.origin);
    yield* logInfo("joined", { host: readableHost(joined.origin) });
    if (joined.clear === null) return;
    if (!(yield* clearOrigin(joined.clear))) {
      void runPromise(
        notify(
          AVALON_SHELL_COPY.clearFailed,
          AVALON_SHELL_COPY.clearFailedDetail(joined.origin, joined.clear),
        ),
      );
    }
  });

  /** A pasted link is the person's own action; a link from outside the app is only a proposal. */
  const joinWith = Effect.fn("AvalonShell.joinWith")(function* (
    text: string,
    fromOutside: boolean,
  ) {
    const link = fromOutside ? readAvalonOsLink(text) : readAvalonDesktopLink(text);
    if (link._tag !== "Link") {
      const problem =
        link._tag === "Insecure"
          ? m(avalonJoinReadProblem("Insecure"))
          : link._tag === "Ambiguous"
            ? AVALON_SHELL_COPY.ambiguous
            : AVALON_SHELL_COPY.notALink;
      return { problem, leaving: false };
    }
    const question = avalonShellJoinQuestion({
      origin: link.origin,
      current: owner.remembered(),
      fromOutside,
    });
    if (question !== null && !(yield* ask(question))) return { problem: null, leaving: false };
    const page = new URL(link.url).pathname;
    owner.startJoin(
      link.origin,
      page,
      page === PAIR_PAGE ? PAIR_SESSION_ROUTE : AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );
    retried = false;
    yield* logInfo("joining", { host: readableHost(link.origin) });
    yield* goHost(link.url);
    return { problem: null, leaving: true };
  });

  /**
   * A recovery code is typed on the host's own sign-in page, so this only opens it, as a pasted
   * device link would; signing in there remembers the team the same way.
   */
  const recoverAt = Effect.fn("AvalonShell.recoverAt")(function* (address: string) {
    const page = avalonRecoveryPairPage(address);
    if (page._tag !== "Page") {
      const problem =
        page._tag === "Insecure"
          ? AVALON_SHELL_COPY.recoverInsecure
          : AVALON_SHELL_COPY.notAnAddress;
      return { problem, leaving: false };
    }
    const question = avalonShellJoinQuestion({
      origin: page.origin,
      current: owner.remembered(),
      fromOutside: false,
    });
    if (question !== null && !(yield* ask(question))) return { problem: null, leaving: false };
    owner.startRecovery(page.origin, PAIR_PAGE, [
      PAIR_SESSION_ROUTE,
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    ]);
    retried = false;
    yield* logInfo("recovering", { host: readableHost(page.origin) });
    yield* goHost(page.url);
    return { problem: null, leaving: true };
  });

  const openStart = Effect.gen(function* () {
    const launch = yield* locked(
      Effect.gen(function* () {
        const seen = owner.begin();
        const origin = owner.remembered();
        if (origin !== null) return { seen, origin };
        yield* showJoin(null);
        return null;
      }),
    );
    if (launch === null) return;
    const { seen, origin } = launch;
    const probe = yield* sessionState(origin);
    yield* locked(
      Effect.gen(function* () {
        if (!owner.isCurrent(seen)) return yield* logInfo("dropped a launch check that came late");
        if (probe === "signed-out" && owner.signedOut(seen, origin)) {
          yield* persist(null);
          yield* clearOrigin(origin);
          return yield* showJoin(AVALON_SHELL_COPY.signedOut);
        }
        if (probe === "unreachable") {
          lastTarget = hostHome(origin);
          return yield* showUnreachable(origin);
        }
        yield* goHost(hostHome(origin));
      }),
    );
  }).pipe(Effect.withSpan("AvalonShell.openStart"));

  /** An address off the team's host; only a person's click or Enter opens the browser. */
  const openOutsideFromPage = Effect.fn("AvalonShell.openOutsideFromPage")(function* (
    url: string,
    cause: "navigate" | "new-window" | "redirect",
  ) {
    const now = yield* Clock.currentTimeMillis;
    const rule = avalonShellOutsideOpen({ cause, sincePersonAction: now - lastPersonAction });
    if (rule === "block") {
      return yield* logWarning("kept a page from opening the browser by itself", { cause });
    }
    lastPersonAction = Number.NEGATIVE_INFINITY;
    if (rule === "ask") {
      const open = yield* ask({
        message: "Open this address in your browser?",
        detail: `Your team's Avalon Flow sent this window to ${url}`,
        confirm: "Open",
        defaultToCancel: true,
      });
      if (!open) return;
    }
    yield* electronShell.openExternal(url).pipe(Effect.asVoid);
  });

  const installContextMenu = (window: Electron.BrowserWindow) => {
    window.webContents.on("context-menu", (_event, params) => {
      const template: Electron.MenuItemConstructorOptions[] = [];
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        template.push({
          label: suggestion,
          click: () => window.webContents.replaceMisspelling(suggestion),
        });
      }
      if (template.length > 0) template.push({ type: "separator" });
      if (
        avalonShellNavigation({ url: params.linkURL, hostOrigin: null, isAppPage }) === "outside"
      ) {
        template.push(
          {
            label: "Copy Link",
            click: () => void runPromise(electronShell.copyText(params.linkURL)),
          },
          { type: "separator" },
        );
      }
      template.push(
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { role: "selectAll", enabled: params.editFlags.canSelectAll },
      );
      void runPromise(
        electronMenu.popupTemplate({
          window,
          template,
          ...(params.frame ? { frame: params.frame } : {}),
          source: Option.some(params.menuSourceType),
        }),
      );
    });
  };

  const saveBounds = Effect.fn("AvalonShell.saveBounds")(function* (
    window: Electron.BrowserWindow,
  ) {
    if (window.isDestroyed() || window.isMinimized()) return;
    const bounds = DesktopAppSettings.normalizeMainWindowBounds(window.getNormalBounds());
    if (bounds === null) return;
    yield* desktopSettings.setMainWindowBounds(bounds, window.isMaximized()).pipe(Effect.ignore);
  });

  const createWindow = Effect.gen(function* () {
    yield* Deferred.await(rulesInstalled);
    if (yield* Ref.get(desktopState.quitting)) return Option.none<Electron.BrowserWindow>();
    const settings = yield* desktopSettings.get;
    const displays = yield* Effect.sync(() =>
      Electron.screen.getAllDisplays().map((display) => display.bounds),
    );
    const bounds = DesktopWindow.resolveInitialMainWindowBounds(
      settings.mainWindowBounds,
      displays,
    );
    const iconPaths = yield* assets.iconPaths;
    const icon =
      environment.platform === "darwin"
        ? Option.none<string>()
        : environment.platform === "win32"
          ? iconPaths.ico
          : iconPaths.png;
    const dark = yield* electronTheme.shouldUseDarkColors;
    const window = yield* electronWindow.create({
      ...bounds,
      minWidth: 420,
      minHeight: 520,
      show: false,
      title: environment.displayName,
      backgroundColor: dark ? "#0c1018" : "#ffffff",
      autoHideMenuBar: true,
      ...DesktopWindow.getWindowTitleBarOptions(dark, environment.platform),
      ...(Option.isSome(icon) ? { icon: icon.value } : {}),
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        spellcheck: true,
        devTools: environment.isDevelopment,
      },
    });
    const contents = window.webContents;

    contents.on("before-input-event", (_event, input) => {
      if (input.type === "keyDown" && (input.key === "Enter" || input.key === " ")) {
        stampPersonAction();
      }
    });
    contents.on("before-mouse-event", (_event, mouse) => {
      if (mouse.type === "mouseUp" && mouse.button !== "right") stampPersonAction();
    });
    // The main process decides when the window leaves a page; a page can't hold it there.
    contents.on("will-prevent-unload", (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      if (avalonShellNavigation({ url, hostOrigin: null, isAppPage }) === "outside") {
        void runPromise(openOutsideFromPage(url, "new-window"));
      }
      return { action: "deny" };
    });
    contents.on("will-navigate", (event) => {
      const decision = avalonShellNavigation({
        url: event.url,
        hostOrigin: owner.hostOrigin(),
        isAppPage,
      });
      if (decision === "stay") return;
      event.preventDefault();
      if (decision === "outside") void runPromise(openOutsideFromPage(event.url, "navigate"));
    });
    contents.on("will-redirect", (event) => {
      if (!event.isMainFrame) return;
      const host = owner.hostOrigin();
      const decision = avalonShellNavigation({ url: event.url, hostOrigin: host, isAppPage });
      if (decision === "stay") return;
      event.preventDefault();
      const attempt = owner.attempt();
      if (attempt !== null && !attempt.committed) {
        void runPromise(locked(joinFailed(attempt.generation, AVALON_SHELL_COPY.redirected)));
        return;
      }
      // A load the shell started, sent off the host before it showed anything.
      const shown = contents.getURL();
      if (host !== null && (!URL.canParse(shown) || new URL(shown).origin !== host)) {
        void runPromise(locked(showUnreachable(host)));
        return;
      }
      if (decision === "outside") void runPromise(openOutsideFromPage(event.url, "redirect"));
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        const host = owner.hostOrigin();
        if (!isMainFrame || errorCode === ERR_ABORTED || host === null) return;
        if (!URL.canParse(validatedURL) || new URL(validatedURL).origin !== host) return;
        lastTarget = validatedURL;
        void runPromise(
          logWarning("team's Avalon did not load", { errorCode, errorDescription }).pipe(
            Effect.andThen(locked(showUnreachable(host))),
          ),
        );
      },
    );
    contents.on("did-navigate", (_event, url, httpResponseCode) => {
      const host = owner.hostOrigin();
      const target = URL.parse(url);
      if (target === null || target.origin !== host) return;
      const attempt = owner.attempt();
      if (attempt !== null) owner.committed(attempt.generation, target);
      if (attempt !== null && target.pathname === attempt.page) {
        // The host has no such page, so nothing will redeem the link.
        if (httpResponseCode >= 400 && !HOST_DOWN_STATUSES.has(httpResponseCode)) {
          const problem =
            attempt.kind === "recovery" ? AVALON_SHELL_COPY.notAHost : AVALON_SHELL_COPY.notALink;
          void runPromise(locked(joinFailed(attempt.generation, problem)));
          return;
        }
      }
      if (!HOST_DOWN_STATUSES.has(httpResponseCode)) {
        retried = false;
        return;
      }
      lastTarget = url;
      void runPromise(locked(showUnreachable(host)));
    });
    contents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit" || window.isDestroyed()) return;
      void runPromise(
        Effect.gen(function* () {
          const next = avalonShellCrashReload(crashes, yield* Clock.currentTimeMillis);
          crashes = next.crashes;
          if (next.reload) return contents.reload();
          const host = owner.hostOrigin();
          const crashed = contents.getURL();
          if (host !== null && URL.canParse(crashed) && new URL(crashed).origin === host) {
            lastTarget = crashed;
          }
          yield* logWarning("team's Avalon kept stopping", { reason: details.reason });
          yield* locked(
            showPage({
              view: "stopped",
              host: host === null ? null : readableHost(host),
              problem: null,
              canGoBack: false,
            }),
          );
        }),
      );
    });
    const sendFullscreen = (fullscreen: boolean) =>
      contents.send(Channels.AVALON_SHELL_FULLSCREEN_CHANNEL, fullscreen);
    window.on("enter-full-screen", () => sendFullscreen(true));
    window.on("leave-full-screen", () => sendFullscreen(false));
    contents.on("dom-ready", () => sendFullscreen(window.isFullScreen()));
    installContextMenu(window);
    window.once("ready-to-show", () => void runPromise(electronWindow.reveal(window)));
    window.on("close", (event) => {
      void runPromise(saveBounds(window));
      if (environment.platform === "darwin" && !Ref.getUnsafe(desktopState.quitting)) {
        event.preventDefault();
        if (window.isFullScreen()) {
          window.once("leave-full-screen", () => window.hide());
          window.setFullScreen(false);
        } else {
          window.hide();
        }
      }
    });
    window.on("closed", () => void runPromise(electronWindow.clearMain(Option.some(window))));
    if (settings.mainWindowMaximized) window.maximize();

    yield* electronWindow.setMain(window);
    void runPromise(openStart);
    return Option.some(window);
  }).pipe(Effect.withSpan("AvalonShell.createWindow"));

  const ensureMain = Effect.gen(function* () {
    const existing = yield* mainWindow;
    if (Option.isSome(existing)) return existing;
    return yield* createWindow;
  }).pipe(mainWindowMutex.withPermits(1));

  const requireWindow = (window: Option.Option<Electron.BrowserWindow>) =>
    Option.match(window, { onNone: () => Effect.interrupt, onSome: Effect.succeed });

  const activate = Effect.gen(function* () {
    const window = yield* ensureMain;
    if (Option.isSome(window)) yield* electronWindow.reveal(window.value);
  }).pipe(Effect.withSpan("AvalonShell.activate"));

  /** The join page, with the way back to the team; nothing is signed out until a new link works. */
  const useDifferentLink = Effect.gen(function* () {
    yield* activate;
    yield* locked(
      Effect.gen(function* () {
        owner.begin();
        yield* showJoin(null);
      }),
    );
  }).pipe(
    Effect.catch((error) => logWarning("could not show the join page", { message: error.message })),
    Effect.withSpan("AvalonShell.useDifferentLink"),
  );

  const signOut = Effect.gen(function* () {
    const team = owner.remembered();
    if (team === null) return;
    yield* activate;
    const host = readableHost(team);
    const sure = yield* ask({
      message: AVALON_SHELL_COPY.signOutQuestion,
      detail: AVALON_SHELL_COPY.signOutDetail(host),
      confirm: AVALON_SHELL_COPY.signOutConfirm,
      defaultToCancel: true,
    });
    if (!sure) return;
    const cleared = yield* locked(
      Effect.gen(function* () {
        // The team may have changed while the question was up.
        if (owner.remembered() !== team) return true;
        owner.forget();
        // The join page first, so the team's page is gone before its storage is.
        yield* showJoin(null);
        yield* persist(null);
        yield* endHostSession(team);
        return yield* clearOrigin(team);
      }),
    );
    if (!cleared) yield* notify(AVALON_SHELL_COPY.signOutClearFailed(host), "");
  }).pipe(
    Effect.catch((error) => logWarning("could not sign out", { message: error.message })),
    Effect.withSpan("AvalonShell.signOut"),
  );

  const changeZoom = (direction: DesktopWindow.MainWindowZoomDirection) =>
    Effect.map(
      mainWindow,
      Option.map((window) => {
        const { webContents } = window;
        webContents.setZoomLevel(
          direction === "reset"
            ? 0
            : webContents.getZoomLevel() + (direction === "in" ? 0.5 : -0.5),
        );
        if (environment.platform === "darwin") DesktopWindow.syncMacosWindowButtons(window);
      }),
    );

  const runContentsCommand = (command: DesktopWindow.MainWindowContentsCommand) =>
    Effect.map(
      mainWindow,
      Option.map(({ webContents }) =>
        command === "reload"
          ? webContents.reload()
          : command === "forceReload"
            ? webContents.reloadIgnoringCache()
            : webContents.toggleDevTools(),
      ),
    );

  const windowService = DesktopWindow.DesktopWindow.of({
    createMain: createWindow.pipe(Effect.flatMap(requireWindow)),
    ensureMain: ensureMain.pipe(Effect.flatMap(requireWindow)),
    revealOrCreateMain: ensureMain.pipe(
      Effect.flatMap(requireWindow),
      Effect.tap((window) => electronWindow.reveal(window)),
    ),
    activate,
    createMainIfBackendReady: Effect.asVoid(ensureMain),
    showConnectingSplash: Effect.void,
    handleBackendReady: Effect.fn("AvalonShell.handleBackendReady")(function* () {}),
    handleBackendNotReady: Effect.void,
    flushMainWindowBounds: mainWindow.pipe(
      Effect.flatMap((window) => (Option.isSome(window) ? saveBounds(window.value) : Effect.void)),
    ),
    prepareCaptureReveal: Effect.void,
    // The team shell only opens outside links. Coding-thread windows belong to the full desktop.
    allowThreadPopout: Effect.fn("AvalonShell.allowThreadPopout")(function* () {}),
    revealThreadPopout: Effect.fn("AvalonShell.revealThreadPopout")(function* () {}),
    threadPopout: Effect.fn("AvalonShell.threadPopout")(() => Effect.succeedNone),
    dispatchMenuAction: Effect.fn("AvalonShell.dispatchMenuAction")(function* () {}),
    dispatchSnapShotEvent: Effect.fn("AvalonShell.dispatchSnapShotEvent")(function* () {}),
    zoomMain: Effect.fn("AvalonShell.zoomMain")(function* (direction) {
      yield* changeZoom(direction);
    }),
    runMainContentsCommand: Effect.fn("AvalonShell.runMainContentsCommand")(function* (command) {
      yield* runContentsCommand(command);
    }),
    syncAppearance: Effect.gen(function* () {
      const dark = yield* electronTheme.shouldUseDarkColors;
      yield* electronWindow.syncAllAppearance((window, { titleBarOverlay }) =>
        DesktopWindow.syncWindowAppearance(window, titleBarOverlay, dark, environment.platform),
      );
    }),
  });

  const servePage = (request: Request) => {
    const url = new URL(request.url);
    const headers = {
      "content-security-policy": AVALON_SHELL_PAGE_POLICY,
      "cache-control": "no-store",
    };
    if (url.host !== DESKTOP_HOST || request.method !== "GET") {
      return new Response(null, { status: 404 });
    }
    if (url.pathname === "/shell.js") {
      return new Response(AVALON_SHELL_PAGE_SCRIPT, {
        headers: { ...headers, "content-type": "text/javascript; charset=utf-8" },
      });
    }
    if (url.pathname === "/") {
      return new Response(AVALON_SHELL_PAGE_HTML, {
        headers: { ...headers, "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response(null, { status: 404 });
  };

  /** The host's own page redeems the link; this attempt's answer says whether the computer got in. */
  const redeemAnswer = (
    details: { readonly url: string; readonly method: string; readonly webContentsId?: number },
    status: number | null,
  ) => {
    if (details.method !== "POST" || !URL.canParse(details.url)) return;
    const attempt = owner.redeems(new URL(details.url));
    if (attempt === null) return;
    void runPromise(
      Effect.gen(function* () {
        const window = yield* mainWindow;
        if (Option.isNone(window) || window.value.webContents.id !== details.webContentsId) return;
        yield* locked(joinFinished(attempt.generation, status));
      }),
    );
  };

  const installSessionRules = Effect.sync(() => {
    const session = Electron.session.defaultSession;
    session.on("will-download", (event, item, source) => {
      const main = runSync(mainWindow);
      const name =
        Option.isSome(main) && source === main.value.webContents
          ? avalonShellDownloadName(owner.downloadOrigin(), source.mainFrame.origin, item)
          : null;
      if (name === null) {
        event.preventDefault();
        void runPromise(notify(m(msg("Download blocked. Try again from your team’s Files.")), ""));
        return;
      }
      // Electron otherwise uses the URL, which can carry an export token, as the dialog title.
      item.setSaveDialogOptions({ title: environment.displayName, defaultPath: name });
      item.once("done", (_event, state) => {
        if (state === "completed")
          void runPromise(electronShell.showItemInFolder(item.getSavePath()));
      });
    });
    session.setPermissionRequestHandler((_contents, permission, callback, details) =>
      callback(
        avalonShellAllowsPermission({
          permission,
          mediaTypes: "mediaTypes" in details ? details.mediaTypes : undefined,
          requestingUrl:
            ("securityOrigin" in details ? details.securityOrigin : undefined) ??
            details.requestingUrl,
          hostOrigin: owner.hostOrigin(),
        }),
      ),
    );
    session.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) =>
      avalonShellAllowsPermission({
        permission,
        mediaTypes: details.mediaType === undefined ? undefined : [details.mediaType],
        requestingUrl: requestingOrigin,
        hostOrigin: owner.hostOrigin(),
      }),
    );
    session.setDevicePermissionHandler(() => false);
    session.webRequest.onBeforeRequest({ urls: ["*://*/"] }, (details, callback) => {
      const home =
        details.resourceType === "mainFrame"
          ? avalonShellRootRedirect(details.url, owner.hostOrigin())
          : null;
      callback(home === null ? {} : { redirectURL: home });
    });
    const redeemRoutes = {
      urls: [`*://*${AVALON_INVITE_BROWSER_ACCEPT_ROUTE}`, `*://*${PAIR_SESSION_ROUTE}`],
    };
    session.webRequest.onCompleted(redeemRoutes, (details) =>
      redeemAnswer(details, details.statusCode),
    );
    session.webRequest.onErrorOccurred(redeemRoutes, (details) => redeemAnswer(details, null));
  });

  const start = Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => Electron.protocol.handle(appScheme, servePage)),
      () => Effect.sync(() => Electron.protocol.unhandle(appScheme)),
    );
    yield* installSessionRules;
    yield* Effect.sync(() => {
      for (const channel of Channels.CLERK_CHANNELS) Electron.ipcMain.removeHandler(channel);
      Electron.ipcMain.removeAllListeners(Channels.ELECTRON_STORE_CHANNEL);
    });
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_STATE_CHANNEL,
        payload: Schema.Void,
        result: Schema.Struct({
          view: Schema.Literals(["join", "unreachable", "stopped"]),
          host: Schema.NullOr(Schema.String),
          problem: Schema.NullOr(Schema.String),
          canGoBack: Schema.Boolean,
        }),
        handler: () => Effect.sync(() => view),
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_JOIN_CHANNEL,
        payload: Schema.String,
        result: Schema.Struct({ problem: Schema.NullOr(Schema.String), leaving: Schema.Boolean }),
        handler: (text) => locked(joinWith(text, false)),
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_RECOVER_CHANNEL,
        payload: Schema.String,
        result: Schema.Struct({ problem: Schema.NullOr(Schema.String), leaving: Schema.Boolean }),
        handler: (address) => locked(recoverAt(address)),
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_RETRY_CHANNEL,
        payload: Schema.Void,
        result: Schema.Void,
        handler: () =>
          locked(
            Effect.gen(function* () {
              const host = owner.hostOrigin();
              retried = true;
              crashes = [];
              yield* goHost(lastTarget ?? (host === null ? appUrl : hostHome(host)));
            }),
          ),
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_USE_DIFFERENT_LINK_CHANNEL,
        payload: Schema.Void,
        result: Schema.Void,
        handler: () => useDifferentLink,
      }),
    );
    yield* ipc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_BACK_CHANNEL,
        payload: Schema.Void,
        result: Schema.Void,
        handler: () =>
          locked(
            Effect.gen(function* () {
              owner.begin();
              const team = owner.remembered();
              if (team !== null) yield* goHost(hostHome(team));
            }),
          ),
      }),
    );
    const hostIpc = DesktopIpc.make(Electron.ipcMain, (event) =>
      Effect.map(mainWindow, (main) => {
        if (Option.isNone(main)) return false;
        const contents = main.value.webContents;
        const frame = contents.mainFrame;
        return (
          event.sender.id === contents.id &&
          event.senderFrame === frame &&
          avalonShellAllowsReveal({ frameOrigin: frame.origin, hostOrigin: owner.hostOrigin() })
        );
      }),
    );
    yield* hostIpc.handle(
      DesktopIpc.makeIpcMethod({
        channel: Channels.AVALON_SHELL_REVEAL_CHANNEL,
        payload: Schema.Void,
        result: Schema.Void,
        handler: () =>
          Effect.flatMap(mainWindow, (main) =>
            Option.isSome(main) ? electronWindow.reveal(main.value) : Effect.void,
          ),
      }),
    );
    yield* Deferred.succeed(rulesInstalled, undefined);
    yield* logInfo("avalon shell ready", { joined: owner.remembered() !== null });
    return false;
  }).pipe(Effect.withSpan("AvalonShell.start"));

  const shell = AvalonShell.of({
    start,
    receiveLink: Effect.fn("AvalonShell.receiveLink")(
      function* (url) {
        yield* Deferred.await(rulesInstalled);
        const window = yield* ensureMain;
        if (Option.isNone(window)) return;
        yield* electronWindow.reveal(window.value);
        const result = yield* locked(joinWith(url, true));
        if (result.problem !== null) yield* notify(result.problem, "");
      },
      Effect.catch((error) => logWarning("could not open a join link", { message: error.message })),
    ),
    useDifferentLink,
    signOut,
    openHostInBrowser: Effect.suspend(() => {
      const team = owner.remembered();
      return team === null
        ? Effect.void
        : electronShell.openExternal(hostHome(team)).pipe(Effect.asVoid);
    }),
  });

  return Context.make(DesktopWindow.DesktopWindow, windowService).pipe(
    Context.add(AvalonShell, shell),
  );
});

/** Avalon's window on the team's host, in place of the T3 Code window. */
export const layer = Layer.effectContext(make);

/** Join links the operating system hands over (`open-url`, a second launch) go to the shell. */
export const layerWebLinks = Layer.effect(
  DesktopWebLinks.DesktopWebLinks,
  Effect.gen(function* () {
    const shell = yield* AvalonShell;
    return DesktopWebLinks.DesktopWebLinks.of({
      receive: Effect.fn("AvalonShell.webLinks.receive")(function* (url) {
        yield* shell.receiveLink(url);
      }),
      setRendererReady: Effect.fn("AvalonShell.webLinks.setRendererReady")(function* () {}),
    });
  }),
);
