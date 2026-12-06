import { describe, expect, it, vi } from "vite-plus/test";
import { readCatalogue } from "../catalogue/index.ts";
import {
  desktopCases,
  desktopUnavailable,
  supplementalDesktopEntries,
} from "../scenarios/desktop/matrix.ts";
import { desktopScratch, loopbackOrigin } from "./desktop-runtime.ts";
import { assertDesktopInk, checkDesktopWitness, runDesktopCli } from "./desktop.ts";

describe("desktop capture", () => {
  it("accounts for each catalogue ID exactly once or gives a specific unavailable reason", () => {
    const ids = new Set(
      readCatalogue()
        .filter(({ surface }) => surface === "desktop")
        .map(({ id }) => id),
    );
    for (const { id } of supplementalDesktopEntries) ids.add(id);
    const covered = new Set<string>();
    for (const { id, anchors, ink } of desktopCases) {
      expect(ids.has(id), id).toBe(true);
      expect(covered.has(id), id).toBe(false);
      expect(
        anchors.some((anchor) => !anchor.hidden),
        id,
      ).toBe(true);
      expect(ink.length, id).toBeGreaterThan(6);
      covered.add(id);
    }
    for (const [id, reason] of Object.entries(desktopUnavailable)) {
      expect(ids.has(id), id).toBe(true);
      expect(covered.has(id), id).toBe(false);
      expect(reason, id).not.toBe("");
      covered.add(id);
    }
    expect(covered).toEqual(ids);
  });

  it("does not let a generic positive heading override the missing failure state", async () => {
    const join = { target: "role:heading:Paste your join link" };
    const failure = { target: "text:Still can't reach it." };
    const anchors = [join, failure];
    const wrongScreen = vi.fn(async (anchor) => {
      if (anchor === failure) throw new Error("state not visible");
    });
    await expect(checkDesktopWitness(anchors, wrongScreen)).rejects.toThrow("state not visible");
    expect(wrongScreen.mock.calls.map(([anchor]) => anchor)).toEqual(anchors);
    await expect(
      checkDesktopWitness([{ target: "css:#back", hidden: true }], wrongScreen),
    ).rejects.toThrow("positive state witness");
    await expect(checkDesktopWitness(anchors, async () => {})).resolves.toEqual(
      anchors.map(({ target }) => target),
    );
  });

  it("rejects a stale screenshot even when the expected failure was visible to the DOM check", () => {
    const priorPixels = "Avalon Flow\nPaste your join link\nJoin link";
    const failure = "That isn't an Avalon Flow join link";
    expect(() => assertDesktopInk(priorPixels, failure)).toThrow("not painted");
    expect(() => assertDesktopInk("That isn’t an Avalon Flow\njoin link.", failure)).not.toThrow();
  });

  it("refuses a real launch without explicit isolated-desktop opt-in", async () => {
    await expect(runDesktopCli([])).rejects.toThrow("dedicated GUI session");
  });

  it("rejects external, implicit, credentialed and non-HTTP fixture addresses", () => {
    expect(loopbackOrigin("http://localhost:6349")).toBe("http://localhost:6349");
    expect(loopbackOrigin("http://[::1]:6349/")).toBe("http://[::1]:6349");
    for (const address of [
      "http://localhost",
      "http://localhost:6349/pair",
      "http://user@localhost:6349",
      "http://127.0.0.1:6349/?token=x",
      "http://localhost.example.com:6349",
      "https://example.com:443",
      "ftp://127.0.0.1:6349",
    ])
      expect(() => loopbackOrigin(address)).toThrow("explicit loopback HTTP origin");
  });

  it("won't accept the checkout or the real home as profile scratch", async () => {
    await expect(desktopScratch(process.cwd())).rejects.toThrow("outside");
    await expect(desktopScratch(process.env.HOME!)).rejects.toThrow("disposable");
  });
});
