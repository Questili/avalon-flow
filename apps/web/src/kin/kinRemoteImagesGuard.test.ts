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

describe("outside media loads only through our own server on every web screen", () => {
  it("Avalon Flow's screens render agent text through KinMarkdown, never ChatMarkdown itself", () => {
    const direct = sources
      .filter(({ path }) => avalonScreen(path) && path !== "kin/KinMarkdown.tsx")
      .filter(({ text }) => importsMarkdown(text))
      .map(({ path }) => path);
    expect(direct).toEqual([]);
  });

  it("every outside picture, video and audio file in markdown goes to KinOutsideMarkdownMedia", () => {
    const markdown = sources.find(({ path }) => path === "components/ChatMarkdown.tsx")!.text;
    expect(markdown).toMatch(
      /if \(kinLoadsOutside\(imageSource, sourceControlMedia\)\)\s*return \(\s*<KinOutsideMarkdownMedia\b/,
    );
    // The check runs before any branch that hands a Direct source to an element.
    const check = markdown.indexOf("kinLoadsOutside(imageSource");
    expect(check).toBeGreaterThan(0);
    expect(markdown.indexOf('imageSource._tag === "Direct"', check)).toBeGreaterThan(check);
    expect(markdown.lastIndexOf('imageSource._tag === "Direct"', check)).toBeLessThan(
      markdown.indexOf("function MarkdownImage"),
    );
  });

  it("a site icon or tool logo is never asked of an outside favicon service or the site itself", () => {
    // The in-app browser shows a page the person opened, which loads from the site anyway.
    const favicons = sources
      .filter(({ text }) => /\bfaviconUrlForOrigin\b|\bfaviconUrlForPage\b/.test(text))
      .map(({ path }) => path);
    expect(favicons).toEqual(["components/RightPanelTabs.tsx"]);
    const link = sources.find(({ path }) => path === "components/chat/MarkdownExternalLink.tsx")!;
    expect(link.text).toContain("useKinOutsideFavicon(");
    const tool = sources.find(
      ({ path }) => path === "components/chat/TimelineToolActivityIcon.tsx",
    )!;
    // The image icon reads only the swapped props, never the raw address it was given.
    expect(tool.text).toContain("const props = useKinToolIconProps(outer);");
    expect(tool.text.match(/\bouter\./g)).toBeNull();
  });

  it("outside is decided by the shared address reader, not a pattern of its own", () => {
    const media = sources.find(({ path }) => path === "kin/KinOutsideMedia.tsx")!.text;
    expect(media).toContain('from "@t3tools/shared/kinOutsideAddress"');
    expect(media).not.toMatch(/\/\^[^/]*https\?/);
    // An element is only ever given our server's address, resolved from what it signed.
    expect(media).toContain("resolveAssetUrl(base, relative.url)");
    expect(media).not.toMatch(/<(?:img|video|audio|source)\b[^>]*\bsrc=\{(?!url\b)/);
  });
});
