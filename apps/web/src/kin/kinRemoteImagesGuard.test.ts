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
// A value import of ChatMarkdown (its default export), static or lazy; a type import is fine.
const RAW_MARKDOWN =
  /import\s+(?!type\b)\w+[^;]*?from\s+["'][^"']*\/ChatMarkdown["']|import\(\s*["'][^"']*\/ChatMarkdown["']\s*\)/;

describe("outside pictures stay unloaded on every web screen", () => {
  it("Avalon Flow's screens render agent text through KinMarkdown, never ChatMarkdown itself", () => {
    const direct = sources
      .filter(({ path }) => avalonScreen(path) && path !== "kin/KinMarkdown.tsx")
      .filter(({ text }) => RAW_MARKDOWN.test(text))
      .map(({ path }) => path);
    expect(direct).toEqual([]);
  });

  it("no screen turns the block off", () => {
    const off = sources
      .filter(({ text }) =>
        /KinRemoteImagesBlocked(?:\.Provider)?\s+value=\{\s*false\s*\}/.test(text),
      )
      .map(({ path }) => path);
    expect(off).toEqual([]);
  });
});
