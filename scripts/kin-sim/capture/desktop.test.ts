// @effect-diagnostics nodeBuiltinImport:off globalFetch:off -- checks the unavailable manifest on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { readCatalogue } from "../catalogue/index.ts";
import {
  desktopCases,
  desktopUnavailable,
  supplementalDesktopEntries,
} from "../scenarios/desktop/matrix.ts";
import { fixtureInviteReply, invitePost } from "../scenarios/desktop/fixtures.ts";
import { desktopScratch, loopbackOrigin } from "./desktop-runtime.ts";
import {
  assertDesktopInk,
  checkDesktopWitness,
  desktopPlan,
  desktopPoses,
  runDesktopCli,
} from "./desktop.ts";
import * as DesktopDisplay from "./desktop-display.ts";
import { readManifest } from "./manifest.ts";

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

  it("plans both themes at the actual desktop window sizes", () => {
    expect(desktopPoses).toEqual([
      { theme: "light", width: 1440, height: 900 },
      { theme: "light", width: 420, height: 520 },
      { theme: "dark", width: 1440, height: 900 },
      { theme: "dark", width: 420, height: 520 },
    ]);
    expect(
      desktopPlan().find(({ id }) => id === "desktop.kin-shell.owner-joined")?.scenario?.as,
    ).toBe("owner");
  });

  it("records an unavailable pose when it cannot start its own X server", async () => {
    const has = vi.fn(async () => false);
    await expect(DesktopDisplay.desktopDisplayUnavailable("linux", has)).resolves.toContain(
      "Xvfb is missing",
    );
    expect(has).toHaveBeenCalledWith("Xvfb");
    await using dir = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodeOS.tmpdir(), "desktop-unavailable-"),
    );
    const unavailable = vi
      .spyOn(DesktopDisplay, "desktopDisplayUnavailable")
      .mockResolvedValue("No private X display available: Xvfb is missing");
    try {
      await runDesktopCli(
        [
          "--execute-on-isolated-desktop",
          "--out",
          dir.path,
          "--scratch",
          dir.path,
          "--brand-copy",
          NodePath.join(dir.path, "missing"),
          "--only",
          "desktop.kin-shell.join",
          "--pose",
          "light-1440",
        ],
        "unused-test-instance",
      );
      const manifest = await readManifest(dir.path);
      expect(manifest.captures).toEqual([]);
      expect(manifest.failed).toEqual([
        expect.objectContaining({
          scenario: "desktop.kin-shell.join",
          status: "unavailable",
          error: expect.stringMatching(/requires Linux|Xvfb is missing/),
        }),
      ]);
    } finally {
      unavailable.mockRestore();
    }
  });

  it("requires the loopback fixture to send the declared invite response", async () => {
    const fixture = await fixtureInviteReply(409);
    try {
      expect(() => fixture.receipt()).toThrow("did not send HTTP 409");
      const response = await fetch(fixture.origin + invitePost, { method: "POST" });
      expect(response.status).toBe(409);
      await response.body?.cancel();
      expect(fixture.receipt()).toEqual(["Loopback redeem endpoint sent HTTP 409"]);
    } finally {
      await fixture.close();
    }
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
