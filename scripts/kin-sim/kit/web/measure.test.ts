// @effect-diagnostics nodeBuiltinImport:off - scopes browser artifacts to a temporary directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium, type Page } from "playwright-core";
import { expect, it } from "vite-plus/test";
import { chromePath } from "../../../kin-verify/web.ts";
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
    "<style>body { background: white; color: black; } #image { background: linear-gradient(to right,#fff 50%,#000 50%); }</style>" +
      '<p id="small" style="font-size:11px;color:#aaa">Small and faint</p>' +
      '<p id="near" style="font-size:12px">Nearby size</p>' +
      '<p id="image">A line wide enough for half of it to overlap the black background on the right</p>' +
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
