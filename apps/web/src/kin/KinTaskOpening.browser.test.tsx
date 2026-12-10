import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { KinTaskOpening } from "./KinTaskOpening";
import { pressKinTask } from "./kinNextCode";

describe("a task opening while its code arrives", () => {
  it("shows the pressed row's title, says it is loading the task, and keeps its bars still", async () => {
    pressKinTask("W-901", "Invented: water the studio plants");
    await using _screen = await render(<KinTaskOpening itemKey="W-901" noun="task" />);
    await expect
      .element(page.getByRole("heading", { name: "Invented: water the studio plants" }))
      .toBeVisible();
    const status = page.getByRole("status", { name: "Loading task" });
    await expect.element(status).toHaveTextContent("Loading task");
    const bars = status.element().querySelectorAll("[aria-hidden]");
    expect(bars.length).toBe(3);
    for (const bar of bars) expect(getComputedStyle(bar).animationName).toBe("none");
  });

  it("names the task by its key for readers when no row opened it, but never shows the key as its title", async () => {
    await using _screen = await render(<KinTaskOpening itemKey="W-902" noun="task" />);
    const heading = page.getByRole("heading", { name: "W-902" });
    await expect.element(heading).toBeInTheDocument();
    const key = heading.element().querySelector(".sr-only");
    expect(key?.textContent).toBe("W-902");
    expect(heading.element().querySelector("[aria-hidden]")).not.toBeNull();
  });
});
