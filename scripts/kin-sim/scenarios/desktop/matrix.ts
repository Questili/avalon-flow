// @effect-diagnostics globalTimers:off -- the injected Electron code runs in the owned app process.
import {
  clickDesktopMenu,
  openDesktopMenu,
  dismissDesktopOverlay,
  rightClickDesktopLink,
  type DesktopSession,
} from "../../capture/desktop-runtime.ts";
import type { Host } from "../../capture/host.ts";
import type { Role, WebAnchor } from "../../types.ts";
import {
  disposableDevices,
  deliverDesktopLink,
  deviceLink,
  faultInvite,
  fixtureInviteReply,
  joinTeam,
  listener,
  paste,
  teamPage,
  waitForJoin,
} from "./fixtures.ts";

export interface DesktopPreparation {
  readonly remembered?: string;
  readonly fixtureOrigin?: string;
  readonly receipt?: () => ReadonlyArray<string>;
  readonly close?: () => Promise<void>;
}

export interface DesktopCase {
  readonly id: string;
  readonly title: string;
  readonly as: Role;
  readonly anchors: ReadonlyArray<WebAnchor>;
  readonly ink: string;
  readonly base?: "joined";
  readonly native?: "menu" | "dialog";
  readonly afterShot?: (session: DesktopSession) => Promise<void>;
  readonly prepare?: (host: Host) => Promise<DesktopPreparation>;
  readonly drive?: (
    session: DesktopSession,
    host: Host,
    prep: DesktopPreparation,
  ) => Promise<ReadonlyArray<string> | void>;
  readonly afterCapture?: (
    session: DesktopSession,
    prep: DesktopPreparation,
  ) => Promise<ReadonlyArray<string>>;
}

const teammate = (
  id: string,
  title: string,
  anchors: DesktopCase["anchors"],
  extra?: Partial<DesktopCase>,
): DesktopCase => ({
  id: `desktop.${id}`,
  title,
  as: "teammate",
  anchors,
  ink:
    (
      anchors.find(({ target, hidden }) => !hidden && target.startsWith("text:")) ??
      anchors.find(({ target, hidden }) => !hidden && target.startsWith("role:heading:"))
    )?.target
      .replace(/^(text:|role:heading:)/, "")
      .slice(0, 60)
      .trim() ?? "",
  ...extra,
});
const join = { target: "role:heading:Paste your join link" };
const tryAgain = { target: "role:button:Try again" };
const unreachable = { target: "role:heading:Can't reach your team's Avalon Flow." };
const noBack = { target: "css:#back-button", hidden: true };
const noRetryError = { target: "text:Still can't reach it.", hidden: true };
const menuJoin = "Use a Different Link…";

async function rememberUnreachable() {
  const { origin, close } = await listener((_req, res) => res.writeHead(503).end());
  return { remembered: origin, close };
}

const replyScenario = (id: string, title: string, copy: string, status: number) =>
  teammate(`kin-shell.join.${id}`, title, [join, { target: `text:${copy}` }, noBack], {
    prepare: async () => {
      const fixture = await fixtureInviteReply(status);
      return { fixtureOrigin: fixture.origin, close: fixture.close, receipt: fixture.receipt };
    },
    drive: (session, _host, prep) => faultInvite(session, prep.fixtureOrigin!),
    afterCapture: async (_session, prep) => prep.receipt!(),
  });

export const supplementalDesktopEntries = [
  {
    id: "desktop.chrome.titlebar",
    screen: "Window title bar",
    state: "normal",
    source: "apps/desktop/src/kin/KinShell.ts:456",
    cause: "Teammate window first shown",
  },
] as const;

