// @effect-diagnostics nodeBuiltinImport:off - scopes browser artifacts to a temporary directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium, type Page } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../../kin-verify/web.ts";
import { runWebKitCli } from "./cli.ts";
import { measure } from "./measure.ts";

async function withPage(html: string, run: (page: Page, out: string) => Promise<void>) {
  const out = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kin-web-kit-"));
  try {
    const browser = await chromium.launch({ executablePath: chromePath() });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.setContent(html);
      await run(page, out);
    } finally {
      await browser.close();
    }
  } finally {
    await NodeFSP.rm(out, { recursive: true, force: true });
  }
}

it("counts visible text and distinguishes CSS contrast from the background under an image", async () => {
  await withPage(
    "<style>body { background: white; color: black; } section { position: relative; } #backdrop { position: absolute; inset: 0; background: linear-gradient(to right,#fff 50%,#000 50%); } #image { position: relative; }</style>" +
      '<p id="small" style="font-size:11px;color:#aaa">Small and faint</p>' +
      '<p id="near" style="font-size:12px">Nearby size</p>' +
      '<section><div id="backdrop"></div><p id="image">A line wide enough for half of it to overlap the black background on the right</p></section>' +
      '<p id="hidden" hidden>Not on screen</p>',
    async (page, out) => {
      const kit = await measure(page, out);
      expect(kit.typography.sizes).toEqual([11, 12, 16]);
      expect(kit.typography.faces.find(({ face }) => face.size === 11)).toMatchObject({
        count: 1,
        characters: 15,
      });
      expect(
        kit.findings
          .find(({ code }) => code === "near-type-sizes")
          ?.elements.map((el) => el.selector),
      ).toEqual(["#small", "#near"]);
      expect(kit.findings.find(({ code }) => code === "small-text")?.elements[0]?.selector).toBe(
        "#small",
      );
      expect(
        kit.findings
          .filter(({ code }) => code === "small-body-text")
          .map((f) => f.elements[0]?.selector),
      ).toEqual(["#small", "#near"]);
      expect(kit.contrast.runs.find((r) => r.element.selector === "#small")).toMatchObject({
        method: "css",
        ratio: 2.323,
      });
      expect(kit.contrast.runs.find((r) => r.element.selector === "#image")).toMatchObject({
        method: "pixels",
        ratio: 1,
      });
      expect(
        kit.findings
          .filter(({ code }) => code === "low-contrast")
          .map((f) => f.elements[0]?.selector),
      ).toEqual(["#small", "#image"]);
      expect(kit.hierarchy[0]?.element.selector).toBe("#image");
    },
  );
});

