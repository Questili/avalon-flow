// @effect-diagnostics nodeBuiltinImport:off - reads the web sources on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const SRC = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const sources = (NodeFS.readdirSync(SRC, { recursive: true }) as Array<string>)
  .filter((path) => /\.tsx?$/.test(path) && !/\.(?:test|browser\.test|testkit)\.tsx?$/.test(path))
  .map((path) => ({
    path: path.split(NodePath.sep).join("/"),
    text: NodeFS.readFileSync(NodePath.join(SRC, path), "utf8"),
  }));

// Avalon Flow's own screens: the kin folder, its routes and its settings pages.
const avalonScreen = (path: string) =>
  path.startsWith("kin/") ||
  path.startsWith("routes/_chat.kin.") ||
  /^components\/settings\/(?:Kin|Approvals)/.test(path);
// A value import or re-export of ChatMarkdown in any form (default, `default as`, namespace),
// static or lazy. `import type` and `{ type A, type B }` carry no value.
const MARKDOWN_MODULE = String.raw`["'][^"']*\/ChatMarkdown["']`;
function importsMarkdown(text: string) {
  if (new RegExp(String.raw`import\(\s*${MARKDOWN_MODULE}\s*\)`).test(text)) return true;
  const clauses = text.matchAll(
    new RegExp(String.raw`(?:import|export)\s+([^;]*?)\s*from\s*${MARKDOWN_MODULE}`, "g"),
  );
  return [...clauses].some(([, clause = ""]) => {
    if (/^type\b/.test(clause)) return false;
    const named = /^\{([\s\S]*)\}$/.exec(clause)?.[1];
    return named === undefined || named.split(",").some((one) => !/^\s*(?:type\s|$)/.test(one));
  });
}

describe("outside pictures stay unloaded on every web screen", () => {
  it("Avalon Flow's screens render agent text through KinMarkdown, never ChatMarkdown itself", () => {
    const direct = sources
      .filter(({ path }) => avalonScreen(path) && path !== "kin/KinMarkdown.tsx")
      .filter(({ text }) => importsMarkdown(text))
      .map(({ path }) => path);
    expect(direct).toEqual([]);
  });

  it("the block is on by default and no screen provides another value", () => {
    const blocked = sources.find(({ path }) => path === "kin/KinBlockedImage.tsx")!.text;
    expect(blocked).toMatch(/export const KinRemoteImagesBlocked = createContext\(true\);/);
    // Only KinMarkdown provides it, and only as on; nothing renders it under another name.
    const providers = sources
      .filter(({ text }) => /<KinRemoteImagesBlocked\b|KinRemoteImagesBlocked\.Provider/.test(text))
      .map(({ path }) => path);
    expect(providers).toEqual(["kin/KinMarkdown.tsx"]);
    const markdown = sources.find(({ path }) => path === "kin/KinMarkdown.tsx")!.text;
    for (const tag of markdown.match(/<KinRemoteImagesBlocked\b[^>]*>/g) ?? []) {
      expect(tag).toMatch(/^<KinRemoteImagesBlocked\s+value(?:=\{true\})?\s*>$/);
    }
    // Read with use(), provided above, or imported: never handed on under another name.
    const passedOn = sources
      .filter(({ text }) =>
        /\bKinRemoteImagesBlocked\b/.test(
          text
            .replace(/import\s[^;]*?from\s*["'][^"']*["'];?/g, "")
            .replace(/export const KinRemoteImagesBlocked = createContext\(true\);/, "")
            .replace(/\buse\(KinRemoteImagesBlocked\)|<\/?KinRemoteImagesBlocked\b/g, ""),
        ),
      )
      .map(({ path }) => path);
    expect(passedOn).toEqual([]);
  });

  it("outside is decided by the shared address reader, not a pattern of its own", () => {
    const blocked = sources.find(({ path }) => path === "kin/KinBlockedImage.tsx")!.text;
    expect(blocked).toContain('from "@t3tools/shared/kinOutsideAddress"');
    expect(blocked).not.toMatch(/\/\^[^/]*https\?/);
  });
});
