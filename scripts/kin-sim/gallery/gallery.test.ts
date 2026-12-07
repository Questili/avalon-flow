// @effect-diagnostics nodeBuiltinImport:off - builds a fixture run in a temporary folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import sharp from "sharp";
import { chromium } from "playwright-core";
import * as NodeURL from "node:url";
import { chromePath } from "../../kin-verify/web.ts";

import { brandState } from "../brand/state.ts";
import { build } from "./build.ts";
import { writeFixture } from "./fixture.ts";
import { diffPicture, planSheets, SHEET_CELLS, SHEET_WIDTH } from "./images.ts";
import { inlineJson } from "./page.ts";
import {
  type Capture,
  coverageOf,
  describeKit,
  findingsOf,
  readCatalogue,
  readManifest,
  readRun,
  scoreRun,
} from "./run.ts";
import type { CatalogueEntry } from "../types.ts";

const temp = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-gallery-"));

const entry = (id: string, screen = "Chats"): CatalogueEntry => ({
  id,
  surface: "web",
  screen,
  reach: "/chats",
  state: "empty",
  roles: ["owner"],
  source: "apps/web/src/kin/Chats.tsx:1",
  cause: "no chats",
});

const pixels = (width: number, height: number, red = 255) => {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let at = 0; at < data.length; at += 4) data[at] = red;
  return { width, height, data };
};

