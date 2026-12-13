// oxlint-disable effecttsgo/node-builtin-import -- scopes browser artifacts to a temporary directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium, type Page } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../../kin-verify/web.ts";
import { runWebKitCli } from "./cli.ts";
import { measure } from "./measure.ts";
import { needs } from "../needs.ts";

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

it("counts visible text and distinguishes CSS contrast from the background under an image", async (ctx) => {
  needs(ctx, "chrome");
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

it("measures clipped, small, offset, and fully painted-over regions in a fixture", async (ctx) => {
  needs(ctx, "chrome");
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

it("walks real Tab order and compares pixel-level focus indicators", async (ctx) => {
  needs(ctx, "chrome");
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

it("stops the Tab walk at a navigation and reports where the document went", async (ctx) => {
  needs(ctx, "chrome");
  const server = NodeHttp.createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      request.url === "/next"
        ? "<!doctype html><p>Next document</p>"
        : "<!doctype html><style>a{display:inline-block;padding:8px}</style>" +
            '<a id="leave" href="/next">Leave</a>' +
            '<script>document.getElementById("leave").addEventListener("focus", () => location.assign("/next"), { once: true })</script>',
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const out = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "kin-web-kit-"));
  const browser = await chromium.launch({ executablePath: chromePath() });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const { port } = server.address() as NodeNet.AddressInfo;
    await page.goto(`http://127.0.0.1:${port}/`);
    const kit = await measure(page, out);
    expect(kit.focus.end).toBe("navigated");
    expect(kit.focus.navigatedTo).toContain("/next");
    expect(kit.findings.find(({ code }) => code === "focus-navigated")?.detail).toContain("/next");
    for (const path of Object.values(kit.artifacts))
      expect((await NodeFSP.stat(NodePath.join(out, path))).size).toBeGreaterThan(0);
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.close(() => done()));
    await NodeFSP.rm(out, { recursive: true, force: true });
  }
});

it("keeps a page-level finding when a Tab stop leaves the document", async (ctx) => {
  needs(ctx, "chrome");
  await withPage(
    '<button id="leave" onfocus="location.href=\'about:blank\'">Leave</button><button id="first">First</button>',
    async (page, out) => {
      const kit = await measure(page, out);
      expect(kit.findings.find(({ code }) => code === "focus-navigated")?.elements).toEqual([]);
      const file = JSON.parse(
        await NodeFSP.readFile(NodePath.join(out, "kit.json"), "utf8"),
      ) as import("./review.ts").ReviewedKit;
      const navigated = file.findings?.find((f) => f.kind === "focus-navigated");
      expect(navigated?.message).toMatch(/^Page: .*about:blank/);
      expect(navigated?.boxes).toEqual([]);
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

it("measures named rows, token scale, interaction states, opacity, stacking and visible size", async (ctx) => {
  needs(ctx, "chrome");
  await withPage(
    `<!doctype html><style>
  body{margin:0;background:#fff;color:#111;font:16px sans-serif}
  h1,h2,h3{margin:0}
  .row{display:flex;gap:4px;align-items:center;margin:4px;height:45px}
  button{box-sizing:border-box;width:70px;height:30px;outline:none;border:0;background:#ddd}
  #silent{height:22px;transform:translateY(7px)}
  #good:hover{background:#aaf} #good:active{scale:.9}
  #good:focus-visible,#hover-only:focus-visible{outline:2px solid blue}
  #title{font-size:16px} #broken{font-size:17px} #sound{font-size:14px}
  #zoom{font-size:14px;height:30px} #large-input{font-size:16px;height:30px}
  #round{height:40px;border-radius:12px;background:yellow}
  #round-wrap{height:40px;background:green}
  #bare{border-radius:12px;background:yellow;margin:4px;height:40px}
  #scroll{position:relative;height:140px;overflow:auto}
  #scroll article{height:280px}
  #solid,#glass{position:sticky;bottom:0;height:24px;background:#eee}
  #glass{background:#eee8;backdrop-filter:blur(4px)}
  #stack{display:grid;justify-items:center;margin-top:6px} #wide{width:130px}
</style>
<main>
 <div class="row" aria-label="Shortcuts"><button id="good">With response</button><button id="silent" data-long-press>Quiet action</button></div>
 <div class="row" aria-label="Header row"><h1 id="title">Title</h1><button aria-label="Menu" style="height:40px"><svg aria-hidden="true" width="12" height="12"></svg></button></div>
 <h2 id="broken">Oversized subheading</h2><h3 id="sound">Smaller third heading</h3>
 <input aria-label="Short field" id="zoom"><input aria-label="Large field" id="large-input">
 <p style="font-size:10px"><span data-slot="badge">8</span> <span>Footnote</span></p>
 <div class="row"><button data-variant="destructive">Delete</button><button data-variant="default">Confirm</button><button>Cancel</button></div>
 <div id="stack"><button data-variant="default" id="wide" disabled>Save</button><button>Dismiss</button></div>
 <div aria-label="Transparent tint" style="background:#fff8;height:6px"></div><div id="round-wrap"><div id="round" aria-label="Rounded panel"></div></div><div id="bare" aria-label="Rounded direct"></div>
 <div id="scroll"><article>Long content</article><footer id="solid" aria-label="Solid bar">Solid</footer></div>
 <footer id="glass" aria-label="Glass bar">Glass</footer><button id="hover-only" data-variant="default">Only focus</button>
</main>`,
    async (page, out) => {
      await page.locator("#scroll").evaluate((el) => {
        el.scrollTop = 180;
      });
      const kit = await measure(page, out);
      const file = JSON.parse(
        await NodeFSP.readFile(NodePath.join(out, "kit.json"), "utf8"),
      ) as import("./review.ts").ReviewedKit;
      const report = file.review!;
      const flags = (kind: string) =>
        file.findings!.filter((f) => f.kind === kind).map((f) => f.message);
      expect(report.rows.find((r) => r.parent.name === "Shortcuts")).toMatchObject({
        verdict: "off by 7 px",
        heightSpread: 8,
      });
      expect(report.rows.some((r) => r.alignedBy === "centre")).toBe(true);
      expect(flags("row-optical-height").join()).toContain("“Menu” button");
      expect(flags("near-type-sizes").join()).toContain("16 and 17");
      expect(flags("off-type-scale").join()).toContain("17 px");
      expect(flags("heading-hierarchy")).toHaveLength(1);
      expect(flags("mobile-input-zoom")).toEqual([expect.stringContaining("“Short field” input")]);
      expect(report.feedback.find((f) => f.element.name === "With response")).toMatchObject({
        hover: "colour only",
        pressed: "scale or motion",
        focusVisible: "colour only",
      });
      expect(flags("no-interaction-feedback").join()).toContain("“Quiet action” button");
      expect(flags("no-long-press-feedback")).toEqual([expect.stringContaining("Quiet action")]);
      expect(flags("no-press-feedback")).toContainEqual(expect.stringContaining("Only focus"));
      expect(flags("no-press-feedback").join()).not.toContain("With response");
      expect(flags("redundant-fill").join()).not.toContain("Transparent tint");
      expect(report.groups.find((g) => g.members[0]?.name === "Save")?.primaryOrder).toBe("first");
      expect(flags("square-corner-fill")).toEqual([expect.stringContaining("Rounded panel")]);
      expect(flags("opaque-scroll-fill")).toEqual([expect.stringContaining("Solid bar")]);
      expect(flags("group-destructive-gap")).toEqual([expect.stringContaining("only 4 px")]);
      expect(flags("group-stack-widths").join()).toContain("60 px");
      expect(flags("group-multiple-primaries")).toHaveLength(1);
      expect(flags("small-icon").join()).toContain("12×12");
      expect(flags("small-badge").join()).toContain("“8”");
      expect(flags("small-visible-text").join()).toContain("“Footnote”");
      expect(flags("small-visible-control")).toEqual([expect.stringContaining("Quiet action")]);
      expect(file.scorecard?.groups.high).toBe(1);
      expect(kit.reviewFindings.length).toBeGreaterThan(10);
    },
  );
});

it("does not score the blurred page behind the front modal as active controls", async (ctx) => {
  needs(ctx, "chrome");
  await withPage(
    '<button style="height:19px">Behind</button><div role="dialog" data-slot="dialog-popup" aria-label="Rename">' +
      '<h1>Rename</h1><button>Cancel</button><button disabled data-variant="default">Save</button></div>',
    async (page, out) => {
      const kit = await measure(page, out);
      expect(kit.review.feedback.map((f) => f.element.name)).toEqual(["Cancel"]);
      const file = JSON.parse(
        await NodeFSP.readFile(NodePath.join(out, "kit.json"), "utf8"),
      ) as import("./review.ts").ReviewedKit;
      expect(file.targets?.map((t) => t.label)).toEqual(["Cancel"]);
      expect(file.findings?.some((f) => f.message.includes("Behind"))).toBe(false);
      expect(kit.review.groups).toEqual([
        expect.objectContaining({ primaryOrder: "last", axis: "horizontal" }),
      ]);
    },
  );
});

it("ranks the heading above a larger area of body copy", async (ctx) => {
  needs(ctx, "chrome");
  await withPage(
    '<h1 style="font:700 24px sans-serif">Tasks</h1><p style="font:400 14px sans-serif">' +
      "A much longer passage fills more area than the heading. ".repeat(12) +
      "</p>",
    async (page, out) => {
      expect((await measure(page, out)).hierarchy[0]?.element.text).toBe("Tasks");
    },
  );
});

it("uses a coarse pointer for the narrow capture pose, not just touch events", async (ctx) => {
  needs(ctx, "chrome");
  const { webPoseDevice } = await import("./pose.ts");
  expect(webPoseDevice(390)).toMatchObject({ isMobile: true, hasTouch: true });
  const browser = await chromium.launch({ executablePath: chromePath() });
  try {
    const context = await browser.newContext({
      ...webPoseDevice(390),
      viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();
    await page.setContent('<meta name="viewport" content="width=device-width"><div>Test</div>');
    expect(
      await page.evaluate(() => [matchMedia("(pointer: coarse)").matches, innerWidth]),
    ).toEqual([true, 390]);
  } finally {
    await browser.close();
  }
});
