import { chromium } from "playwright-core";
import { describe, expect, it } from "vite-plus/test";
import { chromePath } from "../../kin-verify/web.ts";
import { Simulator } from "../core/state.ts";
import type { SimHandle } from "../types.ts";
import { checkAnchor, webAction } from "./web-actions.ts";
import { captureRuleHits } from "./web.ts";
import { substituteRoute } from "./web-route.ts";
import { visibleT3 } from "./web-variant.ts";

const nothing = async () => undefined;

describe("web proof", () => {
  it("encodes setup values and rejects unresolved or cross-host route templates", () => {
    expect(
      substituteRoute("/kin/$environmentId/{key}", { environmentId: "invented", key: "a/b" }),
    ).toBe("/kin/invented/a%2Fb");
    expect(() => substituteRoute("/kin/{missing}", {})).toThrow("Unknown route value missing");
    expect(() => substituteRoute("//elsewhere.invalid/kin", {})).toThrow("isolated Kin route");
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

  it("rejects clipped and covered witnesses and runs form and file actions in Chromium", async () => {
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
          <a href="#chat" aria-label="Chief of staff, agent. Wrote the brief.">Chief of staff</a>
          <p>Uses T3 Code</p>
          <p hidden>Hidden T3 Code</p>
          <p style="white-space: nowrap; width: 55px; overflow: hidden">Description with T3 Code</p>
          <div style="height:900px"></div><p>State below the fold</p>
        </main>`);
      expect(await visibleT3(page)).toEqual(["Uses T3 Code"]);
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
      await webAction(page, sim, { do: "tap", target: "Chief of staff" });
      expect(new URL(page.url()).hash).toBe("#chat");
      await webAction(page, sim, { do: "tap", target: "Save draft" });
      await checkAnchor(page, { target: "role:button:Save draft", disabled: true });
    } finally {
      await browser.close();
    }
  });
});
