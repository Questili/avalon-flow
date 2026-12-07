// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalConsole:off -- owns only the isolated development Electron child.
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { _electron, type ElectronApplication, type Page } from "playwright-core";
import { isInside, LIVE_T3, ROOT } from "../../kin-verify/instance.ts";
import { afterBounded } from "../core/delay.ts";
import { desktopInput, type DesktopDisplay } from "./desktop-display.ts";
import type { Theme } from "../types.ts";
import { ensureOutsideProtected } from "./manifest.ts";

export const desktopBrand = {
  name: "Avalon Flow",
  build: "desktop-teammate",
  flag: "kin-desktop:on",
  windowMode: "private-x11",
} as const;

export function loopbackOrigin(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    !url.port ||
    url.href !== url.origin + "/"
  ) {
    throw new Error("Desktop capture needs an explicit loopback HTTP origin");
  }
  return url.origin;
}

export async function desktopScratch(scratch: string) {
  const root = await NodeFSP.realpath(await ensureOutsideProtected(scratch));
  const home = await NodeFSP.realpath(NodeOS.homedir());
  if (
    root === NodePath.parse(root).root ||
    isInside(home, root) ||
    isInside(root, LIVE_T3) ||
    [".kin", "Library", ".config", ".local"].some((path) =>
      isInside(root, NodePath.join(home, path)),
    )
  )
    throw new Error("Desktop capture scratch must be a dedicated disposable directory");
  return root;
}

const entryPoint = NodePath.join("dist-electron", "boot.cjs");
const checkoutDesktop = NodePath.join(ROOT, "apps", "desktop");

export async function brandedDesktop(brandCopy: string, scratch: string) {
  const root = await NodeFSP.realpath(brandCopy);
  if (!isInside(root, scratch) || root === scratch)
    throw new Error("Branded development copy must be under the capture scratch directory");
  const appPath = await NodeFSP.realpath(NodePath.join(root, "apps", "desktop"));
  if (!isInside(appPath, root)) throw new Error("Branded desktop source resolves outside the copy");
  const [source, rawPackage, entry] = await Promise.all([
    NodeFSP.readFile(NodePath.join(appPath, "src/kin/KinDesktopOnly.ts"), "utf8"),
    NodeFSP.readFile(NodePath.join(appPath, "package.json"), "utf8"),
    NodeFSP.realpath(NodePath.join(appPath, entryPoint)),
  ]);
  if (
    !source.includes(`= "${desktopBrand.flag}";`) ||
    (JSON.parse(rawPackage) as { readonly productName?: string }).productName !==
      desktopBrand.name ||
    !isInside(entry, appPath)
  )
    throw new Error("Desktop capture accepts only a built Avalon Flow teammate copy");
  return appPath;
}

// Runs before loading a single module of the product bundle. These are windowing and OS side
// effect fences, not shims for the renderer, IPC handlers, or server.
export function desktopBootstrap(
  entry: string,
  appPath: string,
  home: string,
  profile: string,
  theme: Theme,
  native = false,
) {
  return `
const electron = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const Module = require("node:module");
const { app, nativeTheme, shell, dialog, BrowserWindow } = electron;
const home = ${JSON.stringify(home)};
const inside = (p) => {
  const relative = path.relative(home, p);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
};
const native = ${native};
if (app.isReady()) throw new Error("Desktop capture must install fixture fences before ready");
if (native) app.disableHardwareAcceleration();
if (process.platform === "darwin") {
  app.setActivationPolicy("accessory");
  app.setActivationPolicy = (policy) => {
    if (policy !== "accessory") throw new Error("No OS activation during desktop capture");
  };
  app.dock.hide();
  app.dock.show = async () => {};
}
if (!native) {
  app.focus = () => {};
  for (const method of ["show", "showInactive", "focus", "moveTop", "restore", "maximize"]) {
    BrowserWindow.prototype[method] = () => {};
  }
}
const guardedWindow = new Proxy(BrowserWindow, {
  construct(target, [options = {}]) {
    if (target.getAllWindows().length) throw new Error("Only one fixture window may exist");
    return Reflect.construct(target, [{
      ...options,
      show: false,
      ...(!native ? { focusable: false, fullscreen: false } : {}),
      webPreferences: {
        ...options.webPreferences,
        offscreen: !native,
        backgroundThrottling: false,
      },
    }]);
  },
});
const guarded = new Proxy(electron, {
  get(target, name, receiver) {
    return name === "BrowserWindow" ? guardedWindow : Reflect.get(target, name, receiver);
  },
});
const requireModule = Module.prototype.require;
Module.prototype.require = function (id) {
  return ["electron", "electron/main"].includes(id) ? guarded : requireModule.apply(this, arguments);
};

const setPath = app.setPath.bind(app);
app.setPath = (key, value) => {
  if (!inside(value)) throw new Error("Refused to set an Electron path outside the fixture home");
  return setPath(key, value);
};
for (const [key, value] of Object.entries({
  home,
  appData: path.join(home, "Library", "Application Support"),
  userData: ${JSON.stringify(profile)},
  sessionData: ${JSON.stringify(profile)},
  logs: path.join(home, "logs")
})) {
  fs.mkdirSync(value, { recursive: true, mode: 0o700 });
  app.setPath(key, value);
}
app.setAppPath(${JSON.stringify(appPath)});
app.on("web-contents-created", (_event, contents) => { contents.openDevTools = () => {}; });
app.setAsDefaultProtocolClient = () => false;
app.removeAsDefaultProtocolClient = () => false;
shell.openExternal = async () => {};
shell.openPath = async () => "Disabled for simulator capture";
electron.Notification.prototype.show = () => {};
if (!native) {
  electron.Menu.prototype.popup = () => {};
  dialog.showMessageBox = async (...args) => {
    const options = args.at(-1);
    const { buttons = [], cancelId } = options;
    return { response: cancelId ?? Math.max(0, buttons.length - 1), checkboxChecked: false };
  };
}
for (const key of ["showMessageBoxSync", "showOpenDialogSync", "showSaveDialogSync", "showOpenDialog", "showSaveDialog"]) {
  dialog[key] = () => { throw new Error("No OS dialogs during desktop capture"); };
}
dialog.showErrorBox = () => {};
nativeTheme.themeSource = ${JSON.stringify(theme)};
require(${JSON.stringify(entry)});
`;
}

