// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- drives a headless Chrome for a dev CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { chromium, type CDPSession, type Locator, type Page } from "playwright-core";

import {
  type Instance,
  type InstanceState,
  isAlive,
  isInside,
  LIVE_T3,
  ORG,
  playwrightArtifactsDir,
  readJson,
  readSeed,
  readState,
  sleep,
  stopTree,
  writeState,
} from "./instance.ts";
import { attachedMarker, evidenceDir } from "./evidence.ts";
import { VerifyError } from "./rpc.ts";

/** Newest-first paths `<dir>/<child>/<grandchild>/<binary>`: Chrome caches nest by version, then platform. */
const binariesUnder = (dir: string, binary: string): Array<string> => {
  const list = (path: string) => {
    try {
      return NodeFS.readdirSync(path).sort().reverse();
    } catch {
      return [];
    }
  };
  return list(dir).flatMap((child) =>
    list(NodePath.join(dir, child)).map((grandchild) =>
      NodePath.join(dir, child, grandchild, binary),
    ),
  );
};

/** A Chrome already on this machine: one we were pointed at, Playwright's, or T3's preview one. */
export function chromePath(): string {
  const override = process.env.AVALON_VERIFY_CHROME;
  if (override !== undefined && NodeFS.existsSync(override)) return override;
  const dirs: Array<string> = [];
  const platform = HostProcess.Platform.defaultValue();
  if (platform === "linux") dirs.push(NodePath.join(NodeOS.homedir(), ".cache", "ms-playwright"));
  if (platform === "darwin")
    dirs.push(NodePath.join(NodeOS.homedir(), "Library", "Caches", "ms-playwright"));
  dirs.push(NodePath.join(LIVE_T3, "tools", "chrome-headless-shell"));
  for (const dir of dirs) {
    const found = binariesUnder(dir, "chrome-headless-shell").find((path) =>
      NodeFS.existsSync(path),
    );
    if (found !== undefined) return found;
  }
  throw new VerifyError(
    "no headless Chrome found. Set AVALON_VERIFY_CHROME to a Chrome binary, or open T3's browser preview once so it downloads chrome-headless-shell",
  );
}

export const profileOf = (instance: Instance, person: string) =>
  NodePath.join(instance.meta, "chrome", person);

const viewFileOf = (instance: Instance, person: string) =>
  NodePath.join(profileOf(instance, person), "avalon-verify-view.json");

/**
 * A phone's screen: a coarse pointer with no hover, and taps that arrive as touches. Chrome keeps
 * launch flags for its whole life, where a CDP override ends with the command that set it.
 */
const TOUCH_FLAGS = [
  "--touch-events=enabled",
  "--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1",
];

/** The person's own Chrome: started once, left running between commands, stopped by `down`. */
async function chromeFor(
  instance: Instance,
  person: string,
): Promise<{ port: number; fresh: boolean }> {
  const profile = profileOf(instance, person);
  const portFile = NodePath.join(profile, "DevToolsActivePort");
  const state = readState(instance)!;
  const pid = state.chrome?.[person];
  if (isAlive(pid) && NodeFS.existsSync(portFile))
    return { port: Number(NodeFS.readFileSync(portFile, "utf8").split("\n")[0]), fresh: false };
  NodeFS.mkdirSync(profile, { recursive: true });
  NodeFS.rmSync(portFile, { force: true });
  const view = storedView(viewFileOf(instance, person));
  const log = NodeFS.openSync(NodePath.join(instance.meta, "chrome", `${person}.log`), "a");
  const child = NodeChildProcess.spawn(
    chromePath(),
    [
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      // Chrome refuses to start as root with its sandbox on (a container or WSL runner).
      ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      // Headless unless asked: these machines are shared, and a window steals someone's screen.
      ...(process.env.AVALON_VERIFY_HEADLESS === "0" ? [] : ["--headless=new"]),
      "--no-first-run",
      "--no-default-browser-check",
      `--window-size=${view.width},${view.height}`,
      ...(view.touch === true ? TOUCH_FLAGS : []),
      "about:blank",
    ],
    { detached: true, stdio: ["ignore", log, log] },
  );
  child.unref();
  const next: InstanceState = { ...state, chrome: { ...state.chrome, [person]: child.pid! } };
  writeState(instance, next);
  for (let waited = 0; waited < 15_000; waited += 100) {
    if (NodeFS.existsSync(portFile)) {
      const port = Number(NodeFS.readFileSync(portFile, "utf8").split("\n")[0]);
      if (port > 0) return { port, fresh: true };
    }
    await sleep(100);
  }
  throw new VerifyError(
    `Chrome for ${person} did not start; try \`avalon-verify down\` then again`,
  );
}

