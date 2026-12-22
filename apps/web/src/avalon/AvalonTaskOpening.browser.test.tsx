import { AvalonRecordKey } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { AvalonTaskOpening } from "./AvalonTaskOpening";
import { AvalonWorkRow } from "./AvalonWorkTasks";

const title = "Invented: water the studio plants";
const list = "/avalon/env-1/org-1/tasks";
const task = "?task=W-901";

function TaskList() {
  const navigate = useNavigate();
  const location = useLocation();
  if (location.searchStr !== "") return <AvalonTaskOpening itemKey="W-901" noun="task" />;
  return (
    <AvalonWorkRow
      row={{
        key: AvalonRecordKey.make("W-901"),
        title,
        state: "open",
        status: "Open",
        owner: "You",
        ownerAvatar: { kind: "group", seed: "team" },
        due: null,
        late: false,
        suggested: false,
        tick: null,
        working: false,
        ownerRetired: false,
        about: null,
        holder: "You",
        detail: "",
        line: "You",
        accessibilityLabel: title,
        mark: null,
        markText: null,
        steps: null,
        urgent: false,
      }}
      saving={false}
      onOpen={() => void navigate({ href: list + task })}
      onAct={null}
    />
  );
}

describe("a task opening while its code arrives", () => {
  it("shows the title only on the navigation the row opened and keeps its loading bars still", async () => {
    await using screen = await render(<TaskList />, { router: list });
    const row = page.getByRole("button", { name: title });
    row.element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("heading", { name: title })).toBeVisible();
    const status = page.getByRole("status", { name: "Loading task" });
    await expect.element(status).toHaveTextContent("Loading task");
    const bars = status.element().querySelectorAll("[aria-hidden]");
    expect(bars.length).toBe(3);
    for (const bar of bars) expect(getComputedStyle(bar).animationName).toBe("none");

    await screen.router!.navigate({ href: "/avalon/env-2/org-1/tasks" + task });
    await expect.element(page.getByRole("heading", { name: "W-901" })).toBeInTheDocument();
    screen.router!.history.back();
    await vi.waitFor(() => expect(screen.router!.state.location.href).toBe(list + task));
    await expect.element(page.getByRole("region", { name: "W-901" })).toBeVisible();
  });
});
