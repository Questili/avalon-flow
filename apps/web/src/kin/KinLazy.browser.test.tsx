import { Component, type ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { kinLazy, KinLazy } from "./KinLazy";

const unreachable = (what: string) =>
  new TypeError(`Failed to fetch dynamically imported module: http://invented.example/${what}.js`);

const FAILED = /This didn't load\./;
const retryButton = () => page.getByRole("button", { name: "Try again" });

class PageBoundary extends Component<{ readonly children: ReactNode }, { failed: string | null }> {
  override state = { failed: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: error instanceof Error ? error.message : "failed" };
  }
  override render() {
    return this.state.failed === null ? (
      this.props.children
    ) : (
      <p>Page error: {this.state.failed}</p>
    );
  }
}

describe("a part whose code can't arrive fails on its own", () => {
  it("shows a local error, keeps the page, and Try again asks for that part alone", async () => {
    let attempts = 0;
    const Part = kinLazy(async () => {
      attempts += 1;
      if (attempts === 1) throw unreachable("Part");
      return { default: () => <p>Invented part</p> };
    });
    await using _screen = await render(
      <PageBoundary>
        <p>Invented page</p>
        <KinLazy fallback={<p>Loading part</p>}>
          <Part />
        </KinLazy>
      </PageBoundary>,
    );
    await expect.element(page.getByText(FAILED)).toBeVisible();
    await expect.element(page.getByText("Invented page")).toBeVisible();
    await retryButton().click();
    await expect.element(page.getByText("Invented part")).toBeVisible();
    expect(attempts).toBe(2);
  });

  it("leaves any other error to the page's own boundary", async () => {
    const Part = kinLazy(async () => ({
      default: (): ReactNode => {
        throw new Error("Invented render bug");
      },
    }));
    await using _screen = await render(
      <PageBoundary>
        <KinLazy fallback={null}>
          <Part />
        </KinLazy>
      </PageBoundary>,
    );
    await expect.element(page.getByText("Page error: Invented render bug")).toBeVisible();
  });
});
