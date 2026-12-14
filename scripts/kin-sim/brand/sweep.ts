// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-console -- a single-browser brand audit.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { backlogScene } from "../scenarios/chat-messages/fixtures.ts";
import { task } from "../scenarios/chat-messages/group-expanded.ts";
import { ROOT, readSeed } from "../../kin-verify/instance.ts";
import { readHost } from "../capture/host.ts";
import { hostAudit, requireFreeDisk } from "../capture/host-audit.ts";
import { ensureOutsideProtected, writeManifest } from "../capture/manifest.ts";
import { signInWeb, webSizes } from "../capture/web.ts";
import { webUrl } from "../capture/web-route.ts";
import { checkAnchor } from "../capture/web-actions.ts";
import { webPoseDevice } from "../kit/web/pose.ts";
import { deepScenes } from "../scenarios/_brand/scenes.ts";
import type { CaptureEntry, CaptureIdentity, CaptureManifest } from "../types.ts";
import { checkBrandLeaks } from "./leaks.ts";

type Screen = {
  readonly id: string;
  readonly route: string;
  readonly label: string;
  readonly public?: boolean;
  readonly splash?: boolean;
  readonly sidebar?: boolean;
  readonly taskCard?: boolean;
};
const taskTitle = "Verify the invented printer proof";
const settingsPages = {
  profile: "Profile",
  notifications: "Notifications",
  appearance: "Appearance",
  team: "Team",
  agents: "Agents",
  "check-ins": "Check-ins",
  watches: "What Avalon Flow checked",
  connections: "Connections",
  sections: "Sections",
  deals: "Deals",
  memory: "Memory",
  rules: "Standing rules",
  company: "Company details",
  host: "Avalon Flow's computer",
  recommendations: "Recommendations",
};
const screens: ReadonlyArray<Screen> = [
  { id: "splash", route: "/", label: "App splash", public: true, splash: true },
  { id: "pair", route: "/pair", label: "Pairing token", public: true },
  { id: "invite", route: "/kin/invite", label: "Can't open this join link", public: true },
  {
    id: "agent-sign-in",
    route: "/connect-agent",
    label: "This sign-in cannot continue",
    public: true,
  },
  { id: "chats", route: "home", label: "Chief of staff" },
  { id: "sidebar", route: "home", label: "Avalon Flow", sidebar: true },
  { id: "chief-chat", route: "chat:chief", label: "Wrote the brief." },
  { id: "task-thread-gate", route: "chat:chief", label: taskTitle, taskCard: true },
  { id: "tasks", route: "tasks", label: "Tasks" },
  { id: "money", route: "money", label: "Money" },
  { id: "clients", route: "clients", label: "Clients" },
  { id: "projects", route: "clients?tab=projects", label: "Projects" },
  { id: "docs", route: "docs", label: "Docs" },
  { id: "scheduled", route: "scheduled", label: "Scheduled" },
  { id: "files", route: "files", label: "Files" },
  { id: "settings", route: "/kin?settings=", label: "Settings" },
  ...Object.entries(settingsPages).map(([id, label]) => ({
    id: `settings-${id}`,
    route: `/kin?settings=${id}`,
    label,
  })),
];

