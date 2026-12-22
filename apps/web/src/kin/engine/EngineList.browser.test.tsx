import { KIN_ENGINE_SAMPLES } from "@t3tools/client-runtime/kin/engine/samples";
import type { KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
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
  act: async () => ({ _tag: "done", seq: 419, wrote: [] }) satisfies KinEngineAnswer,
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

describe("EngineList views", () => {
  it("switches among rows, board, calendar and table on a list, and moves board cards only where allowed", async () => {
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

    const section = () => screen.container.querySelector<HTMLElement>("[data-kin-layout]")!;
    expect(section().dataset.kinLayout).toBe("board");

    // Switch to Table
    await screen.getByRole("button", { name: /View:.*Board/ }).click();
    await page.getByRole("menuitemradio", { name: "Table" }).click();
    await expect.poll(() => section().dataset.kinLayout).toBe("table");
    await expect.element(screen.getByRole("table")).toBeVisible();

    // Switch to Calendar
    await screen.getByRole("button", { name: /View:.*Table/ }).click();
    await page.getByRole("menuitemradio", { name: "Calendar" }).click();
    await expect.poll(() => section().dataset.kinLayout).toBe("calendar");

    // Switch to Rows
    await screen.getByRole("button", { name: /View:.*Calendar/ }).click();
    await page.getByRole("menuitemradio", { name: "Rows" }).click();
    await expect.poll(() => section().dataset.kinLayout).toBe("rows");

    // Switch back to Board and move a card by keyboard where allowed
    await screen.getByRole("button", { name: /View:.*Rows/ }).click();
    await page.getByRole("menuitemradio", { name: "Board" }).click();
    await expect.poll(() => section().dataset.kinLayout).toBe("board");

    const card = screen.container.querySelector<HTMLElement>('[data-kin-row="tasks:2"]')!;
    card.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent).toEqual([{ do: "move", id: "tasks:2", rev: 1, by: "start" }]);
  });
});
