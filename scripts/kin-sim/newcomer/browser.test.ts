// oxlint-disable effecttsgo/node-builtin-import -- uses a disposable browser and isolated journal directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../kin-verify/web.ts";
import { pageSurface } from "./browser.ts";
import { readLines, sessionPaths, type Truth } from "./journal.ts";
import { recorder } from "./record.ts";
import { needs } from "../kit/needs.ts";

it("classifies responded, decoration-only, nothing, and slow delayed responses honestly on a web page", async (ctx) => {
  needs(ctx, "chrome");
  const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-web-"));
  try {
    const paths = await sessionPaths(NodePath.join(parent, "worker"));
    await NodeFSP.mkdir(paths.dir);
    await NodeFSP.mkdir(paths.truthDir);
    const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 400, height: 300 } });
      const page = await context.newPage();
      const html = `
        <!doctype html><style>
          body { margin: 0; font-family: sans-serif; }
          #still { position:absolute; left:12px; top:12px; width:160px; height:32px }
          #still:focus { outline:4px solid red }
          #still:hover { background:orange }
          #dead { position:absolute; left:12px; top:56px; width:120px; height:28px; opacity:0.5; background:#ccc; color:#555; user-select:none }
          #check { position:absolute; left:12px; top:96px; margin:0; width:24px; height:24px; appearance:none; background:#ddd }
          #check:checked { background:black }
          #edit { position:absolute; left:200px; top:12px; width:100px; }
          #tiny, #slow { position:absolute; left:12px; width:100px; height:28px; }
          #tiny { top:136px } #slow { top:176px }
          .on { background:black }
          #speck { position:absolute; left:300px; top:15px; width:4px; height:4px; }
          #toast { position:absolute; left:200px; top:176px; }
        </style>
        <button aria-label="No-op" id="still">Wide focus-only button</button>
        <div role="button" aria-disabled="true" id="dead">Disabled-looking</div>
        <input type="checkbox" aria-label="Set" id="check">
        <input aria-label="Edit" id="edit">
        <button id="tiny" onclick="document.querySelector('#speck').className = 'on'">Tiny</button>
        <button id="slow" onclick="setTimeout(() => { const t = document.createElement('div'); t.setAttribute('role', 'status'); t.textContent = 'Saved'; document.querySelector('#toast').appendChild(t); }, 550)">Slow save</button>
        <div id="speck"></div><div id="toast"></div>`;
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
      await capture({
        command: "click",
        args: [60, 70],
        expect: "Disabled-looking control does nothing",
      });
      await capture({ command: "hover", args: [60, 28], expect: "Only the wide button hovers" });
      await capture({ command: "click", args: [60, 28], expect: "Only the wide button focuses" });
      await capture({ command: "click", args: [24, 108], expect: "The checkbox changes state" });
      await capture({ command: "click", args: [50, 150], expect: "A small visual badge appears" });
      await capture({
        command: "click",
        args: [50, 190],
        expect: "A slow toast arrives after a delay",
      });
      await capture({ command: "click", args: [240, 22], expect: "Text editing takes focus" });
      const [, dead, hover, focus, toggle, tiny, slow, edit] = await readLines<Truth>(paths.truth);
      expect(hover).toMatchObject({
        outcome: "decoration-only",
        changed: false,
        swallowedClick: false,
        outsidePointerChangeShare: 0,
      });
      expect(focus).toMatchObject({
        outcome: "decoration-only",
        changed: false,
        swallowedClick: true,
        outsidePointerChangeShare: 0,
      });
      expect(focus?.before?.picture).not.toBe(focus?.after?.picture);
      expect(dead).toMatchObject({
        outcome: "nothing",
        changed: false,
        swallowedClick: true,
        pixelChangeShare: 0,
      });
      expect(toggle).toMatchObject({
        outcome: "responded",
        changed: true,
        swallowedClick: false,
        target: { tag: "input" },
      });
      expect(tiny).toMatchObject({
        outcome: "responded",
        changed: true,
        swallowedClick: false,
      });
      expect(slow).toMatchObject({
        outcome: "responded",
        changed: true,
        swallowedClick: false,
      });
      expect(slow?.firstChangeMs).toBeGreaterThanOrEqual(450);
      expect(edit).toMatchObject({
        outcome: "responded",
        changed: true,
        swallowedClick: false,
      });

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