export interface DesktopSession {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly pid: number;
  readonly display?: DesktopDisplay;
}

type Launch = typeof _electron.launch;
const launchCheckoutElectron: Launch = async (options) => {
  const require = NodeModule.createRequire(NodePath.join(checkoutDesktop, "package.json"));
  const executablePath = await NodeFSP.realpath(require("electron") as string);
  if (!isInside(executablePath, NodePath.join(ROOT, "node_modules")))
    throw new Error("Refused to launch an Electron executable outside the checkout's dependencies");
  return _electron.launch({ ...options, executablePath });
};

async function stopDesktop(app: ElectronApplication) {
  const child = app.process();
  if (child.exitCode !== null || child.signalCode !== null) return;
  let cancelTimer: (() => void) | undefined;
  try {
    await Promise.race([
      app.close(),
      new Promise<never>((_resolve, reject) => {
        cancelTimer = afterBounded(5_000, () => reject(new Error("Electron shutdown timed out")));
      }),
    ]);
  } catch {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGKILL");
      await exited;
    }
  } finally {
    cancelTimer?.();
  }
}

export async function usingDesktop<A>(
  input: {
    readonly scratch: string;
    readonly brandCopy: string;
    readonly origin: string;
    readonly theme: Theme;
    readonly width: number;
    readonly height: number;
    readonly remembered?: string;
    readonly display?: DesktopDisplay;
  },
  run: (session: DesktopSession) => Promise<A>,
  launch: Launch = launchCheckoutElectron,
): Promise<A> {
  const origin = loopbackOrigin(input.origin);
  const scratch = await desktopScratch(input.scratch);
  const appPath = await brandedDesktop(input.brandCopy, scratch);
  const root = await NodeFSP.mkdtemp(NodePath.join(scratch, "electron-"));
  const home = NodePath.join(root, "home");
  const baseDir = NodePath.join(home, "sandbox");
  const state = NodePath.join(baseDir, "userdata");
  const profile = NodePath.join(home, "chromium");
  const boot = NodePath.join(root, "boot.cjs");
  let app: ElectronApplication | undefined;
  let pid: number | undefined;
  try {
    await NodeFSP.mkdir(state, { recursive: true, mode: 0o700 });
    await NodeFSP.writeFile(
      NodePath.join(state, "desktop-settings.json"),
      JSON.stringify({
        mainWindowBounds: { x: 24, y: 24, width: input.width, height: input.height },
      }),
    );
    if (input.remembered !== undefined)
      await NodeFSP.writeFile(
        NodePath.join(state, "kin-desktop.json"),
        JSON.stringify({ mode: "join", origin: loopbackOrigin(input.remembered) }),
      );
    await NodeFSP.writeFile(
      boot,
      desktopBootstrap(
        NodePath.join(appPath, entryPoint),
        appPath,
        home,
        profile,
        input.theme,
        input.display !== undefined,
      ),
      { mode: 0o600 },
    );
    app = await launch({
      args: [
        boot,
        `--user-data-dir=${profile}`,
        "--use-mock-keychain",
        "--disable-backgrounding-occluded-windows",
        ...(input.display
          ? ["--ozone-platform=x11", "--disable-gpu", "--disable-dev-shm-usage"]
          : []),
      ],
      cwd: ROOT,
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
        TMPDIR: scratch,
        HOME: home,
        CFFIXED_USER_HOME: home,
        XDG_CONFIG_HOME: NodePath.join(home, ".config"),
        XDG_DATA_HOME: NodePath.join(home, ".local/share"),
        XDG_CACHE_HOME: NodePath.join(home, ".cache"),
        APPDATA: NodePath.join(home, "AppData"),
        SHELL: "/bin/false",
        LANG: "en_US.UTF-8",
        ...(input.display
          ? {
              ...input.display.env,
              LIBGL_ALWAYS_SOFTWARE: "1",
              DBUS_SESSION_BUS_ADDRESS: `unix:path=${root}/no-session-bus`,
              GTK_USE_PORTAL: "0",
              ...(input.theme === "dark" ? { GTK_THEME: "Adwaita:dark" } : {}),
            }
          : {}),
        VITE_DEV_SERVER_URL: origin,
        KIN_HOME: baseDir,
        T3CODE_HOME: baseDir,
        T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
        T3CODE_ENVIRONMENT_LABEL: "Ambermill Studio test host",
        T3CODE_TELEMETRY_ENABLED: "false",
      },
      timeout: 40_000,
    });
    pid = app.process().pid;
    if (pid === undefined) throw new Error("No owned Electron PID");
    const page = await app.firstWindow({ timeout: 25_000 });
    const observed = await app.evaluate(async ({ app, BrowserWindow, protocol }) => ({
      name: app.getName(),
      scheme: await protocol.isProtocolHandled("kin-dev"),
      windows: BrowserWindow.getAllWindows().map((window) => ({
        visible: window.isVisible(),
        focused: window.isFocused(),
        offscreen: window.webContents.isOffscreen(),
      })),
      userData: app.getPath("userData"),
      sessionData: app.getPath("sessionData"),
      home: app.getPath("home"),
    }));
    const [window] = observed.windows;
    if (
      !observed.name.startsWith(desktopBrand.name) ||
      !observed.scheme ||
      observed.windows.length !== 1 ||
      !window ||
      (input.display ? window.offscreen : !window.offscreen || window.visible || window.focused) ||
      observed.home !== home ||
      !isInside(observed.userData, home) ||
      observed.sessionData !== profile
    )
      throw new Error("Electron did not prove the branded, isolated runtime");
    page.setDefaultTimeout(8_000);
    if (input.display) await page.emulateMedia({ colorScheme: input.theme });
    if (input.display)
      console.log(`Electron PID ${pid} on private display ${input.display.env.DISPLAY}`);
    return await run({ app, page, pid, ...(input.display ? { display: input.display } : {}) });
  } finally {
    try {
      if (app) {
        await stopDesktop(app);
        if (input.display) console.log(`Electron PID ${pid} exited`);
      }
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  }
}

