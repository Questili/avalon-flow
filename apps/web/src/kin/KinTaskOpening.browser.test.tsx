import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { KinTaskOpening } from "./KinTaskOpening";
import { pressKinTask } from "./kinNextCode";

describe("a task opening while its code arrives", () => {
  it("shows the pressed row's title over still bars at once", async () => {
    pressKinTask("W-901", "Invented: water the studio plants");
    await using _screen = await render(<KinTaskOpening itemKey="W-901" />);
    await expect
      .element(page.getByRole("heading", { name: "Invented: water the studio plants" }))
      .toBeVisible();
    const bars = page.getByRole("status").element().children;
    expect(bars.length).toBe(3);
    for (const bar of bars) expect(getComputedStyle(bar).animationName).toBe("none");
  });

  it("names the task by its key when no row opened it, as a link does", async () => {
    await using _screen = await render(<KinTaskOpening itemKey="W-902" />);
    await expect.element(page.getByRole("heading", { name: "W-902" })).toBeVisible();
  });
});
