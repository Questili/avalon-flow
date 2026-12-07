// @effect-diagnostics nodeBuiltinImport:off -- constructs local capture artifacts for the accounting gate.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { PNG } from "pngjs";
import { expect, it } from "vite-plus/test";
import { coverage, provenDesktopClaims, provenPhoneClaims, provenWebClaims } from "./coverage.ts";
import { brandedIPhone } from "../phone/build.ts";
import type { LoadedEntry } from "../catalogue/index.ts";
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
    if (surface === "web") {
      const run = (poses: readonly CaptureEntry[]) =>
        coverage([entry], {
          dir: temp.path,
          manifest: { version: 1, commit, capturedAt: "", captures: poses, failed: [] },
        });
      const ordinary = captures.map((item): CaptureEntry => ({
        ...item,
        status: "shown",
        witnessControls: {
          kind: "ordinary-state",
          unbranded: "rejected",
          contrast: "not-applicable",
          contrastReason: "No contrast declared",
        },
      }));
      for (const poses of [ordinary, ordinary.slice(0, 1)]) {
        const { rows } = await run(poses);
        expect(rows[0]).toMatchObject({ shown: true, proven: false });
      }
      const sameWitness = ordinary.map((item): CaptureEntry => ({
        ...item,
        witnessControls: {
          kind: "ordinary-state",
          unbranded: "rejected",
          contrast: "accepted",
          nonSpecific: true,
        },
      }));
      expect((await run(sameWitness)).rows[0]).toMatchObject({ shown: true, proven: false });
      const contrast = ordinary.map((item): CaptureEntry => ({
        ...item,
        status: "accepted",
        witnessControls: { kind: "ordinary-state", unbranded: "rejected", contrast: "rejected" },
      }));
      expect((await run(contrast)).rows[0]).toMatchObject({ shown: false, proven: true });
      expect((await run(contrast.slice(1))).rows[0]).toMatchObject({ shown: false, proven: false });
      expect(await measure(sameWitness.map((item) => ({ ...item, status: "accepted" })))).toEqual(
        [],
      );
    }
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
  const mk = (id: string) => ({
    id,
    surface: "phone" as const,
    screen: "Fixture",
    reach: "Fixture",
    state: "ready",
    roles: ["owner" as const],
    source: "fixture",
    cause: "fixture",
  });
  const ids = ["phone.fixture.none", "phone.fixture.prose", "phone.fixture.native"];
  const { rows } = await coverage(ids.map(mk), undefined, {
    scenarios: [
      {
        path: "prose.ts",
        scenario: {
          id: "fixture.prose",
          title: "Prose",
          covers: [ids[1]!],
          as: "owner",
          open: { phone: "Open Chats" },
          settle: { text: "Chats" },
        },
      },
      {
        path: "native.ts",
        scenario: {
          id: "fixture.native",
          title: "Native",
          covers: [ids[2]!],
          as: "owner",
          open: { phone: "kin" },
          settle: { text: "Chats" },
        },
      },
    ],
  });
  expect(
    rows
      .filter(({ role }) => role === "owner")
      .map(({ entry, authored, executable }) => [entry.id, authored, executable]),
  ).toEqual([
    [ids[0], false, false],
    [ids[1], false, false],
    [ids[2], true, true],
  ]);
});

it("credits only four audited, measured poses from the actual branded iPhone client", async () => {
  const id = "phone.fixture.ready";
  const entry = {
    id,
    surface: "phone",
    roles: ["owner", "lead"],
    screen: "Fixture",
    reach: "",
    state: "ready",
    source: "",
    cause: "",
    builds: ["phone-kin-only"],
  } satisfies LoadedEntry;
  const commit = "a".repeat(40);
  const brand = brandState(commit, "phone", "b".repeat(64));
  const nativeApp = {
    id: brandedIPhone.app,
    name: brandedIPhone.name,
    buildNumber: brandedIPhone.buildNumber,
  };
  await using temp = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "phone-coverage-"),
  );
  const captures: CaptureEntry[] = [];
  for (const theme of ["light", "dark"] as const)
    for (const size of ["normal", "largest"] as const) {
      const item = {
        scenario: "fixture",
        title: "",
        surface: "phone",
        as: "owner",
        theme,
        size,
        covers: [id],
        phoneBuild: brandedIPhone.variant,
      } as const;
      const path = capturePath(item);
      const dir = NodePath.join(temp.path, path);
      const shot = `${path}/shot.png`;
      const kit = `${path}/kit.json`;
      await NodeFSP.mkdir(dir, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(temp.path, shot),
        PNG.sync.write(new PNG({ width: 8, height: 12 })),
      );
      await writeJson(NodePath.join(temp.path, kit), {
        version: 1,
        surface: "phone",
        viewport: { width: 8, height: 12 },
        targets: [],
        findings: [],
      });
      await writeJson(NodePath.join(dir, "tree.json"), {
        nativeApp,
        theme,
        screen: { fontScale: size === "normal" ? 1 : 3 },
      });
      await writeJson(NodePath.join(dir, "witness.json"), {
        role: item.as,
        scenario: item.scenario,
        witness: { text: "Ready" },
        hits: [],
      });
      captures.push({
        ...item,
        commit,
        kitSummary: {},
        shot,
        kit,
        status: "accepted",
        hostNameAudit: "passed",
        brand,
      });
    }

  const measure = async (
    captures: readonly CaptureEntry[],
    failed: CaptureManifest["failed"] = [],
  ) => [
    ...(await provenPhoneClaims([entry], {
      dir: temp.path,
      manifest: { version: 1, commit, capturedAt: "", captures, failed },
    })),
  ];
  expect(await measure(captures)).toEqual([id + "\0owner"]);
  const { totals } = await coverage([entry], {
    dir: temp.path,
    manifest: { version: 1, commit, capturedAt: "", captures, failed: [] },
  });
  expect(totals.map(({ role, proven }) => [role, proven])).toEqual([
    ["owner", 1],
    ["lead", 0],
  ]);
  const [first, ...rest] = captures as [CaptureEntry, ...CaptureEntry[]];
  for (const patch of [
    { phoneBuild: "unbranded" },
    { phoneBuild: "unknown" },
    { phonePlatform: "android" },
    { brand: brandState(commit, "phone") },
    { brand: brandState(commit, "phone", "c".repeat(64)) },
    { as: "lead" },
    { commit: "d".repeat(40) },
    { kitSummary: { pending: true } },
  ] as const)
    expect(await measure([{ ...first, ...patch }, ...rest]), JSON.stringify(patch)).toEqual([]);
  const { phoneBuild: _, ...legacy } = first;
  expect(await measure([legacy, ...rest])).toEqual([]);
  const { hostNameAudit: _audit, ...unaudited } = first;
  expect(await measure([unaudited, ...rest])).toEqual([]);
  expect(await measure(rest)).toEqual([]);
  expect(await measure([...captures, first])).toEqual([]);
  expect(await measure(captures, [{ ...first, status: "failed", error: "failed" }])).toEqual([]);

  await writeJson(NodePath.join(temp.path, capturePath(first), "tree.json"), {
    nativeApp: { id: "com.t3tools.t3code.dev", name: "T3 Code Dev" },
    theme: first.theme,
    screen: { fontScale: 1 },
  });
  expect(await measure(captures), "stock binary with branded JS").toEqual([]);
  await writeJson(NodePath.join(temp.path, capturePath(first), "tree.json"), {
    nativeApp: { ...nativeApp, buildNumber: "1" },
    theme: first.theme,
    screen: { fontScale: 1 },
  });
  expect(await measure(captures), "rebranded identity but untouched native icon").toEqual([]);
});
