import { describe, expect, it, vi } from "vite-plus/test";

vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHost: () =>
    ({
      _tag: "host",
      environmentId: "env-1",
      connected: true,
      probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1", personId: "owner" }] } },
    }) as never,
}));

import { render } from "../../test/render";
import { KinSettingsMoved } from "./KinSettingsView";

describe("an app settings address that moved into Kin's Settings", () => {
  it("opens the right Kin Settings section from the app's settings URL", async () => {
    await using screen = await render(<KinSettingsMoved page="company" fallback={null} />, {
      router: "/settings/company#kin-stop",
    });
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe("/kin?settings=agents&at=kin-stop"),
    );
  });
});
