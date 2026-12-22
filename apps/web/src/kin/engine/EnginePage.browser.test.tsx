import { KIN_ENGINE_SAMPLES } from "@t3tools/client-runtime/kin/engine/samples";
import {
  KinOrgId,
  type EnvironmentId,
  type KinEngineCommand,
  type KinEnginePageView,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
import { StillListRead, type EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";

const makeHost = (over: Partial<EngineHost> = {}): EngineHost => ({
  target: { environmentId: "env" as EnvironmentId, orgId: KinOrgId.make("org") },
  me: "person_rhea",
  people: [
    { id: "person_rhea", name: "Rhea Kapoor" },
    { id: "person_zoya", name: "Zoya Khan" },
    { id: "person_arjun", name: "Arjun Patel" },
  ],
  zone: "Asia/Kolkata",
  now: Date.parse("2026-12-22T10:05:00+05:30"),
  currency: "INR",
  online: true,
  may: true,
  ListRead: StillListRead,
  act: async () => ({ _tag: "done", seq: 419, wrote: [] }),
  saves: 0,
  open: () => undefined,
  ...over,
});

const ready = (view: KinEnginePageView): EnginePageState => ({
  _tag: "ready",
  page: view,
  readAt: null,
});

function Screen(props: { readonly view: KinEnginePageView; readonly host?: Partial<EngineHost> }) {
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <EnginePage
        state={ready(props.view)}
        record={null}
        host={makeHost(props.host)}
        main={false}
      />
    </div>
  );
}

describe("EnginePage", () => {
  it("says which field is missing, keeps the keyboard there, and sends once it is filled", async () => {
    const sent: KinEngineCommand[] = [];
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.emptySpace}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    await screen.getByRole("button", { name: "Add item" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Add item" });
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect.element(dialog.getByText("Fill this in.")).toBeVisible();
    const name = dialog.getByRole("textbox", { name: "Name" });
    await expect.element(name).toHaveFocus();
    expect(sent).toEqual([]);
    await userEvent.keyboard("Blue thread{Enter}");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual({ do: "add", kind: "items", with: { name: "Blue thread" } });
  });

  it("shows why a move is refused, and opens the record that would let it through", async () => {
    const opened: string[] = [];
    const refused: KinEngineAnswer = {
      _tag: "refused",
      say: "Finish every step before this task is done.",
      step: 0,
      fix: [{ id: "steps:4", kind: "steps", rev: 1, title: "Check the size", cells: {}, can: [] }],
    };
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.projectPage}
        host={{ act: async () => refused, open: (row) => opened.push(row?.id ?? "") }}
      />,
    );
    await screen.getByRole("button", { name: /Mark done: Photograph the new menu/ }).click();
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByRole("alert"))
      .toHaveTextContent("Finish every step before this task is done.");
    await dialog.getByRole("button", { name: "Check the size" }).click();
    expect(opened).toEqual(["steps:4"]);
  });

  it("moves a board's card with the keyboard, by the move that ends in that lane", async () => {
    const sent: KinEngineCommand[] = [];
    await page.viewport(1440, 900);
    await using screen = await render(
      <Screen
        view={KIN_ENGINE_SAMPLES.taskBoard}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );
    const card = screen.container.querySelector<HTMLElement>('[data-kin-row="tasks:2"]')!;
    card.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent).toEqual([{ do: "move", id: "tasks:2", rev: 1, by: "start" }]);
    await expect.element(card).toHaveFocus();
  });
});