describe("kin-sim gallery", () => {
  it("says the kit's numbers as sentences, naming sizes 1 px apart", () => {
    const lines = describeKit({
      viewport: { width: 400, height: 800 },
      type: [13, 14, 16, 20].map((size) => ({ size, weight: 400, color: "#111", count: 2 })),
      targets: [
        { label: "New", box: [0, 0, 37, 36] },
        { label: "Send", box: [0, 0, 48, 48], hit: [0, 0, 24, 24] },
      ],
      bars: { count: 2, heightShare: 0.16 },
      emptyRects: [[0, 0, 200, 400]],
      lowContrast: 1,
    });
    assert.include(lines, "4 text sizes (13, 14, 16, 20); two are 1 px apart: 13 and 14.");
    assert.include(lines, "2 touch targets; 2 under 44 pt: New 37×36, Send 24×24.");
    assert.include(lines, "1 target answers on less than its visible size: Send.");
    assert.include(lines, "2 bars take 16% of the height.");
    assert.include(lines, "The largest empty area is 200×400, 25% of the screen.");
    assert.include(lines, "1 text has low contrast.");
  });

  it("reads findings off the numbers when the kit lists none, and keeps the kit's own when it does", () => {
    const derived = findingsOf({
      targets: [{ label: "New", box: [0, 0, 37, 36] }],
      clipped: 2,
      type: [12, 13].map((size) => ({ size, weight: 400, color: "#111", count: 1 })),
    });
    assert.deepStrictEqual(
      derived.map((one) => [one.severity, one.message]),
      [
        ["medium", "New is under 44 pt"],
        ["high", "2 texts are clipped or overflowing"],
        ["low", "Text sizes 12 and 13 are 1 px apart"],
      ],
    );
    assert.deepStrictEqual(findingsOf({ findings: [], clipped: 2 }), []);
  });

  it("finds captures by folder when a run has no manifest", () => {
    const dir = temp();
    NodeFS.mkdirSync(NodePath.join(dir, "chats.list.empty", "phone-dark-largest"), {
      recursive: true,
    });
    NodeFS.writeFileSync(
      NodePath.join(dir, "chats.list.empty", "phone-dark-largest", "shot.png"),
      "",
    );
    NodeFS.mkdirSync(NodePath.join(dir, "chats.list.empty", "notes"), { recursive: true });
    assert.deepStrictEqual(readManifest(dir).captures, [
      {
        scenario: "chats.list.empty",
        title: "Chats list empty",
        as: "owner",
        covers: [],
        surface: "phone",
        theme: "dark",
        size: "largest",
        shot: "chats.list.empty/phone-dark-largest/shot.png",
        kit: "chats.list.empty/phone-dark-largest/kit.json",
        kitSummary: { pending: true },
      },
    ]);
    assert.throws(() => readManifest(temp()), /no manifest.json/);
  });

  it("counts catalogue entries with no capture, per screen, and names covers the catalogue lacks", () => {
    const dir = temp();
    NodeFS.writeFileSync(
      NodePath.join(dir, "web.json"),
      JSON.stringify({
        entries: [
          entry("web.chats.empty"),
          entry("web.chats.many"),
          entry("web.money.empty", "Money"),
        ],
      }),
    );
    const catalogue = readCatalogue([dir]);
    const capture = {
      covers: ["web.chats.empty", "web.ghost"],
      scenario: "chats.empty",
      surface: "web",
    } as const satisfies Pick<Capture, "covers" | "scenario" | "surface">;
    const coverage = coverageOf(catalogue, [capture, capture, { ...capture, surface: "phone" }]);
    assert.deepStrictEqual(
      coverage.rows.map((row) => [row.entry.id, row.captures]),
      [
        ["web.chats.empty", 2],
        ["web.chats.many", 0],
        ["web.money.empty", 0],
      ],
    );
    assert.deepStrictEqual(coverage.screens, [
      { screen: "Chats", surface: "web", entries: 2, captured: 1 },
      { screen: "Money", surface: "web", entries: 1, captured: 0 },
    ]);
    assert.deepStrictEqual(coverage.unknownCovers, ["web.ghost"]);
  });

  it("keeps matched build receipts but treats old desktop shell metadata as unknown", () => {
    using dir = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-gallery-"));
    const branded = brandState("fixture", "web", "fixture-digest");
    const pose = {
      title: "Fixture",
      as: "teammate",
      covers: [],
      size: 1120,
      theme: "light",
      shot: "fixture/shot.png",
      kit: "fixture/kit.json",
      kitSummary: { pending: true },
    };
    NodeFS.writeFileSync(
      NodePath.join(dir.path, "manifest.json"),
      JSON.stringify({
        version: 1,
        commit: "fixture",
        capturedAt: "",
        captures: [
          { ...pose, scenario: "web", surface: "web", brand: branded },
          { ...pose, scenario: "desktop-with-web-brand", surface: "desktop", brand: branded },
          {
            ...pose,
            scenario: "desktop-with-shell-metadata",
            surface: "desktop",
            brand: { name: "Avalon Flow", build: "desktop-teammate", windowMode: "offscreen" },
          },
        ],
        failed: [],
      }),
    );
    const captures = readRun(dir.path, []).captures;
    assert.deepStrictEqual(captures.find(({ scenario }) => scenario === "web")?.brand, branded);
    assert.isTrue(
      captures.filter(({ surface }) => surface === "desktop").every(({ brand }) => !brand),
    );
  });

  it("counts changed pixels beyond rendering noise, and every pixel when sizes differ", () => {
    assert.strictEqual(diffPicture(pixels(10, 10), pixels(10, 10, 250)).share, 0);
    const half = pixels(10, 10);
    for (let at = 0; at < 50 * 4; at += 4) half.data[at] = 0;
    assert.strictEqual(diffPicture(pixels(10, 10), half).share, 0.5);
    assert.deepStrictEqual(diffPicture(pixels(10, 10), pixels(10, 20)), {
      share: 1,
      picture: null,
    });
  });

  it("keeps inlined data from closing its script element", () => {
    const text = inlineJson({ note: "</script><script>alert(1)</script> " });
    assert.notInclude(text, "</script>");
    assert.deepStrictEqual(JSON.parse(text), { note: "</script><script>alert(1)</script> " });
  });

  it("splits a screen's states into sheets of at most twelve", () => {
    const captures = Array.from({ length: 13 }, (_, at) => ({
      key: `s${at}/web-light-1440`,
      screen: "Chats",
      surface: "web",
      size: "1440",
    })) as unknown as ReadonlyArray<Capture>;
    const pictures = new Map(
      captures.map((one) => [
        one.key,
        { shot: "x.png", thumb: "x.webp", width: 1440, height: 900 },
      ]),
    );
    const sheets = planSheets(captures, pictures);
    assert.deepStrictEqual(
      sheets.map((one) => [one.sheet.file, one.captures.length]),
      [
        ["sheets/chats--web-1440-1.png", 12],
        ["sheets/chats--web-1440-2.png", 1],
      ],
    );
  });

  it("builds the gallery, the comparison and the sheets from a fixture run", async () => {
    const root = temp();
    const runA = NodePath.join(root, "a");
    const runB = NodePath.join(root, "b");
    const manifest = await writeFixture(runA, "a");
    await writeFixture(runB, "b");
    const result = await build({ runDir: runA, against: runB, sheets: true });

    const html = NodeFS.readFileSync(result.page, "utf8");
    const data = JSON.parse(
      /<script type="application\/json" id="gallery-data">(.*?)<\/script>/s.exec(html)![1]!,
    );
    assert.strictEqual(data.captures.length, manifest.captures.length);
    assert.strictEqual(data.failed.length, 3);
    assert.deepStrictEqual(
      data.coverage.rows.map((row: { entry: CatalogueEntry }) => row.entry.id),
      readCatalogue().map(({ id }) => id),
    );
    assert.isAbove(
      data.coverage.rows.filter((row: { captures: number }) => row.captures === 0).length,
      0,
    );
    for (const capture of data.captures) {
      assert.isTrue(NodeFS.existsSync(NodePath.join(runA, capture.picture.thumb)), capture.key);
      assert.isTrue(NodeFS.existsSync(NodePath.join(runA, capture.picture.shot)), capture.key);
    }
    const compared = data.captures.filter(
      (capture: { against: unknown }) => capture.against !== null,
    );
    assert.isAbove(compared.length, 0);
    assert.isBelow(compared.length, data.captures.length);
    assert.isTrue(
      data.captures.some(
        (capture: { motion: { filmstrip: Array<string> } | null }) =>
          (capture.motion?.filmstrip.length ?? 0) > 0,
      ),
    );

    assert.isAbove(result.sheets.length, 0);
    for (const sheet of result.sheets) {
      assert.isAtMost(sheet.keys.length, SHEET_CELLS);
      const meta = await sharp(NodePath.join(runA, sheet.file)).metadata();
      assert.strictEqual(meta.width, SHEET_WIDTH);
    }
    const sheeted = result.sheets.flatMap((sheet) => sheet.keys).toSorted();
    assert.deepStrictEqual(
      sheeted,
      data.captures.map((capture: { key: string }) => capture.key).toSorted(),
    );
    assert.include(
      NodeFS.readFileSync(NodePath.join(runA, "sheets", "index.md"), "utf8"),
      "## sheets/chats--web-1440.png",
    );

    const again = readRun(runA, readCatalogue([NodePath.join(runA, "catalogue")]));
    assert.strictEqual(again.commit, "fixture-a");
  });
});