export const desktopCases: ReadonlyArray<DesktopCase> = [
  teammate(
    "kin-shell.join",
    "Unlinked teammate desktop",
    [join, { target: "role:button:Join", disabled: true }, noBack],
    { base: "joined" },
  ),
  teammate(
    "kin-shell.owner-joined",
    "Seeded owner connects the desktop",
    [{ target: "text:Avalon Flow notices" }, { ...join, hidden: true }],
    {
      as: "owner",
      drive: (session, host) => joinTeam(session, host, "owner"),
    },
  ),
  teammate(
    "kin-shell.deep-link",
    "A device invite arrives through the desktop link handler",
    [join],
    {
      native: "dialog",
      ink: "A link from outside Avalon Flow",
      drive: async (session, host) => {
        await deliverDesktopLink(session, await deviceLink(host, "teammate"));
        return ["Delivered through Electron’s second-instance event for the owned window"];
      },
      afterShot: dismissDesktopOverlay,
    },
  ),
  teammate(
    "kin-shell.sign-in-again",
    "An outside link asks before signing in again",
    [{ target: "css:#root" }, { ...join, hidden: true }],
    {
      base: "joined",
      native: "dialog",
      ink: "already signed in there",
      prepare: disposableDevices,
      drive: async (session, host) => {
        const proof = await joinTeam(session, host);
        await deliverDesktopLink(session, await deviceLink(host, "teammate"));
        return proof;
      },
      afterShot: dismissDesktopOverlay,
    },
  ),
  teammate(
    "kin-shell.switch-team",
    "Pasting another team link asks before switching",
    [join, { target: "css:#back-button", disabled: false }],
    {
      native: "dialog",
      ink: "Join a different team's Avalon Flow",
      prepare: async (host) => {
        const devices = await disposableDevices(host);
        const fixture = await listener((_req, res) => res.writeHead(404).end());
        return {
          fixtureOrigin: fixture.origin,
          close: async () => {
            try {
              await fixture.close();
            } finally {
              await devices.close();
            }
          },
        };
      },
      drive: async (session, host, prep) => {
        const proof = await joinTeam(session, host);
        await clickDesktopMenu(session, menuJoin);
        await waitForJoin(session);
        await paste(session, `${prep.fixtureOrigin!}/kin/invite#invented-invite`);
        return proof;
      },
      afterShot: dismissDesktopOverlay,
    },
  ),
  teammate(
    "kin-shell.sign-out",
    "Native sign-out confirmation",
    [{ target: "css:#root" }, { ...join, hidden: true }],
    {
      base: "joined",
      native: "dialog",
      ink: "To come back, you'll need a new join link",
      prepare: disposableDevices,
      drive: async (session, host) => {
        const proof = await joinTeam(session, host);
        await clickDesktopMenu(session, "Sign Out…");
        return proof;
      },
      afterShot: dismissDesktopOverlay,
    },
  ),
  teammate("kin-shell.menu", "Avalon Flow native File menu", [join], {
    native: "menu",
    ink: "Use a Different Link",
    drive: async (session) => openDesktopMenu(session, "File"),
    afterShot: dismissDesktopOverlay,
  }),
  teammate("context-menu.edit", "Editable join link context menu", [join], {
    native: "menu",
    ink: "Select All",
    drive: rightClickDesktopLink,
    afterShot: dismissDesktopOverlay,
  }),
  teammate(
    "kin-shell.join.not-a-link",
    "Refuse pasted prose",
    [
      { target: "text:That isn't an Avalon Flow join link. Ask whoever sent it for a new one." },
      join,
      noBack,
    ],
    { drive: async (session) => paste(session, "not a join link") },
  ),
  teammate(
    "kin-shell.join.ambiguous",
    "Refuse two join links",
    [{ target: "text:That has more than one link in it. Paste just the join link." }, join, noBack],
    {
      drive: async (session, { sim }) =>
        paste(session, `${sim.web}/pair#token=fixture-a ${sim.web}/pair#token=fixture-b`),
    },
  ),
  replyScenario(
    "spent",
    "Refuse expired or used invite",
    "That link has already been used or has run out. Ask whoever sent it for a new one.",
    410,
  ),
  replyScenario(
    "limit",
    "Refuse a link when all device slots are taken",
    "You already have 10 devices signed in. Remove one you no longer use under Settings → Your devices, then make a new link.",
    409,
  ),
  replyScenario(
    "try-again",
    "Offer recovery after invite request failure",
    "Couldn't reach your team's Avalon Flow just now. Try again.",
    503,
  ),
  teammate(
    "kin-shell.join.redirected",
    "Refuse a cross-origin invite redirect",
    [
      join,
      {
        target:
          "text:That link sent Avalon Flow somewhere else, so it stopped. Ask whoever sent it for a new one.",
      },
      noBack,
    ],
    {
      prepare: async (host) => {
        const fixture = await listener((_req, res) =>
          res.writeHead(302, { Location: `${host.sim.web}/kin` }).end(),
        );
        return { fixtureOrigin: fixture.origin, close: fixture.close };
      },
      drive: (session, _host, prep) =>
        paste(session, `${prep.fixtureOrigin!}/kin/invite#redirect-test`),
    },
  ),
  teammate(
    "kin-shell.join.signed-out",
    "Remembered simulator no longer authorizes the device",
    [
      join,
      {
        target:
          "text:You've been signed out of your team's Avalon Flow. Paste a new join link to sign in again.",
      },
      noBack,
    ],
    { prepare: async (host) => ({ remembered: host.sim.web }) },
  ),
  teammate(
    "kin-shell.join.can-go-back",
    "Different link preserves the previous team",
    [join, { target: "css:#back-button", disabled: false }],
    {
      ink: "Back to",
      prepare: disposableDevices,
      drive: async (session, host) => {
        const proof = await joinTeam(session, host);
        await clickDesktopMenu(session, menuJoin);
        return proof;
      },
      afterCapture: async (session) => {
        const back = session.page.locator("#back-button");
        const prior = await back.innerText();
        await back.click();
        if (!prior.startsWith("Back to ")) throw new Error("Wrong return-to-team button");
        await teamPage(session, `http://${prior.slice("Back to ".length)}`);
        return ["Back button returned to the authenticated previous team"];
      },
    },
  ),
  teammate(
    "kin-shell.unreachable",
    "Remembered host fails its real startup probe",
    [unreachable, tryAgain, noRetryError],
    { prepare: rememberUnreachable },
  ),
  teammate(
    "kin-shell.unreachable.still",
    "The retry still cannot reach the host",
    [unreachable, tryAgain, { target: "text:Still can't reach it." }],
    {
      prepare: rememberUnreachable,
      drive: async ({ page }) => {
        await page.getByRole("heading", { name: "Can't reach your team's Avalon Flow." }).waitFor();
        await page.getByRole("button", { name: "Try again", exact: true }).click();
        return ["Retried a real navigation against the HTTP 503 fixture"];
      },
    },
  ),
  teammate(
    "kin-shell.stopped",
    "Renderer repeatedly crashed",
    [{ target: "role:heading:Your team's Avalon Flow stopped working." }, tryAgain],
    {
      prepare: disposableDevices,
      drive: async (session, host) => {
        await joinTeam(session, host);
        const window = await session.app.browserWindow(session.page);
        await window.evaluate(async (window) => {
          for (let attempt = 0; attempt < 4; attempt++) {
            await new Promise<void>((resolve, reject) => {
              const contents = window.webContents;
              let settled = false;
              const onTimeout = () => {
                if (settled) return;
                settled = true;
                contents.removeListener("did-finish-load", loaded);
                reject(new Error("The shell did not recover after the renderer crash"));
              };
              const loaded = () => {
                if (settled) return;
                settled = true;
                resolve();
              };
              AbortSignal.timeout(10_000).addEventListener("abort", onTimeout, { once: true });
              contents.once("did-finish-load", loaded);
              contents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
            });
          }
        });
        return [
          "Four simulated Electron renderer-crash events exercised the shell’s recovery and reload path",
        ];
      },
    },
  ),
];