/** Polls the URL: a client-side redirect aborts the navigation `waitForURL` would wait on. */
async function untilUrl(page: Page, done: (url: URL) => boolean, timeoutMs: number) {
  for (let waited = 0; waited < timeoutMs; waited += 100) {
    if (done(new URL(page.url()))) return;
    await sleep(100);
  }
  throw new VerifyError(
    `sign-in stuck on ${new URL(page.url()).pathname}; try \`avalon-verify down\` then again`,
  );
}

/** Reads the page, again once it has loaded when it was leaving for another, as after a sign-out. */
async function readPage<A>(page: Page, read: () => A): Promise<A> {
  for (const _ of [1, 2, 3])
    try {
      return await page.evaluate(read);
    } catch (error) {
      if (!String(error).includes("Execution context was destroyed")) throw error;
      await page.waitForLoadState("load", { timeout: 8000 });
    }
  return page.evaluate(read);
}

/** Settles after navigation or a click: network quiet, then a beat for React to paint. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
  await sleep(400);
}

export interface WebSession {
  readonly page: Page;
  readonly web: string;
  readonly base: string;
  /** Where `view --zone` keeps this person's clock zone. */
  readonly zoneFile: string;
  /** Where `view` keeps this person's window size and touch. */
  readonly viewFile: string;
  readonly instance: Instance;
  readonly person: string;
}

// Chrome refuses a second zone override while another session's stands: one session per page.
const zoneSessions = new WeakMap<Page, Promise<CDPSession>>();

// Chrome drops a zone override when the connection that set it closes, so each one sets it again.
async function applyZone(page: Page, zoneFile: string) {
  if (!NodeFS.existsSync(zoneFile)) return;
  const session = zoneSessions.get(page) ?? page.context().newCDPSession(page);
  zoneSessions.set(page, session);
  const cdp = await session;
  // An override already set on this connection must be cleared before another is set.
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "" });
  await cdp.send("Emulation.setTimezoneOverride", {
    timezoneId: NodeFS.readFileSync(zoneFile, "utf8"),
  });
}

/**
 * The dev web reads `kv clock`'s offset from local storage when it loads (`useAvalonClock.ts`), so
 * a page that holds another one loads again.
 */
interface View {
  readonly width: number;
  readonly height: number;
  readonly touch?: boolean;
}

const DEFAULT_VIEW: View = { width: 1280, height: 900 };

/** The size and touch `view` last set for this person. */
function storedView(viewFile: string): View {
  return readJson<View>(viewFile) ?? DEFAULT_VIEW;
}

/**
 * Sizes the window itself: a viewport override ends with the connection that set it, so the page
 * went back to 1280 px between commands and a phone-width popup or drawer closed.
 */
async function applyView(page: Page, viewFile: string) {
  if (!NodeFS.existsSync(viewFile)) return;
  const { width, height } = storedView(viewFile);
  const cdp = await page.context().newCDPSession(page);
  try {
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width, height } });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

async function applyClock(page: Page, instance: Instance, web: string) {
  if (!page.url().startsWith(web)) return;
  const offset = String(
    readJson<{ offsetMs: number }>(NodePath.join(instance.userdata, "avalon-dev-clock.json"))
      ?.offsetMs ?? 0,
  );
  const held = await readPage(page, () => localStorage.getItem("avalon-dev-clock-offset") ?? "0");
  if (held === offset) return;
  await page.evaluate((value) => localStorage.setItem("avalon-dev-clock-offset", value), offset);
  await page.reload();
  await settle(page);
}