async function webChrome(page: Page) {
  const origin = new URL(page.url()).origin;
  const links = await page
    .locator('head link[rel~="icon"], head link[rel="apple-touch-icon"], head link[rel="manifest"]')
    .evaluateAll((elements) =>
      elements.map((el) => ({ rel: el.getAttribute("rel"), href: el.getAttribute("href") })),
    );
  const publicFiles = "branding/assets/apps/web/public";
  const get = async (route: string) => {
    const url = new URL(route, origin);
    if (url.origin !== origin) throw new Error("Browser chrome linked outside the instance");
    const response = await page.request.get(url.href, { maxRedirects: 0 });
    if (!response.ok()) throw new Error(`No browser chrome asset at ${url.pathname}`);
    return { url, response };
  };
  const icons = new Set<string>();
  let manifestName: unknown;
  let manifestShortName: unknown;
  for (const link of links) {
    if (!link.href) continue;
    if (link.rel !== "manifest") {
      icons.add(link.href);
      continue;
    }
    const { response } = await get(link.href);
    const manifest = (await response.json()) as {
      name: unknown;
      short_name: unknown;
      icons: ReadonlyArray<{ src: string }>;
    };
    manifestName = manifest.name;
    manifestShortName = manifest.short_name;
    for (const icon of manifest.icons) icons.add(icon.src);
  }
  if (icons.size === 0) throw new Error("No browser chrome icons discovered");
  return {
    title: await page.title(),
    manifestName,
    manifestShortName,
    icons: await Promise.all(
      [...icons].map(async (route) => {
        const { url, response } = await get(route);
        const file = NodePath.basename(url.pathname);
        const bytes = await response.body();
        const branded = await NodeFSP.readFile(NodePath.join(ROOT, publicFiles, file));
        const upstream = await NodeFSP.readFile(NodePath.join(ROOT, "apps/web/public", file));
        return {
          route,
          matchesBranded: bytes.equals(branded),
          matchesUpstream: bytes.equals(upstream),
        };
      }),
    ),
  };
}

