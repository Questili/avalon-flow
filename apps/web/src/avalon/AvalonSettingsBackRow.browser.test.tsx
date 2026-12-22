import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({ host: true }));

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHost: (() =>
    state.host ? { _tag: "host", environmentId: "env-1" } : { _tag: "none" }) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { AvalonSettingsBackRow } from "./AvalonSettingsBackRow";

const row = () => (
  <SidebarProvider>
    <AvalonSettingsBackRow rail />
  </SidebarProvider>
);

describe("the app's own settings over Avalon Flow", () => {
  it("keep one row back to Avalon Flow's Settings", async () => {
    state.host = true;
    await using screen = await render(row(), {
      router: "/settings/devices",
    });
    await userEvent.click(page.getByRole("button", { name: "Avalon Flow settings" }));
    expect(screen.router?.history.location.pathname).toBe("/avalon");
    expect(new URLSearchParams(screen.router?.history.location.search).has("settings")).toBe(true);
  });

  it("show no such row where the server runs no Avalon Flow", async () => {
    state.host = false;
    await using screen = await render(row(), {
      router: "/settings/devices",
    });
    expect(page.getByRole("button", { name: "Avalon Flow settings" }).elements()).toHaveLength(0);
    expect(screen.container.textContent).not.toContain("Avalon Flow settings");
  });
});
