import { chromium, errors } from "playwright-core";
import { describe, expect, it } from "vite-plus/test";
import { chromePath } from "../../kin-verify/web.ts";
import { Simulator } from "../core/state.ts";
import type { SimHandle, SimScenario } from "../types.ts";
import { checkAnchor, webAction } from "./web-actions.ts";
import { checkDeviceOffline, focusOfflineReload, networkErrorPageRefusal } from "./web-offline.ts";
import {
  assertControlScreenReady,
  captureRuleHits,
  isWitnessScroll,
  measureNavigation,
  preflightWeb,
  rejectBaseWitness,
  resampleUnstableScroll,
  rulesOffWitnessPresent,
  runWeb,
  UnprovenWebCapture,
} from "./web.ts";
import { substituteRoute, webBaseRoute } from "./web-route.ts";
import { needs } from "../kit/needs.ts";

const nothing = async () => undefined;

describe("web proof", () => {
  it("encodes setup values and rejects unresolved or cross-host route templates", () => {
    expect(
      substituteRoute("/kin/$environmentId/{key}", { environmentId: "invented", key: "a/b" }),
    ).toBe("/kin/invented/a%2Fb");
    expect(() => substituteRoute("/kin/{missing}", {})).toThrow("Unknown route value missing");
    expect(() => substituteRoute("//elsewhere.invalid/kin", {})).toThrow("isolated Kin route");
  });

  it("uses the real Chats inbox only for a setup-dependent chat route", () => {
    for (const route of [
      "/kin/$environmentId/kin-default/$chatId",
      "/kin/{environmentId}/{orgId}/{chatId}?view=detail",
    ]) {
      expect(webBaseRoute(route, true)).toEqual({ route: "/kin", kind: "chats-inbox" });
      expect(webBaseRoute(route, false)).toEqual({ route, kind: "scenario-route" });
    }
    for (const route of ["/kin/$environmentId/kin-default/$chatTypo", "chat:team", "tasks"]) {
      expect(webBaseRoute(route, true)).toEqual({ route, kind: "scenario-route" });
    }
  });

  it("records one fresh observation of a detached scroll, not arbitrary control errors", async () => {
    const detach = new Error("locator.scrollIntoViewIfNeeded: Element is not attached to the DOM");
    const observation = async () => {
      throw detach;
    };
    const attempts: Array<string> = [];
    const record = (reason: string) => attempts.push(reason);
    await expect(resampleUnstableScroll(observation, async () => "fresh", record)).resolves.toBe(
      "fresh",
    );
    await expect(resampleUnstableScroll(observation, observation, record)).rejects.toBe(detach);
    const browserClosed = new Error("Target page, context or browser has been closed");
    await expect(
      resampleUnstableScroll(
        async () => {
          throw browserClosed;
        },
        observation,
        record,
      ),
    ).rejects.toBe(browserClosed);
    const expired = new errors.TimeoutError(
      "locator.scrollIntoViewIfNeeded: Timeout 5000ms exceeded.",
    );
    await expect(
      resampleUnstableScroll(
        async () => {
          throw expired;
        },
        async () => "fresh",
        record,
      ),
    ).resolves.toBe("fresh");
    expect(attempts).toEqual(["detached-scroll", "detached-scroll", "scroll-wait-expired"]);
  });

  it("defers only a passive scroll to the same positive witness to witness sampling", () => {
    const step = { do: "scroll", target: "css:.busy" } as const;
    const anchor = { target: step.target, scroll: true };
    expect(isWitnessScroll(step, [anchor])).toBe(true);
    expect(
      isWitnessScroll({ do: "scroll", target: "Load earlier" }, [{ target: "text:Load earlier" }]),
    ).toBe(true);
    expect(isWitnessScroll({ ...step, value: "end" }, [anchor])).toBe(false);
    expect(isWitnessScroll(step, [{ ...anchor, within: "role:dialog" }])).toBe(false);
    expect(isWitnessScroll(step, [{ ...anchor, hidden: true }])).toBe(false);
    expect(isWitnessScroll({ do: "tap", target: step.target }, [anchor])).toBe(false);
  });

  it("refuses private step and witness locators at the same preflight the runner uses", () => {
    const fixture = {
      id: "test.pending",
      title: "Test pending",
      open: { web: "tasks" },
      as: "owner",
      covers: [],
      settle: { text: "role:status:Loading tasks" },
    } satisfies SimScenario;
    expect(() => preflightWeb(fixture, 1440)).not.toThrow();
    expect(() =>
      preflightWeb({ ...fixture, settle: { text: "status=Loading tasks" } }, 1440),
    ).toThrow("Unsupported web locator");
    const narrow = {
      ...fixture,
      webProof: { narrowSteps: [{ do: "tap", target: "button=Close" }] },
    } satisfies SimScenario;
    expect(() => preflightWeb(narrow, 1440)).not.toThrow();
    expect(() => preflightWeb(narrow, 390)).toThrow("Unsupported web locator");
  });

  it("requires a hit after setup and retains exhausted one-use rules", () => {
    const sim = new Simulator();
    const rule = {
      id: "once",
      match: { method: "kin.test" },
      action: { kind: "hang" },
      times: 1,
    } as const;
    sim.rules.replace([rule]);
    const before = sim.state().ruleHits!;
    expect(before).toEqual({ once: 0 });
    expect(() => captureRuleHits(["once"], before, before)).toThrow("Rules did not hit: once");
    sim.rules.take("kin.test", [], {});
    const after = sim.state();
    expect(after.rules).toEqual([]);
    expect(captureRuleHits(["once"], after.ruleHits!, before)).toEqual({ once: 1 });
    expect(() => captureRuleHits(["once"], after.ruleHits!, after.ruleHits!)).toThrow(
      "Rules did not hit: once",
    );
    sim.rules.replace([]);
    expect(sim.state().ruleHits).toEqual({});
    expect(captureRuleHits(["once"], sim.state().ruleHits!, before, after.ruleHits)).toEqual({
      once: 1,
    });
  });

  it("keeps an offline document only when the device was cut off", () => {
    expect(measureNavigation({ end: "limit" }, false)).toBeNull();
    expect(measureNavigation({ end: "limit" }, true)).toBeNull();
    expect(
      measureNavigation({ end: "navigated", navigatedTo: "chrome-error://chromewebdata/" }, true),
    ).toBeNull();
    expect(measureNavigation({ end: "navigated", navigatedTo: "/kin/other" }, false)).toContain(
      "navigated while measuring, to /kin/other",
    );
    expect(measureNavigation({ end: "navigated" }, false)).toContain("another document");
  });

  it("keeps an offline picture only when the browser itself replaced the app", () => {
    expect(
      measureNavigation({ end: "navigated", navigatedTo: "chrome-error://chromewebdata/" }, true),
    ).toBeNull();
    expect(measureNavigation({ end: "navigated", navigatedTo: "/kin/tasks" }, true)).toContain(
      "navigated while measuring, to /kin/tasks",
    );
    expect(measureNavigation({ end: "navigated", navigatedTo: "about:blank" }, true)).toContain(
      "about:blank",
    );
    expect(measureNavigation({ end: "navigated" }, true)).toContain("another document");
  });

  it("reports the offline reload recipe unavailable on Chrome Headless Shell", () => {
    expect(
      networkErrorPageRefusal("/Applications/Google Chrome for Testing.app/Contents/MacOS/chrome"),
    ).toBeUndefined();
    expect(
      networkErrorPageRefusal(
        "/tmp/ms-playwright/chromium-1200/chrome-headless-shell-mac-arm64/chrome-headless-shell",
      ),
    ).toContain("Chrome Headless Shell renders it blank");
  });

  it("accepts only an offline main-frame reload of the witnessed route", async (ctx) => {
    needs(ctx, "chrome");
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      const url = new URL("http://127.0.0.1:1/chat");
      for (const destination of [url.href, new URL("/other", url).href]) {
        await page.route(url.href, (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<a href="#" tabindex="1" onfocus="location.href='${destination}'">Preload</a>`,
          }),
        );
        await context.setOffline(false);
        await page.goto(url.href);
        await page.unroute(url.href);
        await expect(checkDeviceOffline(page)).rejects.toThrow("Chromium was not isolated");
        await context.setOffline(true);
        await expect(checkDeviceOffline(page)).resolves.toBeUndefined();
        const result = focusOfflineReload(page, url, "role:link:Preload");
        if (destination === url.href) {
          await expect(result).resolves.toBeUndefined();
          expect(page.url()).toBe("chrome-error://chromewebdata/");
        } else {
          await expect(result).rejects.toThrow("Unexpected offline navigation");
        }
      }
    } finally {
      await browser.close();
    }
  });

  it("refuses a virtual timeline for motion before changing the host or creating a context", async () => {
    const scenario = {
      id: "motion.fixture",
      title: "Motion fixture",
      open: { web: "tasks" },
      as: "owner",
      covers: [],
      settle: { text: "Tasks" },
      motion: true,
    } satisfies SimScenario;
    for (const overrides of [
      { at: "2030-11-02T06:57:00.000Z" },
      { webProof: { narrowSteps: [{ do: "wait", target: "browser:fast-forward", ms: 1000 }] } },
    ] satisfies ReadonlyArray<Partial<SimScenario>>) {
      await expect(
        runWeb(
          {} as Parameters<typeof runWeb>[0],
          {} as Parameters<typeof runWeb>[1],
          { ...scenario, ...overrides },
          "",
          { theme: "light", width: 390, height: 844 },
          "",
        ),
      ).rejects.toThrow("Motion capture needs an unmodified browser timeline");
    }
  });

  it("rejects clipped and covered witnesses and runs form and file actions in Chromium", async (ctx) => {
    needs(ctx, "chrome");
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(2000);
      await page.setContent(`
        <main>
          <div style="height:16px;overflow:hidden"><div style="height:80px"></div><p>Clipped state</p></div>
          <div style="position:relative">
            <p>Covered state</p><div style="position:absolute;inset:0;background:white"></div>
          </div>
          <div style="opacity:0"><p>Transparent state</p></div>
          <label>Caption <input aria-label="Caption"></label>
          <button type="button" onclick="document.querySelector('#file').click()">Pick file</button>
          <input type="file" id="file" hidden>
          <button type="button" onclick="this.disabled=true">Save draft</button>
          <div style="height:900px"></div><p>State below the fold</p>
        </main>`);
      await expect(checkAnchor(page, { target: "Clipped state" })).rejects.toThrow(
        "outside the viewport",
      );
      await expect(checkAnchor(page, { target: "Covered state" })).rejects.toThrow(
        "outside the viewport",
      );
      await expect(checkAnchor(page, { target: "State below the fold" })).rejects.toThrow(
        "outside the viewport",
      );
      await expect(checkAnchor(page, { target: "Transparent state" })).rejects.toThrow(
        "outside the viewport",
      );
      await checkAnchor(page, { target: "State below the fold", scroll: true });

      const sheetWitness = [{ target: "role:button:Save draft", disabled: true }];
      await expect(rejectBaseWitness(page, sheetWitness)).resolves.toBeUndefined();
      await expect(rulesOffWitnessPresent(page, sheetWitness)).resolves.toBe(false);
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(rulesOffWitnessPresent(page, sheetWitness)).resolves.toBe(true);
      await expect(rejectBaseWitness(page, sheetWitness)).rejects.toBeInstanceOf(
        UnprovenWebCapture,
      );
      await page.evaluate(() => {
        document.querySelector<HTMLButtonElement>("button:last-of-type")!.disabled = false;
      });

      const sim: SimHandle = {
        web: "http://localhost:4100",
        server: "http://localhost:4101",
        control: "http://localhost:4102",
        state: async () => new Simulator().state(),
        methods: async () => [],
        setRules: nothing,
        addRule: nothing,
        removeRule: nothing,
        recordTape: nothing,
        stopTape: nothing,
        loadTape: nothing,
        unloadTape: nothing,
        clock: nothing,
        drop: nothing,
        offline: nothing,
        online: nothing,
        inject: async () => 0,
        rpc: nothing,
        agentSay: async () => [],
      };
      await webAction(page, sim, { do: "resize", width: 1440, height: 900 });
      expect(page.viewportSize()).toEqual({ width: 1440, height: 900 });
      await webAction(page, sim, { do: "type", target: "Caption", value: "Invented notes" });
      expect(await page.getByRole("textbox").inputValue()).toBe("Invented notes");
      await webAction(
        page,
        sim,
        { do: "files", target: "Pick file", names: ["paper.txt"] },
        {
          file: async (name) => ({
            name,
            mimeType: "text/plain",
            buffer: Buffer.from("Mockup Press"),
          }),
        },
      );
      expect(await page.locator("#file").inputValue()).toContain("paper.txt");
      await webAction(page, sim, { do: "tap", target: "Save draft" });
      await checkAnchor(page, { target: "role:button:Save draft", disabled: true });

      // Comma-delimited accessible names (chat rows like "Chief of staff, agent") and modal-scoped taps.
      await page.setContent(`
        <main>
          <a href="#chief" aria-label="Chief of staff, agent" onclick="event.preventDefault(); this.dataset.opened='yes'">Chief of staff</a>
          <button type="button" id="bg-add">Add address</button>
          <div style="position:fixed;inset:0;background:rgba(0,0,0,0.4)"></div>
          <div role="dialog" aria-label="Add bank sender" style="position:fixed;inset:40px;background:white">
            <button type="button" id="dlg-add" onclick="this.dataset.clicked='yes'">Add address</button>
          </div>
        </main>`);
      await webAction(page, sim, { do: "tap", target: "Add address" });
      expect(await page.locator("#dlg-add").getAttribute("data-clicked")).toBe("yes");
      await page.setContent(`
        <main>
          <a href="#chief" aria-label="Chief of staff, agent" onclick="event.preventDefault(); this.dataset.opened='yes'">Chief of staff</a>
        </main>`);
      await webAction(page, sim, { do: "tap", target: "Chief of staff" });
      expect(await page.locator("a").getAttribute("data-opened")).toBe("yes");

      // Control checks must fail inconclusive while the screen is still loading or showing an error line.
      await page.setContent(`<main aria-busy="true"><p>Loading…</p></main>`);
      await expect(
        assertControlScreenReady(page, [{ target: "text:Some witness" }], 250),
      ).rejects.toThrow("Control screen did not finish loading");

      await page.setContent(`<main><p>Avalon Flow didn't answer. Try again.</p></main>`);
      await expect(
        assertControlScreenReady(page, [{ target: "text:Some witness" }], 250),
      ).rejects.toThrow("Control screen showed an error line");

      await page.setContent(`<main><p>Chief of staff</p></main>`);
      await expect(
        assertControlScreenReady(page, [{ target: "text:Some witness" }], 250),
      ).resolves.toBeUndefined();

      // A closed page / broken control error must NEVER be mistaken for WitnessMismatch (false proof).
      const brokenPage = await browser.newPage();
      await brokenPage.close();
      await expect(
        rulesOffWitnessPresent(brokenPage, [{ target: "text:Never there" }]),
      ).rejects.toThrow();
    } finally {
      await browser.close();
    }
  });
});
