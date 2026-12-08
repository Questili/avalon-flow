import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const SRC = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
const sources = (NodeFS.readdirSync(SRC, { recursive: true }) as Array<string>)
  .filter((path) => /\.tsx?$/.test(path) && !/\.(?:test|testkit)\.tsx?$/.test(path))
  .map((path) => ({
    path: path.split(NodePath.sep).join("/"),
    text: NodeFS.readFileSync(NodePath.join(SRC, path), "utf8"),
  }));

describe("phone markdown has one path, and it loads no outside picture without a tap", () => {
  it("only the app's markdown view draws the native markdown renderer", () => {
    const drawers = sources
      .filter(({ text }) =>
        /import\s*\{[^}]*(?<!type\s)\bEnrichedMarkdownText\b[^}]*\}\s*from\s*["']react-native-enriched-markdown["']/.test(
          text,
        ),
      )
      .map(({ path }) => path);
    expect(drawers).toEqual(["native/EnrichedMarkdownText.tsx"]);
    const wrappers = sources
      .filter(({ text }) => /\bMobileEnrichedMarkdownText\b/.test(text))
      .map(({ path }) => path)
      .sort();
    expect(wrappers).toEqual([
      "native/EnrichedMarkdownText.tsx",
      "native/SelectableMarkdownText.tsx",
    ]);
  });

  it("that view takes its image props from the gate, not from its caller", () => {
    const view = sources.find(({ path }) => path === "native/EnrichedMarkdownText.tsx")!.text;
    expect(view).toContain(
      "const { renderImage, resolveImageSource } = useKinRemoteImages(props);",
    );
    expect(view).not.toMatch(/props\.(?:renderImage|resolveImageSource)\b/);
    expect(view).not.toMatch(/\{[^}]*\b(?:renderImage|resolveImageSource)\b[^}]*\}\s*=\s*props\b/);
  });
});
