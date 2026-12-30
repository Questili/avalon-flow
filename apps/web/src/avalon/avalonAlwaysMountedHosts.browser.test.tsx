import type { DesktopAppActivationRequest } from "@t3tools/contracts/desktopAppActivation";
import type { DesktopSnapShotEvent } from "@t3tools/contracts/ipc";
import { buildPairingAppLink } from "@t3tools/shared/remote";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// Opening a workspace is the activation's own business; here it is only what the request reaches.
const workspace = vi.hoisted(() => ({ opened: [] as Array<unknown> }));
vi.mock(import("../hooks/useOpenLocalWorkspace"), () => ({
  useOpenLocalWorkspace: () =>
    ({
      ready: true,
      open: async (request: unknown) => {
        workspace.opened.push(request);
        return { _tag: "opened" };
      },
    }) as never,
}));

vi.mock(import("../env"), () => ({ isElectron: true }));

import {
  getClientSettings,
  __setClientSettingsForTests,
  __resetClientSettingsPersistenceForTests,
} from "../hooks/useSettings";
import { useThemeEditorStore } from "../components/settings/themeEditorStore";
import { runningThreadKeepAliveAtom } from "../state/threads";
import { installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { act, render, stubGlobal } from "../../test/render";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { DesktopAppActivationCoordinator } from "../components/desktop/DesktopAppActivationCoordinator";
import { DesktopWebLinkCoordinator } from "../components/desktop/DesktopWebLinkCoordinator";
import { ToastProvider } from "../components/ui/toast";
import { requestConfirmDialog, resetConfirmDialogForTests } from "../confirmDialog";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";

const ON_AVALON = { router: "/avalon" } as const;

/** The desktop app's bridge, as much of it as these hosts reach, with its listeners kept. */
function desktopBridge() {
  const heard = {
    link: null as ((url: string) => void) | null,
    activation: null as ((request: DesktopAppActivationRequest) => void) | null,
    completed: [] as Array<unknown>,
  };
  const bridge = {
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    webLinks: {
      onOpen: (listener: (url: string) => void) => {
        heard.link = listener;
        return () => undefined;
      },
      setReady: async () => undefined,
    },
    appActivation: {
      onRequest: (listener: (request: DesktopAppActivationRequest) => void) => {
        heard.activation = listener;
        return () => undefined;
      },
      setReady: async () => undefined,
      complete: async (response: unknown) => {
        heard.completed.push(response);
      },
    },
  };
  return { bridge, heard };
}

describe("hosts every route keeps, on a company route", () => {
  it("a confirmation shows its dialog over Chats", async () => {
    resetConfirmDialogForTests();
    using _environment = installFakeEnvironment([]);
    await using _app = await openApp("/avalon");
    let answer: Promise<boolean> | undefined;
    await act(() => {
      answer = requestConfirmDialog("Invented: archive the studio thread?");
    });
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText("Invented: archive the studio thread?")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(answer).resolves.toBe(false);
  });

  it("a pairing link the desktop app hands over asks before adding the backend", async () => {
    resetConfirmDialogForTests();
    const { bridge, heard } = desktopBridge();
    using _desktop = stubGlobal("desktopBridge", bridge as never);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <ConfirmDialogHost />
          <DesktopWebLinkCoordinator />
        </ToastProvider>
      </AppAtomRegistryProvider>,
      ON_AVALON,
    );
    await expect.poll(() => heard.link).not.toBeNull();
    await act(() => heard.link!(buildPairingAppLink("https://invented.example.com/pair#token=X1")));
    await expect
      .element(page.getByText("Add the backend at https://invented.example.com?"))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("an activation request the desktop app sends reaches the workspace and is answered", async () => {
    const { bridge, heard } = desktopBridge();
    using _desktop = stubGlobal("desktopBridge", bridge as never);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <DesktopAppActivationCoordinator />
      </AppAtomRegistryProvider>,
      ON_AVALON,
    );
    await expect.poll(() => heard.activation).not.toBeNull();
    const request = { kind: "open", path: "/invented/studio" } as never;
    await act(() => heard.activation!(request));
    await expect.poll(() => heard.completed.length).toBe(1);
    expect(workspace.opened).toEqual([request]);
  });

  it("keeps running threads, desktop capture and the theme editor available before a coding screen opens", async () => {
    using _environment = installFakeEnvironment([]);
    using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
    let receive: ((event: DesktopSnapShotEvent) => void) | undefined;
    using _desktop = stubGlobal("desktopBridge", {
      ...desktopBridge().bridge,
      onQuitShortcut: () => () => undefined,
      onMenuAction: () => () => undefined,
      onTrackpadScrollBegin: () => () => undefined,
      onTrackpadScrollEnd: () => () => undefined,
      onSnapShotEvent: (listener: (event: DesktopSnapShotEvent) => void) => {
        receive = listener;
        return () => {
          receive = undefined;
        };
      },
      listPendingSnapShots: async () => [],
      getSnapShotState: async () => ({ message: "Capture unavailable in this window" }),
    });
    await using app = await openApp("/avalon", () => {
      __setClientSettingsForTests({
        ...getClientSettings(),
        snapShotEnabled: true,
      });
    });
    await expect.poll(() => receive).toBeDefined();
    expect(app.router.state.location.pathname).toBe("/avalon");
    expect(appAtomRegistry.getNodes().has(runningThreadKeepAliveAtom)).toBe(true);
    await act(() => receive!({ type: "failed" }));
    await expect.element(page.getByText("Capture unavailable in this window")).toBeVisible();
    await act(() =>
      useThemeEditorStore.getState().openThemeEditor({
        editingThemeId: null,
        seedThemeId: null,
        seedName: "Studio palette",
        initialAppearance: "dark",
      }),
    );
    await expect
      .element(page.getByRole("textbox", { name: "Theme name" }))
      .toHaveValue("Studio palette");
    await page.getByRole("button", { name: "Close the theme editor" }).click();
    await expect.element(page.getByRole("textbox", { name: "Theme name" })).not.toBeInTheDocument();
  });
});