export function clickDesktopMenu(session: DesktopSession, title: string) {
  return session.app.evaluate(({ BrowserWindow, Menu }, label) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap(({ submenu }) => submenu?.items ?? [])
      .find((item) => item.label === label);
    if (!item?.enabled || !item.visible)
      throw new Error("Expected branded desktop menu item is not usable");
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) throw new Error("Fixture has no window");
    item.click(item, window, {} as Electron.KeyboardEvent);
  }, title);
}

export async function desktopWindowState(session: DesktopSession) {
  const window = await session.app.browserWindow(session.page);
  try {
    return await window.evaluate((current) => ({
      bounds: current.getBounds(),
      minimum: current.getMinimumSize(),
      title: current.getTitle(),
      visible: current.isVisible(),
      minimized: current.isMinimized(),
    }));
  } finally {
    await window.dispose();
  }
}

export function openDesktopMenu(session: DesktopSession, label: string) {
  return session.app.evaluate(({ BrowserWindow, Menu }, title) => {
    const window = BrowserWindow.getAllWindows()[0];
    const submenu = Menu.getApplicationMenu()?.items.find((item) => item.label === title)?.submenu;
    if (!window || !submenu) throw new Error("Branded native menu is unavailable");
    submenu.popup({ window, x: 8, y: 36 });
  }, label);
}

export async function dismissDesktopOverlay(session: DesktopSession) {
  if (!session.display) throw new Error("Native input requires the owned X display");
  await desktopInput(session.display, "escape");
}

export async function rightClickDesktopLink(session: DesktopSession) {
  if (!session.display) throw new Error("Native input requires the owned X display");
  const field = session.page.getByLabel("Join link", { exact: true });
  await field.fill("an invented link");
  const rect = await field.boundingBox();
  if (!rect) throw new Error("Join link field is not visible");
  const { bounds } = await desktopWindowState(session);
  await desktopInput(session.display, {
    x: Math.round(bounds.x + rect.x + rect.width / 2),
    y: Math.round(bounds.y + rect.y + rect.height / 2),
  });
}
