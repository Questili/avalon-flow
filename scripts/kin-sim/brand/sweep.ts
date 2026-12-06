// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalFetch:off globalConsole:off -- a single-browser brand audit.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { Page } from "playwright-core";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { backlogScene } from "../scenarios/chat-messages/fixtures.ts";
import { task } from "../scenarios/chat-messages/group-expanded.ts";
import { ROOT, readSeed } from "../../kin-verify/instance.ts";
import { build } from "../gallery/build.ts";
import { readHost } from "../capture/host.ts";
import { hostAudit, requireFreeDisk } from "../capture/host-audit.ts";
import { ensureOutsideProtected, writeManifest } from "../capture/manifest.ts";
import { signInWeb, webSizes } from "../capture/web.ts";
import { webUrl } from "../capture/web-route.ts";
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
    for (const screen of screens.filter(({ id }) => !only || only.split(",").includes(id))) {
      const url = await webUrl(host, "owner", screen.route, {});
      for (const { width, height } of webSizes) {
        await requireFreeDisk(10);
        const scenario = `brand.${screen.id}`;
        const identity = {
          scenario,
          screen: screen.id,
          title: screen.label,
          covers: [],
          as: "owner",
          surface: "web",
          size: width,
          theme: "light",
        } as const;
        const relative = `${scenario}/web-light-${width}`;
        const dir = NodePath.join(out, relative);
        const context = await signedIn.browser.newContext({
          viewport: { width, height },
          colorScheme: "light",
          hasTouch: width === 390,
          reducedMotion: "reduce",
          ...(screen.public ? {} : { storageState: signedIn.storageState }),
        });
        try {
          if (screen.taskCard) {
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
          if (screen.splash)
            await context.route("**/*", (route) =>
              route.request().resourceType() === "script" ? route.abort() : route.continue(),
            );
          await page.goto(url.href, { waitUntil: "domcontentloaded" });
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
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          const shot = await page.screenshot({
            scale: "css",
            animations: "disabled",
            caret: "hide",
          });
          await audit(shot);
          const brandLeaks = await checkBrandLeaks(page, shot);
          const chrome = screen.splash ? await webChrome(page) : undefined;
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
            witness: [
              screen.label,
              ...(screen.taskCard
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
          console.error(`${relative}: ${error}`);
        } finally {
          await context.close();
          if (screen.taskCard) await host.sim.setRules([]);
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
    if (captures.length) await build({ runDir: out, sheets: false });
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
