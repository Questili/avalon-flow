// @effect-diagnostics nodeBuiltinImport:off -- exercises the generated bootstrap without starting Electron.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import type { ElectronApplication } from "playwright-core";
import { describe, expect, it, vi } from "vite-plus/test";
import { brandedDesktop, desktopBootstrap, usingDesktop } from "./desktop-runtime.ts";

describe("desktop capture runtime", () => {
  it("forces offscreen creation and fences activation before loading the real entry", async () => {
    const attemptedActivation = vi.fn();
    const policy = vi.fn();
    const children: Window[] = [];
    class Window {
      readonly options: unknown;
      constructor(options: unknown) {
        this.options = options;
        children.push(this);
      }
      static getAllWindows() {
        return children;
      }
      show() {
        attemptedActivation();
      }
      focus() {
        attemptedActivation();
      }
    }
    const Notification = { prototype: { show: attemptedActivation } };
    const Menu = { prototype: { popup: attemptedActivation } };
    const dialog = {};
    const app = {
      isReady: () => false,
      focus: attemptedActivation,
      setActivationPolicy: policy,
      dock: { hide: vi.fn(), show: attemptedActivation },
      setPath: vi.fn(),
      setAppPath: vi.fn(),
      on: vi.fn(),
      setAsDefaultProtocolClient: attemptedActivation,
    };
    const electron = {
      app,
      BrowserWindow: Window,
      nativeTheme: {},
      shell: {},
      dialog,
      Notification,
      Menu,
    };
    const moduleStub = {
      prototype: { require: (id: string) => (id === "electron" ? electron : null) },
    };
    const boot = desktopBootstrap(
      "/source/boot.cjs",
      "/source",
      "/sandbox/home",
      "/sandbox/home/chromium",
      "dark",
    );
    NodeVM.runInNewContext(boot, {
      process: { platform: "darwin" },
      require(id: string) {
        switch (id) {
          case "electron":
            return electron;
          case "node:path":
            return NodePath;
          case "node:module":
            return moduleStub;
          case "node:fs":
            return { mkdirSync: vi.fn() };
          case "/source/boot.cjs": {
            expect(policy).toHaveBeenCalledWith("accessory");
            expect(app.dock.hide).toHaveBeenCalledOnce();
            const guarded = moduleStub.prototype.require("electron")!;
            expect(guarded.BrowserWindow).not.toBe(Window);
            const window = new guarded.BrowserWindow({
              show: true,
              fullscreen: true,
              focusable: true,
              webPreferences: { offscreen: false, preload: "/source/preload.cjs" },
            });
            expect(window.options).toEqual({
              show: false,
              fullscreen: false,
              focusable: false,
              webPreferences: {
                offscreen: true,
                preload: "/source/preload.cjs",
                backgroundThrottling: false,
              },
            });
            window.show();
            window.focus();
            guarded.app.focus();
            guarded.app.setAsDefaultProtocolClient();
            expect(() => guarded.app.setActivationPolicy("regular")).toThrow("No OS activation");
            expect(() => guarded.app.setPath("userData", "/sandbox/home-other")).toThrow("outside");
            expect(() => new guarded.BrowserWindow({})).toThrow("Only one fixture window");
            return electron;
          }
          default:
            throw new Error(`Unexpected require: ${id}`);
        }
      },
    });
    expect(attemptedActivation).not.toHaveBeenCalled();
    expect(electron.nativeTheme).toEqual({ themeSource: "dark" });
  });

  it("launches only a branded build through the stub and tears down on witness failure", async () => {
    const scratch = await NodeFSP.realpath(
      await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "test-desktop-")),
    );
    const brandCopy = NodePath.join(scratch, "branded");
    const root = NodePath.join(brandCopy, "apps/desktop");
    try {
      await NodeFSP.mkdir(NodePath.join(root, "src/kin"), { recursive: true });
      await NodeFSP.mkdir(NodePath.join(root, "dist-electron"));
      await NodeFSP.writeFile(
        NodePath.join(root, "dist-electron/boot.cjs"),
        "throw new Error('not to be executed');",
      );
      await NodeFSP.writeFile(
        NodePath.join(root, "package.json"),
        '{"productName":"T3 Code (Beta)"}',
      );
      await NodeFSP.writeFile(
        NodePath.join(root, "src/kin/KinDesktopOnly.ts"),
        'const flag = "kin-desktop:off";',
      );
      await expect(brandedDesktop(brandCopy, scratch)).rejects.toThrow("only a built Avalon Flow");
      await NodeFSP.writeFile(NodePath.join(root, "package.json"), '{"productName":"Avalon Flow"}');
      await NodeFSP.writeFile(
        NodePath.join(root, "src/kin/KinDesktopOnly.ts"),
        'const flag = "kin-desktop:on";',
      );
      const close = vi.fn(async () => {});
      const run = vi.fn(async () => {
        throw new Error("Wrong state");
      });
      const launch = vi.fn<NonNullable<Parameters<typeof usingDesktop>[2]>>(async (options) => {
        const home = options?.env?.HOME;
        expect(home).toBeDefined();
        expect(home!.startsWith(scratch)).toBe(true);
        expect(options?.env?.KIN_HOME).toBe(NodePath.join(home!, "sandbox"));
        expect(options?.env?.NODE_OPTIONS).toBeUndefined();
        const boot = options?.args?.[0];
        expect(await NodeFSP.readFile(boot!, "utf8")).toContain("const native = false");
        return {
          process: () => ({ pid: 123, exitCode: null, signalCode: null }),
          firstWindow: async () => ({ setDefaultTimeout: vi.fn() }),
          evaluate: async () => ({
            name: "Avalon Flow (Dev)",
            scheme: true,
            home,
            sessionData: NodePath.join(home!, "chromium"),
            userData: NodePath.join(home!, "Library", "Application Support", "kin-dev"),
            windows: [{ visible: false, focused: false, offscreen: true }],
          }),
          close,
        } as unknown as ElectronApplication;
      });
      await expect(
        usingDesktop(
          {
            scratch,
            brandCopy,
            origin: "http://localhost:6349",
            theme: "light",
            width: 640,
            height: 660,
          },
          run,
          launch,
        ),
      ).rejects.toThrow("Wrong state");
      expect(launch).toHaveBeenCalledOnce();
      expect(run).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      expect(await NodeFSP.readdir(scratch)).toEqual(["branded"]);
    } finally {
      await NodeFSP.rm(scratch, { recursive: true, force: true });
    }
  });
});