async function livePage(instance: Instance, person: string): Promise<Page> {
  const { port } = await chromeFor(instance, person);
  const artifactsDir = playwrightArtifactsDir(instance);
  NodeFS.mkdirSync(artifactsDir, { recursive: true });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
    timeout: 8000,
    artifactsDir,
  });
  const context = browser.contexts()[0]!;
  const page = context.pages().find((one) => !one.isClosed()) ?? (await context.newPage());
  const alive = await Promise.race([
    page.evaluate(() => true).catch(() => false),
    sleep(3000).then(() => false),
  ]);
  if (!alive) throw new VerifyError(`${person}'s browser page is not answering`);
  return page;
}

/** In a `verify` run, the page loads only once the wire recorder hears this Chrome. */
async function recorderListening(instance: Instance, person: string) {
  const pid = readState(instance)?.chrome?.[person];
  if (evidenceDir() === undefined || pid === undefined) return;
  for (let waited = 0; waited < 10_000; waited += 100) {
    if (NodeFS.existsSync(attachedMarker(person, pid))) return;
    await sleep(100);
  }
  throw new VerifyError(`the wire recorder never attached to ${person}'s browser`);
}

/** How a browser signs in on first use. */
export interface WebSignIn {
  readonly pairingUrl: () => string;
  readonly inviteSecret: () => Promise<string>;
  /** Another browser of the owner's, which `device add --web` made; nothing else pairs as one. */
  readonly ownerBrowser?: boolean;
}

/** The owner, or a browser made as theirs, pairs; anyone else joins by an invite for their person. */
export const pairsAsOwner = (person: string, signIn: Pick<WebSignIn, "ownerBrowser">) =>
  person === "owner" || signIn.ownerBrowser === true;

/**
 * Connects to the person's Chrome, signing it in the way that person would on first use: the
 * owner opens a pairing link, anyone else an invite link made for their existing person.
 */
export async function openWeb(
  instance: Instance,
  person: string,
  signIn: WebSignIn,
): Promise<WebSession> {
  const state = readState(instance);
  const seed = readSeed(instance);
  if (state?.web === undefined || seed === undefined)
    throw new VerifyError("no ready instance; run `avalon-verify up`");
  const page = await livePage(instance, person).catch(async () => {
    // A page whose renderer died hangs every CDP call; a new Chrome on the same profile keeps the sign-in.
    await stopTree(readState(instance)?.chrome?.[person]);
    return livePage(instance, person);
  });
  await recorderListening(instance, person);
  const base = `${state.web}/avalon/${seed.environmentId}/${ORG}`;
  const signedIn = NodePath.join(profileOf(instance, person), "avalon-verify-signed-in");
  if (!NodeFS.existsSync(signedIn) || NodeFS.readFileSync(signedIn, "utf8") !== state.web) {
    if (pairsAsOwner(person, signIn)) {
      await page.goto(signIn.pairingUrl());
      await untilUrl(page, (url) => !url.pathname.startsWith("/pair"), 30_000);
    } else {
      await page.goto(`${state.web}/avalon/invite#${await signIn.inviteSecret()}`);
      const browserButton = page.getByRole("button", { name: /^(Join|Continue in the browser)$/ });
      await browserButton.click({ timeout: 15_000 }).catch(() => undefined);
      await untilUrl(page, (url) => !url.pathname.startsWith("/avalon/invite"), 30_000);
    }
    await settle(page);
    NodeFS.writeFileSync(signedIn, state.web);
  }
  const zoneFile = NodePath.join(profileOf(instance, person), "avalon-verify-zone");
  const viewFile = viewFileOf(instance, person);
  await applyZone(page, zoneFile);
  await applyView(page, viewFile);
  await applyClock(page, instance, state.web);
  return { page, web: state.web, base, zoneFile, viewFile, instance, person };
}

