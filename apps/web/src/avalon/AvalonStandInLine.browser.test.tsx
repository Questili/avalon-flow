import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AvalonStandInBanner } from "./AvalonStandInLine";

describe("AvalonStandInBanner", () => {
  it("renders a rounded status banner with Retry and Make default buttons", async () => {
    const onRetry = vi.fn();
    const onMakeDefault = vi.fn();
    await using _screen = await render(
      <AvalonStandInBanner
        message="Connected to Studio Mac. Office Mac is offline."
        retryLabel="Retry"
        onRetry={onRetry}
        onMakeDefault={onMakeDefault}
        className="px-2 py-1"
      />,
    );

    const status = page.getByRole("status");
    await expect.element(status).toBeVisible();
    await expect
      .element(page.getByText("Connected to Studio Mac. Office Mac is offline."))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();

    await userEvent.click(page.getByRole("button", { name: "Make default" }));
    expect(onMakeDefault).toHaveBeenCalledOnce();
  });
});