export async function runBrandSweep(name: string, output: string, only?: string) {
  process.env.KIN_VERIFY_HEADLESS = "1";
  await requireFreeDisk(10);
  const out = await ensureOutsideProtected(output);
  await NodeFSP.mkdir(out);
  const audit = await hostAudit();
  const host = await readHost(name, process.env, true);
  if (!host.brand) throw new Error("Restart the simulator to obtain build provenance");
  const selected = only?.split(",");
  const baseline = screens.filter(({ id }) => !selected || selected.includes(id));
  const deep = deepScenes.filter(({ id, probe }) => (selected ? selected.includes(id) : !probe));
  for (const id of selected ?? [])
    if (![...baseline, ...deep].some((screen) => screen.id === id))
      throw new Error(`Unknown brand scenario: ${id}`);
  if (deep.length && host.brand.variant !== "avalon-flow")
    throw new Error("Deep brand scenarios require the branded host build");
  const signedIn = await signInWeb(host, {
    id: "brand-sweep",
    title: "Brand sweep",
    as: "owner",
    open: { web: "home" },
    covers: [],
    settle: "idle",
  });
  try {
    if ((await host.sim.state()).rules.length)
      throw new Error("Clear simulator rules before running a brand sweep");
    const captures: CaptureEntry[] = [];
    const failed: Array<CaptureIdentity & { error: string }> = [];
    const origin = new URL(host.sim.web).origin;
    let teammateState: typeof signedIn.storageState | undefined;
    if (deep.some(({ as }) => as === "teammate")) {
      const signIn = await host.signIn("zoya");
      const context = await signedIn.browser.newContext();
      try {
        await context.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
        );
        const page = await context.newPage();
        await page.goto(`${origin}/kin/invite#${await signIn.inviteSecret()}`);
        await page.waitForURL(
          (url) =>
            url.pathname === "/kin" ||
            (url.pathname.startsWith("/kin/") && !url.pathname.startsWith("/kin/invite")),
          { timeout: 20_000 },
        );
        await page.getByText("Chats", { exact: true }).first().waitFor();
        teammateState = await context.storageState({ indexedDB: true });
      } finally {
        await context.close();
      }
    }
    for (const screen of [...baseline, ...deep]) {
      const scene = "witness" in screen ? screen : undefined;
      const as = scene?.as ?? "owner";
      const url = await webUrl(host, as, screen.route, {});
      const storageState = as === "teammate" ? teammateState : signedIn.storageState;
      if (!screen.public && !storageState) throw new Error(`Missing sign-in for ${as}`);
      for (const { width, height } of webSizes) {
        if (scene?.narrowOnly && width !== 390) continue;
        await requireFreeDisk(10);
        const scenario = `brand.${screen.id}`;
        const identity = {
          scenario,
          screen: screen.id,
          title: screen.label,
          covers: [],
          as,
          surface: "web",
          size: width,
          theme: "light",
        } as const;
        const relative = `${scenario}/web-light-${width}`;
        const dir = NodePath.join(out, relative);
        const context = await signedIn.browser.newContext({
          viewport: { width, height },
          colorScheme: "light",
          ...webPoseDevice(width),
          ...(scene?.locale === undefined ? {} : { locale: scene.locale }),
          reducedMotion: "reduce",
          ...(screen.public || !storageState ? {} : { storageState }),
          serviceWorkers: "block",
        });
        let cleanup: (() => Promise<void>) | void = undefined;
        try {
          context.setDefaultTimeout(12_000);
          await context.route("**/*", (route) =>
            new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
          );
          if ("taskCard" in screen && screen.taskCard) {
            const environment = readSeed(host.instance)?.environmentId;
            if (!environment) throw new Error("Missing seeded task-card host");
            const mock = backlogScene("brand-linked-task", taskTitle, {
              covers: [],
              settle: { text: taskTitle },
              messages: [{ body: "" }],
              cards: [
                {
                  row: 0,
                  widget: {
                    type: "task",
                    state: {
                      ...task("brand-linked-task", taskTitle, "waiting"),
                      environmentId: EnvironmentId.make(environment),
                      remoteEnvironmentId: EnvironmentId.make(environment),
                      threadId: ThreadId.make("brand-linked-task-thread"),
                    },
                  },
                },
              ],
            });
            await mock.setup?.(host.sim);
          }
          const page = await context.newPage();
          if ("splash" in screen && screen.splash)
            await page.route("**/*", (route) =>
              route.request().resourceType() === "script" ? route.abort() : route.continue(),
            );
          // Developer mode lists every page under This computer, so each one can be swept.
          if ("witness" in screen && screen.settings)
            await page.addInitScript(() => localStorage.setItem("t3code:kin:developer", "1"));
          cleanup = await scene?.setup?.(page, host);
          await page.goto(url.href, { waitUntil: "domcontentloaded" });
          let evidence: ReadonlyArray<string> = [];
          if ("witness" in screen) {
            if (screen.settings) {
              const group = page.getByRole("region", { name: "This computer", exact: true });
              const link = group.getByRole("link", { name: screen.settings, exact: true });
              await group.getByRole("button", { name: "This computer", exact: true }).waitFor();
              if (await link.count())
                throw new Error("This computer link already existed while the group was closed");
              await group.getByRole("button", { name: "This computer", exact: true }).click();
              const href = await link.getAttribute("href");
              if (!href) throw new Error("Missing This computer target");
              await link.click();
              await page.waitForURL((path) => path.pathname === new URL(href, origin).pathname);
              if (screen.settings === "All app settings") {
                await page.goto(new URL("/settings/appearance", origin).href, {
                  waitUntil: "domcontentloaded",
                });
              }
              evidence = ["Wrong-state control: this link was absent with This computer closed."];
            } else if (new URL(page.url()).pathname !== url.pathname)
              throw new Error("Unexpected route");
            evidence = [...evidence, ...((await screen.act?.(page, host)) ?? [])];
            await page.bringToFront();
            await page.waitForFunction(
              "document.fonts.status === 'loaded' && document.getAnimations().every(a => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity)",
            );
            await checkAnchor(page, screen.witness);
          } else {
            if (screen.sidebar && width === 390)
              await page
                .getByRole("button", { name: "Toggle main sidebar" })
                .first()
                .click({ timeout: 8_000 });
            const witness = screen.splash
              ? page.locator("#boot-shell-logo")
              : screen.sidebar
                ? page.getByRole("navigation", { name: "Avalon Flow", exact: true })
                : page.getByText(screen.label, { exact: true }).filter({ visible: true }).first();
            await witness.waitFor({ timeout: 12_000, state: "visible" });
            if (new URL(page.url()).pathname !== url.pathname)
              throw new Error("Unexpected route after settling");
            if (screen.route.includes("settings") && !(await page.getByRole("dialog").isVisible()))
              throw new Error("Settings witness was not in an open dialog");
            if (screen.taskCard) {
              const link = page.locator('a[href$="/brand-linked-task-thread"]').first();
              const branded = host.brand.variant === "avalon-flow";
              if (branded ? (await link.count()) !== 0 : !(await link.isVisible()))
                throw new Error("Task card did not apply the expected coding-thread gate");
            }
          }
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          const ruleHits = scene ? (await host.sim.state()).ruleHits : undefined;
          const missed = Object.entries(ruleHits ?? {}).filter(([, count]) => count === 0);
          if (missed.length)
            throw new Error(`Rules did not hit: ${missed.map(([id]) => id).join(", ")}`);
          const shot = await page.screenshot({
            scale: "css",
            animations: "disabled",
            caret: "hide",
          });
          let transcript: string | undefined;
          await audit(shot, (ocr) => {
            transcript = ocr;
          });
          if (transcript === undefined) throw new Error("Missing screenshot OCR");
          const brandLeaks = await checkBrandLeaks(page, shot, transcript);
          const chrome = "splash" in screen && screen.splash ? await webChrome(page) : undefined;
          await NodeFSP.mkdir(dir, { recursive: true });
          await NodeFSP.writeFile(NodePath.join(dir, "shot.png"), shot);
          await NodeFSP.writeFile(
            NodePath.join(dir, "kit.json"),
            JSON.stringify(
              {
                version: 1,
                surface: "web",
                pending: true,
                viewport: { width, height },
                brandLeaks,
                chrome,
                evidence,
                ruleHits,
              },
              null,
              2,
            ) + "\n",
          );
          captures.push({
            ...identity,
            brand: host.brand,
            brandLeakCount: brandLeaks.findings.length,
            commit: host.brand.sourceCommit,
            shot: `${relative}/shot.png`,
            kit: `${relative}/kit.json`,
            kitSummary: { pending: true },
            hostNameAudit: "passed",
            ...(ruleHits === undefined ? {} : { ruleHits }),
            witness: [
              screen.label,
              ...evidence,
              ...("taskCard" in screen && screen.taskCard
                ? [
                    host.brand.variant === "avalon-flow"
                      ? "No link to the fixture coding thread"
                      : "Link to the fixture coding thread present",
                  ]
                : []),
            ],
          });
          console.log(`${relative}: ${brandLeaks.findings.length} upstream signals`);
        } catch (cause) {
          const error = cause instanceof Error ? cause.message.split("\n")[0]! : "Capture failed";
          failed.push({ ...identity, error });
          const locator =
            cause instanceof Error &&
            cause.message.split("\n").find((line) => line.includes("waiting for getBy"));
          console.error(`${relative}: ${error}${locator ? ` · ${locator.trim()}` : ""}`);
        } finally {
          try {
            await context.close();
          } finally {
            await cleanup?.();
            if ("taskCard" in screen && screen.taskCard) await host.sim.setRules([]);
          }
        }
      }
    }
    const manifest: CaptureManifest = {
      version: 1,
      commit: host.brand.sourceCommit,
      capturedAt: new Date().toISOString(),
      captures,
      failed,
    };
    await writeManifest(out, manifest);
    return failed.length;
  } finally {
    await signedIn.browser.close();
  }
}

if (import.meta.main) {
  const [name, output, only] = process.argv.slice(2);
  if (!name || !output)
    throw new Error("Usage: node scripts/kin-sim/brand/sweep.ts <instance> <out dir> [id,id]");
  if (await runBrandSweep(name, output, only)) process.exitCode = 1;
}
