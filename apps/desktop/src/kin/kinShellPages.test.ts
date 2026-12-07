import { describe, expect, it } from "vite-plus/test";

import { KIN_SHELL_PAGE_HTML } from "./kinShellPages.ts";

const css = (selector: string) =>
  KIN_SHELL_PAGE_HTML.match(
    new RegExp(`^${selector.replace(".", "\\.")} \\{([^}]*)\\}`, "m"),
  )?.[1] ?? "";

describe("the app's own page at the smallest window", () => {
  it("scrolls below the title bar, with a tall page's top kept in view", () => {
    const titlebar = css(".titlebar").match(/height: (\d+)px/)?.[1];
    expect(titlebar).toBeDefined();
    const page = css(".page");
    expect(page).toContain(`inset: ${titlebar}px 0 0 0`);
    expect(page).toContain("overflow-y: auto");
    expect(page).toContain("align-items: safe center");
    expect(css("body")).toContain("overflow: hidden");
    expect(KIN_SHELL_PAGE_HTML).toMatch(/<div class="page">\s*<main id="join"/);
  });
});