it("renders a collision-free numbered layer, one highlighted box, and sortable scorecards", async () => {
  const dir = temp();
  const variants = ["web-light-1440", "web-dark-1440"] as const;
  try {
    for (const [k, variant] of variants.entries()) {
      const out = NodePath.join(dir, "dense", variant);
      NodeFS.mkdirSync(out, { recursive: true });
      await sharp({ create: { width: 1440, height: 900, channels: 3, background: "#fafafa" } })
        .png()
        .toFile(NodePath.join(out, "shot.png"));
      NodeFS.writeFileSync(
        NodePath.join(out, "kit.json"),
        JSON.stringify({
          version: 1,
          surface: "web",
          viewport: { width: 1440, height: 900 },
          findings: Array.from({ length: k === 0 ? 12 : 1 }, (_, i) => ({
            kind: i % 2 ? "no-interaction-feedback" : "row-alignment",
            severity: i % 2 ? "medium" : "high",
            message: `Control ${i + 1}`,
            boxes: [[32 + i * 2, 200 + i, 90, 28]],
          })),
        }),
      );
    }
    const built = await build({ runDir: dir });
    const scores = scoreRun(built.run.captures);
    assert.strictEqual(scores.screens, 1);
    assert.strictEqual(scores.checks.find((c) => c.key === "rows")?.captures, 2);
    assert.strictEqual(scores.checks.find((c) => c.key === "rows")?.screens, 1);
    const browser = await chromium.launch({ executablePath: chromePath() });
    try {
      for (const width of [1440, 390, 320]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const index = NodeURL.pathToFileURL(built.page).href;
        await page.goto(index + "#/s/" + encodeURIComponent("dense/web-light-1440"));
        const markers = page.locator("svg .marker rect");
        await markers.first().waitFor();
        assert.isAbove(await markers.count(), 3);
        assert.isTrue(
          await markers.evaluateAll((nodes) => {
            const boxes = nodes.map((el) => el.getBoundingClientRect());
            return boxes.every((a, i) =>
              boxes
                .slice(i + 1)
                .every(
                  (b) =>
                    a.right <= b.left ||
                    b.right <= a.left ||
                    a.top >= b.bottom ||
                    b.top >= a.bottom,
                ),
            );
          }),
        );
        await page.getByRole("button", { name: "Rows", exact: true }).click();
        assert.strictEqual(await page.locator("[data-overlay][aria-pressed=true]").count(), 1);
        const entries = page.locator("[data-finding]");
        assert.strictEqual(await entries.count(), 6);
        await entries.first().hover();
        assert.strictEqual(await page.locator("svg .o-finding").count(), 1);
        await entries.first().click();
        await page.mouse.move(0, 0);
        assert.strictEqual(await entries.first().getAttribute("aria-pressed"), "true");
        assert.strictEqual(await page.locator("svg .o-finding").count(), 1);
        await page.goto(index + "#/scores");
        await page.getByRole("heading", { name: "Scorecards", exact: true }).waitFor();
        const poses = page.locator("#page table").last().locator("tbody tr td:nth-child(2)");
        assert.strictEqual(await poses.first().innerText(), "web light 1440");
        await page.getByRole("button", { name: /Worst first/ }).click();
        assert.strictEqual(await poses.first().innerText(), "web dark 1440");
        await page.goto(index + "#/coverage");
        await page.getByRole("heading", { name: "Coverage", exact: true }).waitFor();
        const summary = await page.locator("#page .lead").first().innerText();
        assert.include(summary, built.catalogue.length.toLocaleString("en") + " catalogue entries");
        const accounting = page.locator("#page .score-table").first();
        const tierLabels = ["Catalogued", "Authored", "Executable", "Shown", "Proven"];
        assert.deepStrictEqual(
          await accounting.getByRole("columnheader").allInnerTexts(),
          width < 600
            ? ["Surface and role", "All", "Auth.", "Exec.", "Shown", "Proven"]
            : ["Product", "Surface", "Role", ...tierLabels],
        );
        for (const label of tierLabels)
          assert.strictEqual(
            await accounting.getByRole("columnheader", { name: label, exact: true }).count(),
            1,
          );
        assert.isTrue(await accounting.evaluate((node) => node.scrollWidth <= node.clientWidth));
        const proven = await accounting.locator("tbody td:last-child").allTextContents();
        assert.isNotEmpty(proven);
        assert.isTrue(proven.every((count) => count === "0"));

        await page.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});
