import { describe, expect, it } from "vite-plus/test";

import {
  applyExportBaseline,
  collectCatalogReferencesFromWorkspaceConfig,
} from "./knip-schemas.ts";

type IssueRecords = Parameters<typeof applyExportBaseline>[1];
type Issue = IssueRecords[string][string];

const makeExportIssue = (filePath: string, symbol: string): Issue => ({
  type: "exports",
  filePath,
  workspace: "scripts",
  symbol,
  fixes: [],
});

describe("collectCatalogReferencesFromWorkspaceConfig", () => {
  it("extracts catalog references from overrides and packageExtensions", () => {
    const refs = collectCatalogReferencesFromWorkspaceConfig({
      overrides: {
        "@clerk/shared": "catalog:",
        "@effect/platform-bun": "catalog:default",
        "electron-webauthn>@electron-webauthn/macos": "catalog:",
        "@electron-webauthn/macos>objc-js": "catalog:",
        "@types/ws@^8": "catalog:",
        "ws@^8": "catalog:",
        "react-native-svg": "15.16.1",
        "custom-pkg": "catalog:custom",
      },
      packageExtensions: {
        "@effect/vitest@*": {
          dependencies: { "vite-plus": "catalog:" },
        },
        "react-native-image-viewing@*": {
          peerDependencies: { "expo-image": "*" },
        },
      },
    });

    const defaults = refs.get("default");
    expect(defaults).toEqual(
      new Set([
        "@clerk/shared",
        "@effect/platform-bun",
        "@electron-webauthn/macos",
        "objc-js",
        "@types/ws",
        "ws",
        "vite-plus",
      ]),
    );
    expect(defaults?.has("react-native-svg")).toBe(false);
    expect(defaults?.has("expo-image")).toBe(false);
    expect(refs.get("custom")).toEqual(new Set(["custom-pkg"]));
  });
});

describe("applyExportBaseline", () => {
  it("suppresses baselined exports, keeps unlisted exports, and reports stale entries", () => {
    const cwd = "/repo";
    const issuesByFile: IssueRecords = {
      "/repo/scripts/a.ts": {
        legacyOne: makeExportIssue("/repo/scripts/a.ts", "legacyOne"),
        newUnused: makeExportIssue("/repo/scripts/a.ts", "newUnused"),
      },
      "/repo/scripts/b.ts": {
        anotherNew: makeExportIssue("/repo/scripts/b.ts", "anotherNew"),
      },
    };

    const result = applyExportBaseline(cwd, issuesByFile, {
      "scripts/a.ts": ["legacyOne", "removedLegacy"],
      "scripts/gone.ts": ["deletedExport"],
    });

    expect(result.suppressed).toBe(1);
    expect(Object.keys(issuesByFile["/repo/scripts/a.ts"] ?? {})).toEqual(["newUnused"]);
    expect(Object.keys(issuesByFile["/repo/scripts/b.ts"] ?? {})).toEqual(["anotherNew"]);
    expect(result.stale).toEqual([
      { file: "scripts/a.ts", symbol: "removedLegacy" },
      { file: "scripts/gone.ts", symbol: "deletedExport" },
    ]);
    // Pruned baseline removes stale entries and never adds unlisted exports.
    expect(result.pruned).toEqual({
      "scripts/a.ts": ["legacyOne"],
    });
  });

  it("removes empty file buckets when all exports in a file are baselined", () => {
    const cwd = "/repo";
    const issuesByFile: IssueRecords = {
      "/repo/scripts/a.ts": {
        legacyOne: makeExportIssue("/repo/scripts/a.ts", "legacyOne"),
      },
    };

    const result = applyExportBaseline(cwd, issuesByFile, {
      "scripts/a.ts": ["legacyOne"],
    });

    expect(result.suppressed).toBe(1);
    expect(result.stale).toEqual([]);
    expect(issuesByFile).toEqual({});
    expect(result.pruned).toEqual({ "scripts/a.ts": ["legacyOne"] });
  });
});
