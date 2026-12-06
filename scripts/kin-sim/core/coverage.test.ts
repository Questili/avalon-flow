// @effect-diagnostics nodeBuiltinImport:off -- constructs local capture artifacts for the accounting gate.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { PNG } from "pngjs";
import { expect, it } from "vite-plus/test";
import { coverage, provenDesktopClaims, provenWebClaims } from "./coverage.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { brandState } from "../brand/state.ts";
import { capturePath, writeJson } from "../capture/manifest.ts";
import { desktopSizes } from "../capture/desktop-display.ts";
import { webSizes } from "../capture/web.ts";
import type { CaptureEntry, CaptureManifest, CatalogueEntry } from "../types.ts";

it.each(["web", "desktop"] as const)(
  "requires four measured %s poses from the same branded scenario and role",
  async (surface) => {
    const sizes = surface === "web" ? webSizes : desktopSizes;
    const prove = surface === "web" ? provenWebClaims : provenDesktopClaims;
    const id = "web.truth.differential";
    const entry = {
      id,
      surface,
      roles: ["owner", "lead"],
      screen: "Truth",
      reach: "",
      state: "fixture",
      source: "",
      cause: "",
    } satisfies CatalogueEntry;
    const commit = "a".repeat(40);
    await using temp = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "coverage-gate-"),
    );
    const captures: CaptureEntry[] = [];
    for (const theme of ["light", "dark"] as const)
      for (const { width, height } of sizes) {
        const item = {
          scenario: "fixture",
          title: "",
          surface,
          as: "owner",
          theme,
          size: width,
          covers: [id],
        } as const;
        const path = capturePath(item);
        const shot = `${path}/shot.png`;
        const kit = `${path}/kit.json`;
        await NodeFSP.mkdir(NodePath.join(temp.path, path), { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(temp.path, shot),
          PNG.sync.write(new PNG({ width, height })),
        );
        await writeJson(NodePath.join(temp.path, kit), {
          version: 1,
          surface,
          viewport: { width, height },
          ...(surface === "desktop"
            ? { window: { width, height }, nativeFrame: { width, height } }
            : {}),
          targets: [],
          findings: [],
          designChecks: { version: 1, findings: [] },
        });
        captures.push({
          ...item,
          commit,
          kitSummary: {},
          shot,
          kit,
          status: "accepted",
          hostNameAudit: "passed",
          witness: ["Exhibited state"],
          witnessControls: { base: "rejected", unbranded: "rejected" },
          brand: brandState(commit, surface, "b".repeat(64)),
        });
      }

    const measure = async (
      captures: readonly CaptureEntry[],
      failed: CaptureManifest["failed"] = [],
    ) => [
      ...(await prove([entry], {
        dir: temp.path,
        manifest: { version: 1, commit, capturedAt: "", captures, failed },
      })),
    ];

    expect(await measure(captures)).toEqual([id + "\0owner"]);
    for (const patch of [
      { as: "lead" },
      { scenario: "other" },
      { commit: "c".repeat(40) },
      { brand: brandState(commit, surface) },
      { brand: brandState(commit, surface, "c".repeat(64)) },
      { witness: [] },
      { publicWeb: true },
      { expectedRules: ["shaping"], ruleHits: {} },
      { kit: "absent.json" },
      { shot: "absent.png" },
    ] as const)
      expect(
        await measure([{ ...captures[0]!, ...patch }, ...captures.slice(1)]),
        Object.keys(patch).join(),
      ).toEqual([]);
    const { witnessControls: _, ...legacy } = captures[0]!;
    expect(await measure([legacy, ...captures.slice(1)])).toEqual([]);
    if (surface === "desktop") {
      const { hostNameAudit: _, ...unaudited } = captures[0]!;
      expect(await measure([unaudited, ...captures.slice(1)])).toEqual([]);
      expect(
        await measure([
          { ...captures[0]!, brand: brandState(commit, "web", "b".repeat(64)) },
          ...captures.slice(1),
        ]),
      ).toEqual([]);
    }
    expect(await measure(captures.slice(1))).toEqual([]);
    expect(await measure([...captures, captures[0]!])).toEqual([]);
    expect(
      await measure(captures, [{ ...captures[0]!, status: "unproven", error: "weak" }]),
    ).toEqual([]);
    await writeJson(NodePath.join(temp.path, captures[0]!.kit), {
      version: 1,
      surface,
      viewport: { width: 1440, height: 900 },
      targets: [],
      findings: [],
    });
    expect(await measure(captures)).toEqual([]);
    await writeJson(NodePath.join(temp.path, captures[0]!.kit), {
      version: 1,
      surface,
      pending: true,
    });
    expect(await measure(captures)).toEqual([]);
  },
);

it("counts native phone recipes, not prose directions without a native route", async () => {
  const inventory = new Map(readCatalogue().map((entry) => [entry.id, entry]));
  const ids = [
    "phone.agent-face.landing",
    "phone.chat.card.host-trouble.busy",
    "phone.agent-face.failed",
  ];
  const { rows } = await coverage(ids.map((id) => inventory.get(id)!));
  expect(
    rows
      .filter(({ role }) => role === "owner")
      .map(({ entry, authored, executable }) => [entry.id, authored, executable]),
  ).toEqual([
    [ids[0], false, false],
    [ids[1], true, false],
    [ids[2], true, true],
  ]);
});
