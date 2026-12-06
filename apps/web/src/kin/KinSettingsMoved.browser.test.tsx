import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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
import { useKinSettingLanding } from "./kinSettingsAddress";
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

  it("lands on the found row once it draws, keeps it in view as the page settles, and lets go when touched", async () => {
    await using screen = await render(<SettingsPage loaded={false} />, {
      router: "/kin?settings=company&at=kin-daily-limit",
    });
    // The company's details and the row draw once their data comes in.
    screen.rerender(<SettingsPage loaded />);
    const row = () => document.getElementById("kin-daily-limit")!;
    await vi.waitFor(() => expect(document.activeElement).toBe(row()));
    expect(row().hasAttribute("data-kin-setting-found")).toBe(true);
    const box = document.querySelector("[data-settings-page-scroll]")!.getBoundingClientRect();
    expect(row().getBoundingClientRect().top).toBeGreaterThanOrEqual(box.top);
    expect(row().getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom);

    await userEvent.click(page.getByText("Company details"));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.searchStr).toBe("?settings=company"),
    );
    expect(row().hasAttribute("data-kin-setting-found")).toBe(false);
  });
});

function SettingsPage(props: { readonly loaded: boolean }) {
  const landing = useKinSettingLanding();
  return (
    <div ref={landing} className="flex h-60 flex-col">
      <div data-settings-page-scroll className="flex-1 overflow-y-auto">
        {props.loaded ? (
          <>
            <p className="h-[600px]">Company details</p>
            <section id="kin-daily-limit" tabIndex={-1} className="h-20">
              Daily limit
            </section>
          </>
        ) : null}
        <p className="h-[600px]">Agents</p>
      </div>
    </div>
  );
}
