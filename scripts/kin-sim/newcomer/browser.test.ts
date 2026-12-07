// @effect-diagnostics nodeBuiltinImport:off -- uses a disposable browser and isolated journal directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../kin-verify/web.ts";
import { pageSurface } from "./browser.ts";
import { readLines, sessionPaths, type Truth } from "./journal.ts";
import { recorder } from "./record.ts";

it("distinguishes focus, local hover, state changes and pixel changes beyond the radius on a web page", async () => {
  const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-web-"));
  try {
    const paths = await sessionPaths(NodePath.join(parent, "worker"));
    await NodeFSP.mkdir(paths.dir);
    await NodeFSP.mkdir(paths.truthDir);
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 400, height: 240 } });
      const page = await context.newPage();
      const html = `
        <!doctype html><style>
          body { margin: 0; }
          #still { position:absolute; left:12px; top:12px; width:32px; height:24px }
          #still:focus { outline:4px solid red }
          #still:hover { background:orange }
          #check { position:absolute; left:12px; top:70px; margin:0; width:24px; height:24px; appearance:none; background:#ddd }
          #check:checked { background:black }
          #edit { position:absolute; left:120px; top:12px; width:60px; }
          #tiny, #big { position:absolute; left:12px; width:32px; height:24px; }
          #tiny { top:120px } #big { top:170px }
          .on { background:black }
          #speck { position:absolute; left:300px; top:15px; width:4px; height:4px; }
          #panel { position:absolute; left:300px; top:50px; width:75px; height:80px; }
        </style>
        <button aria-label="No-op" id="still">?</button>
        <input type="checkbox" aria-label="Set" id="check">
        <input aria-label="Edit" id="edit">
        <button id="tiny" onclick="document.querySelector('#speck').className = 'on'">Tiny</button>
        <button id="big" onclick="document.querySelector('#panel').className = 'on'">Big</button>
        <div id="speck"></div><div id="panel"></div>`;
      await page.route("http://localhost:9120/**", (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: html }),
      );
      await page.goto("http://localhost:9120/first");
      const first = page.url();
      const cdp = await context.newCDPSession(page);
      const surface = pageSurface(page, cdp, async () => ({
        consoleErrors: [],
        failedRequests: [],
        ruleHits: null,
      }));
      const capture = recorder(paths, surface);

      await capture({ command: "start", args: [] });
      await capture({ command: "hover", args: [25, 22], expect: "Only the button hovers" });
      await capture({ command: "click", args: [25, 22], expect: "Only the button focuses" });
      await capture({ command: "click", args: [24, 82], expect: "The checkbox changes state" });
      await capture({ command: "click", args: [25, 132], expect: "A tiny distant speck appears" });
      await capture({ command: "click", args: [25, 182], expect: "A distant panel appears" });
      await capture({ command: "click", args: [150, 25], expect: "Text editing takes focus" });
      const [, hover, focus, toggle, tiny, large, edit] = await readLines<Truth>(paths.truth);
      expect(hover).toMatchObject({
        changed: false,
        swallowedClick: false,
        outsidePointerChangeShare: 0,
      });
      expect(focus).toMatchObject({
        changed: false,
        swallowedClick: true,
        outsidePointerChangeShare: 0,
      });
      expect(focus?.before?.picture).not.toBe(focus?.after?.picture);
      expect(toggle).toMatchObject({
        changed: true,
        swallowedClick: false,
        target: { tag: "input" },
      });
      expect(tiny).toMatchObject({ changed: false, swallowedClick: true });
      expect(tiny?.outsidePointerChangeShare).toBeGreaterThan(0);
      expect(tiny?.outsidePointerChangeShare).toBeLessThan(0.005);
      expect(large).toMatchObject({ changed: true, swallowedClick: false });
      expect(large?.outsidePointerChangeShare).toBeGreaterThan(0.005);

      expect(edit).toMatchObject({ changed: true, swallowedClick: false });

      await page.goto("http://localhost:9120/second");
      await surface.act({ command: "reload", args: [] }, null, 1000);
      expect(page.url()).toBe("http://localhost:9120/second");
      await surface.act({ command: "open-app", args: [] }, null, 1000);
      expect(page.url()).toBe(first);
    } finally {
      await browser.close();
    }
  } finally {
    await NodeFSP.rm(parent, { recursive: true, force: true });
  }
});
