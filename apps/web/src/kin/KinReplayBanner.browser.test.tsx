import { KIN_REPLAY_STATE_ROUTE } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../test/render";
import { KinReplayFrame } from "./KinReplayBanner";

function stubReplayBrowser(sealed: string, request: typeof fetch) {
  vi.stubEnv("VITE_KIN_SEALED", sealed);
  vi.stubGlobal("fetch", request);
  return {
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    },
  };
}

it("keeps the notice visible when sealed state is unavailable and refreshes on reconnect", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("fixture offline"))
    .mockImplementation(async () =>
      Response.json({
        sealed: true,
        takenAt: "2026-12-05T13:00:05.678Z",
        person: { personId: "fixture", displayName: "Fixture Person" },
      }),
    );
  using _browser = stubReplayBrowser("1", request);
  await using _screen = await render(
    <KinReplayFrame>
      <main>Fixture history</main>
    </KinReplayFrame>,
  );
  await expect.element(page.getByText("Sealed copy · state unknown")).toBeVisible();
  expect(request).toHaveBeenCalledWith(KIN_REPLAY_STATE_ROUTE, expect.anything());
  await act(() => window.dispatchEvent(new Event("online")));
  await expect.element(page.getByText(/Sealed copy · as Fixture Person · data from/)).toBeVisible();
  await expect.element(page.getByText("Fixture history")).toBeVisible();
});

it("does not label a normal local app as sealed when the replay route is absent", async () => {
  const request = vi.fn(async () => new Response(null, { status: 404 }));
  using _browser = stubReplayBrowser("", request);
  await using _screen = await render(
    <KinReplayFrame>
      <main>Ordinary app</main>
    </KinReplayFrame>,
  );
  await expect.poll(() => request.mock.calls.length).toBeGreaterThan(0);
  await expect.element(page.getByText("Ordinary app")).toBeVisible();
  await expect.element(page.getByText(/Sealed copy/)).not.toBeInTheDocument();
});