it("measures clipped, small, offset, and fully painted-over regions in a fixture", async () => {
  await withPage(
    "<style>" +
      "body{margin:12px;padding-top:235px;background:#fff;color:#151515}" +
      "header{background:#eee;left:0;right:0;height:74px;position:fixed;z-index:5}" +
      "#row{display:flex;gap:4px;align-items:start;height:48px}" +
      "#tiny,#second{padding:0;font:12px sans-serif;width:20px;height:20px}" +
      "#second{width:60px;height:28px;margin-top:6px}" +
      "#expanded{position:relative;margin:15px 32px;width:20px;height:20px;padding:0}" +
      '#expanded:after{content:"";position:absolute;inset:-15px}' +
      "#covered{position:absolute;top:400px;left:150px;width:60px;height:44px}" +
      "#mask{position:absolute;top:400px;left:150px;width:41px;height:44px;background:#242424;z-index:1}" +
      "#lines p{margin:8px 0} #lines #offset{margin-left:2px}" +
      "#same{background:#fff} #clipped,#ellipsis{width:73px;white-space:nowrap;overflow:hidden}" +
      "#ellipsis{text-overflow:ellipsis}" +
      "#translucent{background:rgba(0,0,0,0.4);width:90px;height:32px;position:relative;z-index:3}" +
      "#opaque{position:absolute;inset:0;background:#222;z-index:4}" +
      "#spill{position:absolute;top:711px;left:360px;width:80px;white-space:nowrap}" +
      '#grain{position:fixed;inset:0;pointer-events:none;background-image:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222%22 height=%222%22/%3E")}' +
      '</style><div id="grain"></div>' +
      '<header id="bar1" style="top:0">Top</header><header id="bar2" style="top:74px">Middle</header><header id="bar3" style="top:148px">Third</header>' +
      '<div id="row"><button id="tiny" data-primary="true">A</button><button id="second" data-primary="true">Second</button></div>' +
      '<div><button id="expanded" aria-label="Expanded"></button></div>' +
      '<button id="covered">Half</button><div id="mask"></div>' +
      '<section id="lines"><p id="same">Redundant white</p><p>Aligned two</p><p>Aligned three</p><p id="offset">Shifted left edge</p></section>' +
      '<div id="clipped">A label that is cut off</div><div id="ellipsis">A label with an ellipsis</div>' +
      '<div id="translucent"><div id="opaque"></div></div><div id="spill">Outside the page</div><textarea id="short" placeholder="Short"></textarea>',
    async (page, out) => {
      await page.evaluate(() => {
        document.body.onclick = () => undefined;
      });
      const kit = await measure(page, out);
      expect(kit.targets.targets.some((t) => t.element.selector === "html > body")).toBe(false);
      expect(
        kit.contrast.runs.find((r) => r.element.selector === "#short")!.element.rect.width,
      ).toBeLessThan(60);
      expect(kit.emptySpace.viewportUsedShare).toBeLessThan(0.5);
      const found = (code: string, selector: string) =>
        kit.findings.some(
          (f) => f.code === code && f.elements.some((el) => el.selector === selector),
        );
      expect(kit.targets.targets.find((t) => t.element.selector === "#tiny")).toMatchObject({
        small: true,
        element: { rect: { width: 20, height: 20 } },
        hitRect: { width: 20, height: 20 },
      });
      expect(kit.targets.targets.find((t) => t.element.selector === "#expanded")).toMatchObject({
        small: false,
        element: { rect: { width: 20, height: 20 } },
        hitRect: { width: 48, height: 48 },
      });
      for (const [code, selector] of [
        ["small-target", "#tiny"],
        ["close-targets", "#tiny"],
        ["smaller-hit-area", "#covered"],
        ["button-heights", "#tiny"],
        ["button-alignment", "#second"],
        ["multiple-primary-buttons", "#tiny"],
        ["misaligned-left-edge", "#offset"],
        ["clipped-text", "#clipped"],
        ["ellipsised-text", "#ellipsis"],
        ["redundant-fill", "#same"],
        ["concealed-effect", "#opaque"],
        ["stacked-bars", "#bar1"],
        ["bar-height", "#bar3"],
        ["partly-outside-viewport", "#spill"],
        ["page-horizontal-overflow", "#spill"],
      ])
        expect(found(code!, selector!), code + " on " + selector).toBe(true);
      expect(kit.layerOrder).toBe("chromium-paint-order");
      expect(kit.layers.find((l) => l.element.selector === "#bar1")!.order).toBeGreaterThan(
        kit.layers.find((l) => l.element.selector === "#translucent")!.order,
      );
      expect(kit.bars).toMatchObject({ occupiedHeight: 222, topCount: 3, bottomCount: 0 });
      expect(kit.emptySpace.rectangles).toHaveLength(3);
      expect(kit.emptySpace.rectangles[0]!.area).toBeGreaterThan(
        kit.emptySpace.rectangles[1]!.area,
      );
    },
  );
});

it("walks real Tab order and compares pixel-level focus indicators", async () => {
  await withPage(
    "<!doctype html><style>button{outline:none} #ring:focus-visible{outline:3px solid #068;outline-offset:2px}" +
      "#invisible{opacity:0} #off{position:fixed;left:-80px;top:200px}</style>" +
      '<button id="silent">No indicator</button><button id="ring" tabindex="1">Ring</button>' +
      '<button id="invisible">Invisible</button><button id="off">Offscreen</button>',
    async (page, out) => {
      await page.locator("#silent").focus();
      const kit = await measure(page, out);
      expect(kit.focus.order.map((s) => s.element.selector)).toEqual([
        "#ring",
        "#silent",
        "#invisible",
        "#off",
      ]);
      expect(kit.focus.order[0]).toMatchObject({ visibleIndicator: true, isFocusVisible: true });
      expect(kit.focus.order[0]!.changedPixels).toBeGreaterThan(40);
      expect(kit.focus.order[1]).toMatchObject({ visibleIndicator: false, changedPixels: 0 });
      expect(kit.focus.order[2]).toMatchObject({ invisible: true, visibleIndicator: null });
      expect(kit.focus.order[3]).toMatchObject({ offscreen: true });
      expect(await page.locator(":focus").getAttribute("id")).toBe("silent");
      for (const path of Object.values(kit.artifacts))
        expect((await NodeFSP.stat(NodePath.join(out, path))).size).toBeGreaterThan(0);
    },
  );
});

it("rejects an invalid one-off capture before it opens a browser", async () => {
  await expect(
    runWebKitCli([
      "http://localhost:1/kin",
      "--width",
      "390",
      "--theme",
      "purple",
      "--out",
      "/tmp/not-written",
    ]),
  ).rejects.toThrow("--theme light|dark");
});
