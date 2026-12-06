// @effect-diagnostics nodeBuiltinImport:off -- viewport snapshots for deterministic calibration.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";
import { expect } from "vite-plus/test";
import { hostAudit } from "../../capture/host-audit.ts";
import { ensureOutsideProtected } from "../../capture/manifest.ts";
import { chromePath } from "../../../kin-verify/web.ts";
import { compareDesign, screenDesign } from "./design.ts";
import { webDesignFrame } from "./design-web.ts";
import { runDesignReport } from "./design-run.ts";
import { browserReader } from "./dom.ts";
import { typography } from "./type.ts";

export async function calibratePaintedLayout() {
  const browser = await chromium.launch({ executablePath: chromePath() });
  const art = process.env.KIN_SIM_CALIBRATION_ART;
  const audit = art ? await hostAudit() : undefined;
  const rows: Array<{ case: number; check: string; expected: boolean; found: boolean }> = [];
  try {
    if (art) await NodeFSP.mkdir(await ensureOutsideProtected(art), { recursive: true });
    const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
    const capture = async (body: string, dark = false, picture?: string) => {
      await page.setContent(`<html class="${dark ? "dark" : ""}"><style>
        :root{--spacing:4px;--radius:8px;--shadow-card:0 1px 2px #0003;--text-base:16px;--text-title:32px;--foreground:#202024;--background:#fff;--color-placeholder:#ccc;
          --destructive:#c31c1c;--primary:#1245c1;color:#202024;background:#fff;}
        .dark{color:#ededf2;background:#151519;}
        button{color:#202024;background:#fff;border:0;font:16px sans-serif}
        .names{margin:0;padding:0;list-style:none}.names button{display:block;text-align:left;}
        .names span{display:block;width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
        #explanation{color:var(--ink);opacity:1;}
      </style><body>${body}</body></html>`);
      const reader = await page.evaluateHandle(browserReader);
      try {
        const screen = await page.evaluate((r) => r.screen(), reader);
        if (picture && audit && art) {
          const shot = await page.screenshot({ scale: "css" });
          await audit(shot);
          await NodeFSP.writeFile(NodePath.join(art, picture), shot, { flag: "wx" });
        }
        return await webDesignFrame(page, screen, typography(screen, null));
      } finally {
        await reader.dispose();
      }
    };
    const check = (i: number, name: string, expected: boolean, got: readonly string[]) => {
      rows.push({ case: i, check: name, expected, found: got.includes(name) });
      expect(got.includes(name), `${i}: ${name}; found ${got.join(", ")}`).toBe(expected);
    };
    for (let i = 0; i < 10; i++) {
      for (const bad of [false, true]) {
        const suffix = String(i + 1);
        const nameA = `Emergency maintenance contract ${suffix} for Cedar Lane`;
        const nameB = bad
          ? `Emergency maintenance contract ${suffix} for Task Lane`
          : `Pool repairs contract ${suffix} for Task Lane`;
        const body = `
          <h1>Case ${suffix}: ${bad ? "positive" : "negative"}</h1>
          <p style="width:${bad ? 900 : 350}px">The winter schedule calls for morning check ins with the regional teams before the new project starts, regardless of who is assigned.</p>
          <ul class="names"><li><button><span>${nameA}</span></button></li><li><button><span>${nameB}</span></button></li></ul>
          <button style="background:var(--destructive)">${bad ? "Review order" : "Delete order"}</button>
          <button disabled aria-describedby="explanation">Send</button>
          <p id="explanation" style="--ink:${bad ? "#a0a0a0" : "#202024"}">Waiting for approval to send.</p>
          <button style="min-height:72px;border-radius:${bad ? 13 + i * 2 : 8}px; padding:${bad ? 5 + i * 2 : 8}px;
            box-shadow:${bad ? "0 12px 14px #0006" : "var(--shadow-card)"}; color:${bad ? "#7e1d7e" : "#202024"};">
            <svg width="${bad ? 21 : 20}" height="${bad ? 21 : 20}" viewBox="0 0 24 24" stroke="#202024" stroke-width="${bad ? 3 : 2}"><path d="M3 12H21"/></svg>
            Confirm
          </button>
          <p style="font-size:${bad ? 27 : 16}px;color:#202024">Scale example</p>
          <div data-slot="skeleton" data-design-key="load" style="width:100px;height:24px;background:#ccc"></div>
          <button id="dock" style="position:fixed;bottom:0;left:20px;height:36px">Continue</button>`;
        const before = await capture(
          body,
          false,
          i === 0 ? `fixture-${bad ? "positive" : "negative"}.png` : undefined,
        );
        const got = screenDesign({
          ...before,
          safe: bad ? [0, 0, 960, 614] : [0, 0, 960, 640],
          ...(bad ? { keyboard: [0, 595, 960, 45] as const } : {}),
        }).findings.map((finding) => finding.kind);
        for (const name of [
          "body-line-length",
          "truncation-collision",
          "semantic-colour",
          "disabled-explanation-legibility",
          "off-scale-spacing",
          "off-scale-radius",
          "off-scale-palette",
          "off-scale-elevation",
          "off-scale-type",
          "off-scale-icon-size",
          "off-scale-icon-stroke",
          "safe-area-intersection",
          "keyboard-obscured-control",
        ])
          check(i, name, bad, got);

        const ready = await capture(
          body
            .replace('data-slot="skeleton" data-design-key="load"', 'data-design-key="ready"')
            .replace(
              "width:100px;height:24px;background:#ccc",
              `margin-left:${bad ? 26 + i : 0}px;width:100px;height:24px;background:#ccc`,
            ),
          false,
          i === 0 && bad ? "fixture-ready.png" : undefined,
        );
        if (i === 0 && bad && art) {
          const root = NodePath.join(art, "overlay-input");
          for (const [name, captureFrame, image] of [
            ["loading", before, "fixture-positive.png"],
            ["ready", ready, "fixture-ready.png"],
          ] as const) {
            const dir = NodePath.join(root, name);
            await NodeFSP.mkdir(dir, { recursive: true });
            await NodeFSP.copyFile(NodePath.join(art, image), NodePath.join(dir, "shot.png"));
            await NodeFSP.writeFile(
              NodePath.join(dir, "kit.json"),
              JSON.stringify({ design: captureFrame }),
              { flag: "wx" },
            );
          }
          await runDesignReport(
            root,
            NodePath.join(art, "overlay-proof"),
            {
              skeleton: [
                {
                  id: "calibration",
                  before: "loading",
                  after: "ready",
                  regions: [{ before: "load", after: "ready" }],
                },
              ],
            },
            true,
          );
        }
        check(
          i,
          "skeleton-layout-mismatch",
          bad,
          compareDesign("skeleton", before, ready, [
            { before: "load", after: "ready" },
          ]).findings.map((f) => f.kind),
        );

        const dark = await capture(
          body
            .replace("background:#ccc", `background:#ccc;margin-left:${bad ? 10 + i : 0}px`)
            .replace(/--ink:#[\da-f]+/, bad ? "--ink:#252529" : "--ink:#f3f3f3"),
          true,
        );
        const theme = compareDesign("theme", before, dark, [{ before: "load", after: "load" }]);
        check(
          i,
          "theme-layout-shift",
          bad,
          theme.findings.map((f) => f.kind),
        );

        const larger = await capture(
          body
            .replace(
              'style="--ink:',
              `style="width:${bad ? 85 : 350}px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;--ink:`,
            )
            .replace("<h1>", "<style>html{font-size:150%}</style><h1>"),
        );
        expect(larger.fontScale).toBe(1.5);
        check(
          i,
          "text-size-layout-break",
          bad,
          compareDesign("text-size", before, larger).findings.map((f) => f.kind),
        );
      }
    }
    if (art)
      await NodeFSP.writeFile(
        NodePath.join(art, "fixture-verdicts.tsv"),
        "case\tcheck\texpected\tfound\n" +
          rows.map((r) => [r.case, r.check, r.expected, r.found].join("\t")).join("\n") +
          "\n",
        { flag: "wx" },
      );
  } finally {
    await browser.close();
  }
}