export function routeUrl(session: WebSession, route: string): string {
  if (/^https?:\/\//.test(route)) return route;
  if (route.startsWith("/")) return `${session.web}${route}`;
  // The feature map's `home`: Avalon with no chat open, not a chat called "home".
  if (route === "home") return `${session.web}/avalon`;
  return `${session.base}/${route}`;
}

export async function open(session: WebSession, route: string) {
  await session.page.goto(routeUrl(session, route));
  await settle(session.page);
  await applyClock(session.page, session.instance, session.web);
}

/** The browser's Back, as the person would press it. */
export async function back(session: WebSession) {
  await session.page.goBack();
  await settle(session.page);
}

/** The screen as an accessibility tree: an open dialog or sheet if any, else the main area. */
export async function snapshot(session: WebSession, full: boolean): Promise<string> {
  const { page } = session;
  const main = page.locator("main:visible").first();
  const front = await reachable(page);
  const root: Locator = full
    ? page.locator("body")
    : front !== page
      ? (front as Locator)
      : (await main.count()) > 0
        ? main
        : page.locator("body");
  const url = new URL(page.url());
  const path = `${url.pathname.replace(session.base.replace(session.web, ""), "~")}${url.search}`;
  return `# ${path}\n${await root.ariaSnapshot({ timeout: 10_000 })}`;
}

const CLICKABLE = [
  "button",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "option",
  "checkbox",
  "radio",
  "switch",
  "treeitem",
  "row",
  "combobox",
] as const;

/** The little of the DOM `reachable` and `waitFor` touch; these scripts don't compile against the DOM lib. */
interface DomElement {
  readonly offsetParent: unknown;
  readonly type?: string;
  readonly value?: string;
  closest(selector: string): DomElement | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Where a person can act: the topmost open dialog or sheet (it blocks the rest), else the page. */
async function reachable(page: Page): Promise<Page | Locator> {
  // A dialog or menu behind another is inert or aria-hidden; the one left is the one in front.
  const top = await readPage(page, () => {
    const document = (
      globalThis as unknown as {
        document: { querySelectorAll(selector: string): Iterable<DomElement> };
      }
    ).document;
    for (const marked of document.querySelectorAll("[data-avalon-verify-top]"))
      marked.removeAttribute("data-avalon-verify-top");
    const open = [
      ...document.querySelectorAll("[role=dialog], [role=alertdialog], [role=menu]"),
    ].filter(
      (element) =>
        element.offsetParent !== null &&
        // A notice blocks nothing behind it.
        element.closest(
          '[aria-hidden="true"], [inert], [data-base-ui-inert], [role=region][aria-label=Notifications]',
        ) === null,
    );
    open.at(-1)?.setAttribute("data-avalon-verify-top", "");
    return open.length > 0;
  });
  return top ? page.locator("[data-avalon-verify-top]") : page;
}

const CONTAINERS = [
  "complementary",
  "region",
  "article",
  "listitem",
  "group",
  "dialog",
  "form",
  "row",
] as const;

/** The last visible card, row or section whose accessible name contains `text`. */
async function within(page: Page, text: string): Promise<Locator> {
  const root = await reachable(page);
  for (const role of CONTAINERS) {
    const all = root.getByRole(role, { name: text });
    for (let index = (await all.count()) - 1; index >= 0; index--)
      if (await all.nth(index).isVisible()) return all.nth(index);
  }
  throw new VerifyError(`no card or section named like "${text}"; run \`snapshot\``);
}

async function byName(
  page: Page,
  name: string,
  roles: ReadonlyArray<string>,
  exact: boolean,
  inside?: string,
) {
  // An open menu or listbox renders in a portal outside the dialog, in front of it; so does a
  // toast, which a dialog doesn't block.
  const popups = page.locator(
    "[role=menu]:visible, [role=listbox]:visible, [role=region][aria-label=Notifications] [role=dialog]:visible",
  );
  const root = inside === undefined ? await reachable(page) : await within(page, inside);
  const scopes: Array<Page | Locator> =
    (await popups.count()) > 0 && inside === undefined ? [popups.last(), root] : [root];
  for (const scope of scopes) {
    const found: Array<{ role: string; locator: Locator }> = [];
    for (const role of roles) {
      const all = scope.getByRole(role as (typeof CLICKABLE)[number], { name, exact });
      const count = await all.count();
      for (let index = 0; index < count; index++) {
        const one = all.nth(index);
        if (await one.isVisible()) found.push({ role, locator: one });
      }
    }
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Waits until the control and its row have stood as they are for a moment, as a person sees a button
 * before pressing it: a card takes no press on buttons that only just came.
 */
async function stood(locator: Locator) {
  const seen = async () =>
    JSON.stringify([
      await locator.boundingBox({ timeout: 10_000 }),
      await locator.locator("..").textContent({ timeout: 10_000 }),
    ]);
  const until = Date.now() + 10_000;
  for (let last = await seen(); Date.now() < until;) {
    await sleep(600);
    const now = await seen();
    if (now === last) return;
    last = now;
  }
}

/** Clicks the one visible control with this accessible name (`--role`/`--nth` when several). */
export async function click(
  session: WebSession,
  name: string,
  options: { readonly role?: string; readonly nth?: number; readonly within?: string },
) {
  const roles = options.role === undefined ? CLICKABLE : [options.role];
  let found = await byName(session.page, name, roles, true, options.within);
  if (found.length === 0) found = await byName(session.page, name, roles, false, options.within);
  if (found.length === 0)
    throw new VerifyError(`nothing clickable named "${name}"; run \`snapshot\` to see the names`);
  if (found.length > 1 && options.nth === undefined)
    throw new VerifyError(
      `${found.length} controls named "${name}" (${[...new Set(found.map((one) => one.role))].join(", ")}); add --role or --nth <1..${found.length}>`,
    );
  const target = found[(options.nth ?? 1) - 1];
  if (target === undefined) throw new VerifyError(`--nth ${options.nth} is past ${found.length}`);
  await stood(target.locator);
  if (storedView(session.viewFile).touch === true) await tap(session.page, target.locator);
  else await target.locator.click({ timeout: 10_000 });
  await settle(session.page);
  return target.role;
}

/** A finger on the middle of the control: whatever is on top there takes it, as on a phone. */
async function tap(page: Page, locator: Locator) {
  await locator.scrollIntoViewIfNeeded({ timeout: 10_000 });
  const box = await locator.boundingBox();
  if (box === null) throw new VerifyError("that control has no place on screen to tap");
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** Puts files in the composer, as the person picking them with "Attach files" would. */
export async function attach(
  session: WebSession,
  paths: ReadonlyArray<string>,
  buttonName = "Attach files",
) {
  const { page } = session;
  const files = paths.map((path) => NodePath.resolve(path));
  for (const file of files)
    if (!NodeFS.existsSync(file)) throw new VerifyError(`no file at ${file}`);
  const button = page.getByRole("button", { name: buttonName, exact: true });
  if ((await button.count()) === 0)
    throw new VerifyError(`no ${buttonName} button here; open a chat first, or pass --button`);
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 10_000 }),
    button.first().click(),
  ]);
  await chooser.setFiles(files);
  await settle(page);
}

/** Types into the named field, or the focused one, or the page's only text area. */
export async function type(
  session: WebSession,
  text: string,
  options: { readonly name?: string; readonly enter: boolean },
) {
  const { page } = session;
  let field: Locator;
  if (options.name !== undefined) {
    const found = await byName(
      page,
      options.name,
      ["textbox", "searchbox", "combobox", "spinbutton"],
      false,
    );
    if (found.length !== 1)
      throw new VerifyError(
        `${found.length} fields named "${options.name}"; run \`snapshot\` to see field names`,
      );
    field = found[0]!.locator;
  } else {
    const focused = page.locator("input:focus, textarea:focus, [contenteditable=true]:focus");
    const areas = page.locator("textarea:visible");
    if ((await focused.count()) === 1) field = focused;
    else if ((await areas.count()) === 1) field = areas;
    else throw new VerifyError('which field? pass --name "<field label>"');
  }
  await field.fill(text);
  if (options.enter) await field.press("Enter");
  await settle(page);
}

/** Waits until the screen's text (including visible form fields) has (or, with `gone`, no longer has) this text. */
export async function waitFor(
  session: WebSession,
  text: string,
  options: { readonly gone: boolean; readonly timeoutMs: number },
) {
  const deadline = Date.now() + options.timeoutMs;
  while (Date.now() < deadline) {
    const body = await session.page.locator("body").innerText();
    const fieldValues = await readPage(session.page, () => {
      const document = (
        globalThis as unknown as {
          document: { querySelectorAll(selector: string): Iterable<DomElement> };
        }
      ).document;
      const values: Array<string> = [];
      for (const field of document.querySelectorAll("input, textarea")) {
        if (field.offsetParent === null) continue;
        if (field.type === "hidden" || field.type === "password") continue;
        if (typeof field.value === "string" && field.value.length > 0) values.push(field.value);
      }
      return values.join("\n");
    });
    const visible = fieldValues.length > 0 ? `${body}\n${fieldValues}` : body;
    if (visible.includes(text) !== options.gone) return;
    await sleep(300);
  }
  throw new VerifyError(
    `${options.gone ? "still showing" : "never showed"} "${text}" after ${options.timeoutMs / 1000}s; run \`snapshot\``,
  );
}

/**
 * The window's size, touch or mouse, and light or dark, as a phone or wide screen would show the
 * page. Each stays for this person's later commands until another is set; without one the last
 * stays. Touch is how Chrome starts, so changing it restarts this person's Chrome on the same page.
 */
export async function view(
  current: WebSession,
  options: {
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly touch?: boolean | undefined;
    readonly colorScheme: "dark" | "light" | null;
    /** The browser's own clock zone, as a person elsewhere has it; the page reloads to read it. */
    readonly zone?: string;
  },
): Promise<{ readonly size: View; readonly session: WebSession }> {
  let session = current;
  const before = storedView(session.viewFile);
  const size: View = {
    ...before,
    ...(options.width === undefined ? {} : { width: options.width }),
    ...(options.height === undefined ? {} : { height: options.height }),
    ...(options.touch === undefined ? {} : { touch: options.touch }),
  };
  NodeFS.writeFileSync(session.viewFile, JSON.stringify(size));
  if ((before.touch === true) !== (size.touch === true)) {
    const url = session.page.url();
    const pid = readState(session.instance)?.chrome?.[session.person];
    // A kill drops cookies Chrome hasn't written yet, such as a sign-in moments old; a close writes them.
    const browser = await session.page.context().browser()?.newBrowserCDPSession();
    await browser?.send("Browser.close").catch(() => undefined);
    for (let waited = 0; waited < 8000 && isAlive(pid); waited += 200) await sleep(200);
    await stopTree(pid);
    const page = await livePage(session.instance, session.person);
    await recorderListening(session.instance, session.person);
    await applyZone(page, session.zoneFile);
    if (url.startsWith(session.web)) await page.goto(url);
    await applyClock(page, session.instance, session.web);
    session = { ...session, page };
  }
  await applyView(session.page, session.viewFile);
  if (options.zone !== undefined) {
    NodeFS.writeFileSync(session.zoneFile, options.zone);
    await applyZone(session.page, session.zoneFile);
    await session.page.reload();
  }
  if (options.colorScheme !== null) {
    await session.page.emulateMedia({ colorScheme: options.colorScheme });
    // The app keeps its own appearance, read at load.
    await session.page.evaluate(
      (mode) =>
        (
          globalThis as unknown as { localStorage: { setItem(key: string, value: string): void } }
        ).localStorage.setItem("t3code:theme-appearance-mode", mode),
      options.colorScheme,
    );
    await session.page.reload();
  }
  await settle(session.page);
  return { size, session };
}

/** Screenshots only to an explicit path, never into the live install's tree. */
export async function screenshot(session: WebSession, path: string, full: boolean) {
  const target = NodePath.resolve(path);
  if (isInside(target, LIVE_T3) || isInside(NodePath.dirname(target), LIVE_T3))
    throw new VerifyError(
      `refusing to write under ${LIVE_T3}; pick a path outside it, such as /tmp/avalon-proof/shot.png`,
    );
  NodeFS.mkdirSync(NodePath.dirname(target), { recursive: true });
  await session.page.screenshot({ path: target, fullPage: full });
  return target;
}