export const desktopUnavailable: Readonly<Record<string, string>> = {
  "desktop.chrome.titlebar":
    "The chrome is visible in native window captures. No differential recipe for normal titlebar chrome against the same window at this pose.",
  "desktop.kin-shell.fullscreen":
    "Fullscreen requires a window manager and changes the fixed window bounds; the hidden Xvfb lane launches no window manager.",
  "desktop.kin-shell.fullscreen-exit":
    "Requires a real full-screen teammate window and observing its native exit and windowed chrome; an offscreen resize does not exercise that transition.",
  "desktop.kin-shell.start-maximized":
    "Requires a window manager to maximize the teammate window, save its bounds and verify the same disposable profile on a second launch.",
  "desktop.window.fullscreen-restored":
    "Requires the full local desktop shell and a native fullscreen recovery transition; the offscreen teammate window cannot exercise the full-shell path.",
  "desktop.window.start-maximized":
    "Requires the full local desktop shell to apply saved maximized settings at first reveal; a teammate renderer using a resized viewport cannot prove it.",
  "desktop.menu.app":
    "Full-shell app menu, not a separate screen of branded teammate desktop; offscreen capture does not render macOS menus.",
  "desktop.menu.file":
    "This ID describes the full coding shell. The branded teammate shell’s File menu is covered by desktop.kin-shell.menu.",
  "desktop.menu.edit":
    "Edit includes full coding shell actions (Paste as Text and Speech). The teammate menu has a different set of actions.",
  "desktop.menu.view":
    "View includes full coding shell actions (Developer Tools). The teammate menu has a different set of actions.",
  "desktop.menu.window":
    "The catalogue points to the full coding shell Window menu. The teammate menu has a different set of actions.",
  "desktop.menu.help":
    "The catalogue points to the full coding shell Help menu with Check for Updates. The teammate menu has a different set of actions.",
  "desktop.quit-hold":
    "The quit-shortcut overlay is wired by the full DesktopWindow, not by the branded KinShell. Do not use a stock T3 screenshot as branded proof.",
  "desktop.startup-recovery":
    "The branded KinShell does not start a local backend. Full-shell startup recovery and background retry need a distinct branded host build, not the teammate build.",
  "desktop.update.unavailable":
    "Branded KinShellMenu has no Check for Updates item; the stock native unavailable dialog is not a branded teammate screen.",

  "desktop.app.error-box":
    "Fatal error runs before a fixture window exists; no owned visible error window recipe.",
  "desktop.menu.file.close-devtools":
    "Detached DevTools would open a second desktop window; not captured in this single-window lane.",
  "desktop.kin-shell.open-external":
    "Opening a system browser is blocked to protect other running clients; the redirect-confirmation case needs an explicit outside-host gesture fixture.",
  "desktop.kin-shell.back-on-team":
    "Needs a second-origin join attempt to fail after confirmation, the original authenticated team to reappear, and the recovery notice to be witnessed.",
  "desktop.kin-shell.sign-out.clear-failed":
    "Needs a real storage-clear failure after accepting the native Sign Out dialog; not safely induced by the stock shell.",
  "desktop.kin-shell.switch.clear-failed":
    "Needs a second authorized origin, confirmed switch, and storage-clear rejection after the new team authenticates.",
  "desktop.backend.error-box":
    "Early backend error box has no renderer and is not the startup recovery window.",
  "desktop.preview.open-external":
    "No safe fixture to trigger an external protocol in the coding Preview without launching another application.",
  "desktop.preview.untrusted-cert":
    "No local Preview TLS fixture with the expected untrusted-certificate interaction.",
  "desktop.preview.passkey":
    "Requires a coding Preview WebAuthn ceremony and OS credential dialog; system credential access is out of scope.",
  "desktop.kin.desktop-notice":
    "The private X display has no notification daemon; the shell fences OS notification delivery.",
  "desktop.splash":
    "The full coding shell shows the WSL-only splash. The branded teammate shell starts no local backend.",
  "desktop.update.up-to-date":
    "Updater is gated to packaged production builds; a development shell cannot check a feed.",
  "desktop.update.available":
    "Updater is gated to packaged production builds; not tested through a supported signed feed.",
  "desktop.update.downloading":
    "Updater is gated to packaged production builds; no signed test release download.",
  "desktop.update.ready":
    "Updater is gated to packaged production builds; no signed test release or installer was run.",
  "desktop.update.failed":
    "Updater is gated to packaged production builds; a development check returns unavailable, not update failure.",
  "desktop.update.machine.disabled":
    "The full desktop native unavailable dialog is tracked separately; About/toast wiring is not yet witnessed.",
  "desktop.update.machine.checking":
    "Packaged production updater required; the development machine cannot enter checking.",
  "desktop.update.machine.downloaded":
    "Packaged production updater and signed fixture required; the development machine cannot enter downloaded.",
  "desktop.update.machine.error":
    "Packaged production updater required; a development check cannot enter the update error state.",
  "desktop.update.machine.available":
    "Packaged production updater and test feed required; the development machine cannot enter available.",
  "desktop.update.machine.up-to-date":
    "Packaged production updater and test feed required; the development machine cannot enter up-to-date.",
  "desktop.update.machine.downloading":
    "Packaged production updater and test feed required; the development machine cannot enter downloading.",
  "desktop.context-menu.text":
    "Needs a deterministic dictionary/misspelling in an enabled browser field, not the spellcheck-disabled join link field.",
  "desktop.context-menu.link":
    "Needs a visible app link and PID-owned native menu pixels; the Join shell alone has no such link.",
  "desktop.context-menu.image":
    "Needs an invented image displayed by the full desktop renderer and native menu pixels; the teammate mark is inline SVG.",
};
