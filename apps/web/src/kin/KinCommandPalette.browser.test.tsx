import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The palette's code arrives only when the test lets it, as on a slow link.
const code = vi.hoisted(() => {
  let arrive = () => undefined as void;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrived, arrive: () => arrive() };
});
vi.mock(import("../components/CommandPalette"), async (importOriginal) => {
  await code.arrived;
  return importOriginal();
});

import { act, render } from "../../test/render";
import { dispatchCommandPalette, useCommandPaletteStore } from "../commandPaletteStore";
import { CommandPalette } from "./KinCommandPalette";

const SEARCH = "Search commands, projects, and threads...";

describe("the palette opened before its code arrives", () => {
  it("takes what is typed at once and carries it into the palette, for that opening only", async () => {
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    await act(() => dispatchCommandPalette({ _tag: "SetOpen", open: true }));
    await expect.element(page.getByPlaceholder(SEARCH)).toHaveFocus();
    await userEvent.keyboard("money");
    expect(page.getByTestId("command-palette").query()).toBeNull();

    await act(() => code.arrive());
    await expect.element(page.getByTestId("command-palette")).toBeVisible();
    await expect.element(page.getByPlaceholder(SEARCH)).toHaveValue("money");

    await act(() => dispatchCommandPalette({ _tag: "SetOpen", open: false }));
    await expect.element(page.getByTestId("command-palette")).not.toBeInTheDocument();
    await act(() => dispatchCommandPalette({ _tag: "SetOpen", open: true }));
    await expect.element(page.getByPlaceholder(SEARCH)).toHaveValue("");
  });
});
