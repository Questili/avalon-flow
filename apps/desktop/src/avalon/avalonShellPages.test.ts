import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_SHELL_COPY,
  AVALON_SHELL_PAGE_HTML,
  AVALON_SHELL_PAGE_SCRIPT,
} from "./avalonShellPages.ts";

const css = (selector: string) =>
  AVALON_SHELL_PAGE_HTML.match(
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
    expect(AVALON_SHELL_PAGE_HTML).toMatch(/<div class="page">\s*<main id="join"/);
  });
});

describe("the join page's way to a recovery code", () => {
  /** The page as the shell serves it, its script run against a stand-in for the main process. */
  const openPage = async (
    answer: (address: string) => { problem: string | null; leaving: boolean },
  ) => {
    document.documentElement.innerHTML = AVALON_SHELL_PAGE_HTML.replace(/^<!doctype html>/, "");
    const asked: string[] = [];
    // The page awaits each of these first, so awaiting one after finds the page settled.
    const stated = Promise.resolve({ view: "join", host: null, problem: null, canGoBack: false });
    let answered: Promise<unknown> = Promise.resolve();
    Object.assign(window, {
      avalonShell: {
        state: () => stated,
        join: async () => ({ problem: null, leaving: false }),
        recover: (address: string) => {
          asked.push(address);
          answered = Promise.resolve(answer(address));
          return answered;
        },
      },
    });
    new Function(AVALON_SHELL_PAGE_SCRIPT)();
    await stated;
    const $ = (id: string) =>
      document.getElementById(id) as HTMLElement & { value: string; disabled: boolean };
    const submit = async (address: string) => {
      $("address").value = address;
      $("address").dispatchEvent(new Event("input"));
      $("recover-form").dispatchEvent(new Event("submit", { cancelable: true }));
      await answered;
    };
    return { $, asked, submit, location: () => window.location.href };
  };

  it("is offered on the join page and asks only for the team's address", async () => {
    const page = await openPage(() => ({ problem: null, leaving: true }));
    expect(page.$("join").hidden).toBe(false);
    expect(page.$("recover").hidden).toBe(true);
    page.$("recover-link").click();
    expect(page.$("join").hidden).toBe(true);
    expect(page.$("recover").hidden).toBe(false);
    expect(page.$("recover").textContent).toContain(
      "Enter your team's address. You'll type the code on the next page.",
    );
    expect(page.$("recover").querySelectorAll("input")).toHaveLength(1);
    expect(page.$("recover-button").disabled).toBe(true);
    await page.submit("avalon.example.com");
    expect(page.asked).toEqual(["avalon.example.com"]);
    page.$("recover-back").click();
    expect(page.$("join").hidden).toBe(false);
  });

  it("shows the main process's refusal and stays put", async () => {
    const page = await openPage(() => ({
      problem: AVALON_SHELL_COPY.recoverInsecure,
      leaving: false,
    }));
    const before = page.location();
    page.$("recover-link").click();
    await page.submit("http://avalon.example.com");
    expect(page.$("recover-problem").textContent).toBe(AVALON_SHELL_COPY.recoverInsecure);
    expect(page.$("address").getAttribute("aria-invalid")).toBe("true");
    expect(page.$("recover-button").disabled).toBe(false);
    expect(page.location()).toBe(before);
  });
});
