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
const source = (path: string) => sources.find((file) => file.path === path)!.text;

const LIBRARY = String.raw`["']react-native-enriched-markdown["']`;
// Any way of reaching the library's values: an import that is not `import type`, a require, or an
// awaited `import()` (a type query, `import("…").Name`, carries no value).
const LIBRARY_VALUE = new RegExp(
  String.raw`import\s+(?!type\b)[^;]*?from\s*${LIBRARY}|require\(\s*${LIBRARY}\s*\)|import\(\s*${LIBRARY}\s*\)(?!\.)`,
);

/** Each JSX element named `name`, as the text from `<name` to the end of its opening tag. */
function jsxElements(text: string, name: string): Array<string> {
  const elements: Array<string> = [];
  const opening = new RegExp(String.raw`<${name.replace(".", "\\.")}(?![\w.])`, "g");
  for (const match of text.matchAll(opening)) {
    let depth = 0;
    let quote: string | null = null;
    for (let at = match.index + match[0].length; at < text.length; at++) {
      const char = text[at]!;
      if (quote !== null) {
        if (char === quote && text[at - 1] !== "\\") quote = null;
      } else if (char === '"' || char === "'" || char === "`") quote = char;
      else if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0) {
        elements.push(text.slice(match.index, at + 1));
        break;
      }
    }
  }
  return elements;
}

describe("phone markdown has one path, and it loads outside media only through our own server", () => {
  it("only the app's markdown view reaches the native markdown renderer", () => {
    const drawers = sources.filter(({ text }) => LIBRARY_VALUE.test(text)).map(({ path }) => path);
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

  it("every native markdown view in it, nested ones included, takes its images from the gate", () => {
    const view = source("native/EnrichedMarkdownText.tsx");
    const imports = [
      ...view.matchAll(new RegExp(String.raw`import\s+([^;]*?)from\s*${LIBRARY}`, "g")),
    ]
      .map((match) => match[1]!)
      .filter((clause) => !/^type\b/.test(clause));
    // Named imports only: a namespace or default import would hide the renderer under another name.
    expect(imports.every((clause) => /^\{[\s\S]*\}$/.test(clause.trim()))).toBe(true);
    const names = imports.flatMap((clause) =>
      [...clause.matchAll(/(?<!type\s)\bEnrichedMarkdownText\b(?:\s+as\s+(\w+))?/g)].map(
        (match) => match[1] ?? "EnrichedMarkdownText",
      ),
    );
    expect(names).toEqual(["EnrichedMarkdownText"]);

    const elements = jsxElements(view, "EnrichedMarkdownText");
    // The main view and the math fence's nested view.
    expect(elements.length).toBeGreaterThanOrEqual(2);
    for (const element of elements) {
      expect(element).toMatch(
        /\bresolveImageSource=\{(?:resolveNativeImageSource|avalonNoImages)\}/,
      );
      expect(element).not.toMatch(/\{\s*\.\.\./);
    }
    // Used only as those elements (and their closing tags): never passed on as a value.
    const uses = view.match(/(?<![\w.])EnrichedMarkdownText\b/g)?.length ?? 0;
    const closing = view.match(/<\/EnrichedMarkdownText>/g)?.length ?? 0;
    expect(uses).toBe(1 + elements.length + closing);
  });

  it("that view reads only the gate's props, never its caller's", () => {
    const view = source("native/EnrichedMarkdownText.tsx");
    expect(view).toMatch(
      /export function MobileEnrichedMarkdownText\(input: SelectableMarkdownTextProps\) \{\n {2}const props = useAvalonRemoteImages\(input\);\n/,
    );
    // The caller's props appear once, handed to the gate.
    expect(view.match(/\binput\b/g)).toHaveLength(2);
    expect(view).toContain("useRetryingImageSource(resolveImageSource)");
  });

  it("a pull request's lifted pictures and videos from outside go through our server first", () => {
    const media = source("features/pull-requests/PullRequestMedia.tsx");
    for (const name of ["PullRequestMedia", "PullRequestImageAttachment"]) {
      const body = media.split(new RegExp(String.raw`export function ${name}\(`))[1]!;
      const firstReturn = body.slice(0, body.indexOf("\n}\n"));
      expect(firstReturn).toMatch(
        /const card = avalonOutsidePullRequestMedia\(useContext\(PullRequestMediaContext\), [^;]*\);\s*return card \?\? <PullRequest(?:Media|Image)Shown\b/,
      );
    }
    // Nothing else in the app draws them, so nothing skips that check.
    const users = sources
      .filter(({ text }) => /<PullRequest(?:Media|ImageAttachment)Shown\b/.test(text))
      .map(({ path }) => path);
    expect(users).toEqual(["features/pull-requests/PullRequestMedia.tsx"]);
    expect(media).not.toMatch(/export\s+(?:function|const)\s+PullRequest(?:Media|Image)Shown/);
  });

  it("outside media is only ever handed our server's address", () => {
    const media = source("features/chats/components/AvalonOutsideMedia.tsx");
    // Every own-server address is resolved from what our server signed (`relative`).
    expect(media.match(/resolveAssetUrl\(base, [^)]*\)/g)).toEqual(
      Array.from({ length: 3 }, () => "resolveAssetUrl(base, relative)"),
    );
    // Players and pictures get `url`, resolved from what our server signed, never the address.
    for (const element of [
      ...jsxElements(media, "ThreadMarkdownImageView"),
      ...jsxElements(media, "MediaVideoPlayer"),
    ]) {
      expect(element).toMatch(/\buri=\{(?:url|null)\}/);
    }
    const icon = source("features/threads/thread-work-log.tsx");
    expect(icon).toMatch(/const source = avalonOutsideIcon\(props\.source, props\.own === true\);/);
    expect(icon).not.toMatch(/source=\{props\.source\}/);
  });
});
