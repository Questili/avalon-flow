// oxlint-disable effecttsgo/node-builtin-import -- fixtures for the isolated builder and screenshot audit.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { ROOT } from "../../kin-verify/instance.ts";
import { chromePath } from "../../kin-verify/web.ts";
import { brandCacheKey, digestBranding } from "./copy.ts";
import { checkBrandLeaks } from "./leaks.ts";
import { upstreamWordmark } from "./marks.ts";
import { brandState, sameBrand } from "./state.ts";
import { needs } from "../kit/needs.ts";

it("fingerprints additions and byte changes in branding inputs", () => {
  using directory = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "kin-brand-test-"));
  const rules = NodePath.join(directory.path, "rules.yaml");
  NodeFS.writeFileSync(rules, "rule a");
  const before = digestBranding(directory.path);
  NodeFS.writeFileSync(rules, "rule b");
  const revised = digestBranding(directory.path);
  expect(revised).not.toBe(before);
  NodeFS.mkdirSync(NodePath.join(directory.path, "assets"));
  NodeFS.writeFileSync(NodePath.join(directory.path, "assets", "logo.svg"), "mark");
  expect(digestBranding(directory.path)).not.toBe(revised);
  expect(brandCacheKey(brandState("commit", "web", before))).not.toBe(
    brandCacheKey(brandState("commit", "web", revised)),
  );
  expect(brandCacheKey(brandState("commit", "web", before))).not.toBe(
    brandCacheKey(brandState("next", "web", before)),
  );
});

it("records host build scopes separately from full-brand native scopes", () => {
  expect(brandState("commit", "web", "digest")).toMatchObject({
    variant: "avalon-flow",
    sourceCommit: "commit",
    scopes: ["web", "host"],
    switches: { VITE_KIN_WEB_ONLY: "1" },
  });
  expect(brandState("commit", "desktop", "digest").scopes).toEqual(["full"]);
  expect(brandState("commit", "phone", "digest").switches).toEqual({ EXPO_PUBLIC_KIN_ONLY: "1" });
  expect(brandState("commit", "web")).toMatchObject({
    variant: "unbranded",
    scopes: [],
    switches: { VITE_KIN_WEB_ONLY: "0" },
  });
});

it("does not credit a recorded capture to another build or an unrecorded brand", () => {
  const branded = brandState("commit", "web", "digest");
  expect(sameBrand(branded, brandState("commit", "web", "digest"))).toBe(true);
  expect(sameBrand(branded, brandState("commit", "web", "other-digest"))).toBe(false);
  expect(sameBrand(branded, brandState("other-commit", "web", "digest"))).toBe(false);
  expect(sameBrand(branded, brandState("commit", "web"))).toBe(false);
  expect(sameBrand(branded, undefined)).toBe(false);
});

it("finds visual and accessible upstream signals without treating hidden markup or the replacement logo as evidence", async (ctx) => {
  needs(ctx, "chrome");
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
    const { viewBox, d } = upstreamWordmark();
    const icon = (file: string) =>
      NodeFS.readFileSync(NodePath.join(ROOT, file)).toString("base64");
    await page.setContent(`
      <title>T3 Code test</title>
      <div id="copy">Visit app.t3.codes</div>
      <button id="accessible" aria-label="Open T3 Code">Open</button>
      <p hidden>T3 Code hidden</p>
      <p id="offscreen" style="position:absolute;left:800px">T3 Code offscreen</p>
      <div style="position:relative"><span id="covered">T3 Code covered</span>
        <div style="position:absolute;inset:0;background:white"></div></div>
      <svg width="64" height="38.62" id="upstream-mark" viewBox="${viewBox}"><path d="${d}"/></svg>
      <svg width="64" height="38.62" id="invisible-mark" style="visibility:hidden" viewBox="${viewBox}"><path d="${d}"/></svg>
      <img id="upstream-icon" width="64" height="64" src="data:image/png;base64,${icon("apps/web/public/icon-192x192.png")}">
      <img id="avalon-icon" width="64" height="64" src="data:image/png;base64,${icon("branding/assets/apps/web/public/icon-192x192.png")}">
    `);
    const result = await checkBrandLeaks(page, await page.screenshot());
    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "title", text: "T3 Code" }),
        expect.objectContaining({ kind: "dom", text: "app.t3.codes", element: "div#copy" }),
        expect.objectContaining({
          kind: "accessibility",
          text: "T3 Code",
          element: "button#accessible",
        }),
        expect.objectContaining({ kind: "image", element: "svg#upstream-mark" }),
        expect.objectContaining({ kind: "image", element: "img#upstream-icon" }),
      ]),
    );
    expect(result.findings.map(({ element }) => element).join(" ")).not.toMatch(
      /hidden|offscreen|covered|invisible-mark|avalon-icon/,
    );
    await page.setContent("<title>Avalon Flow</title><h1>Avalon Flow</h1>");
    expect((await checkBrandLeaks(page, await page.screenshot())).findings).toEqual([]);
  } finally {
    await browser.close();
  }
});

it("finds text only in canvas and raster pixels, but not in the clean DOM or image", async (ctx) => {
  needs(ctx, "chrome");
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 650, height: 280 } });
    await page.setContent(
      '<title>Avalon Flow</title><canvas width="620" height="100"></canvas><img alt="">',
    );
    const draw = (leak: boolean) =>
      page.evaluate(async (upstream) => {
        const canvas = document.querySelector("canvas")!;
        const image = document.querySelector("img")!;
        const ctx = canvas.getContext("2d")!;
        ctx.clearRect(0, 0, 620, 100);
        ctx.font = "bold 52px Arial";
        ctx.fillText(upstream ? "Visit app.t3.codes" : "Visit Avalon Flow", 12, 76);
        image.src = canvas.toDataURL();
        await image.decode();
        ctx.clearRect(0, 0, 620, 100);
        ctx.fillText(upstream ? "Launch T3 Code" : "Launch Avalon Flow", 12, 76);
      }, leak);
    await draw(true);
    const result = await checkBrandLeaks(page, await page.screenshot());
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: "ocr", text: "T3 Code" }),
      expect.objectContaining({ kind: "ocr", text: "app.t3.codes" }),
    ]);
    await draw(false);
    expect((await checkBrandLeaks(page, await page.screenshot())).findings).toEqual([]);
  } finally {
    await browser.close();
  }
});

it("finds an upstream link behind a neutral label and never stores query or fragment", async (ctx) => {
  needs(ctx, "chrome");
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <a href="https://github.com/pingdotgg/t3code/blob/main/docs/user/help.md?ignored=private#token">
        More info
      </a>
      <a href="https://app.avalonflow.app">Avalon Flow</a>
    `);
    const result = await checkBrandLeaks(page, await page.screenshot());
    expect(result.findings).toEqual([
      expect.objectContaining({
        kind: "link",
        text: "https://github.com/pingdotgg/t3code/blob/main/docs/user/help.md",
      }),
    ]);
  } finally {
    await browser.close();
  }
});
