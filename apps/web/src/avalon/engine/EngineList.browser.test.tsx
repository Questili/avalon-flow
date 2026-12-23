import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import {
  AvalonOrgId,
  type EnvironmentId,
  type AvalonEngineCommand,
  type AvalonEngineListBlock,
  type AvalonEnginePageView,
  type AvalonEngineSavedView,
} from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { EngineFilterChips, EngineListFilter } from "./EngineListFilter";
import { EngineViewsMenu } from "./EngineViewsBar";
import { StillListRead, type EngineHost } from "./engineHost";
import { EnginePage, type EnginePageState } from "./EnginePage";

const makeHost = (over: Partial<EngineHost> = {}): EngineHost => ({
  target: { environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") },
  me: "person_rhea",
  people: [
    { id: "person_rhea", name: "Rhea Kapoor" },
    { id: "person_zoya", name: "Zoya Khan" },
    { id: "person_arjun", name: "Arjun Patel" },
  ],
  zone: "Asia/Kolkata",
  now: Date.parse("2026-12-22T10:05:00+05:30"),
  currency: "INR",
  country: "IN",
  online: true,
  may: true,
  ListRead: StillListRead,
  act: async () => ({ _tag: "done", seq: 419, wrote: [] }) satisfies AvalonEngineAnswer,
  saves: 0,
  open: () => undefined,
  ...over,
});

const ready = (view: AvalonEnginePageView): EnginePageState => ({
  _tag: "ready",
  page: view,
  readAt: null,
});

function Screen(props: {
  readonly view: AvalonEnginePageView;
  readonly host?: Partial<EngineHost>;
}) {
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

function FilterAndViewsHarness(props: {
  readonly block: AvalonEngineListBlock;
  readonly canShare: boolean;
  readonly onSave: (params: { readonly name: string; readonly shared: boolean }) => void;
}) {
  const [query, setQuery] = useState<AvalonViewQuery>({});
  const [saved, setSaved] = useState<ReadonlyArray<AvalonEngineSavedView>>([]);
  const [active, setActive] = useState<AvalonEngineSavedView | null>(null);
  const host = makeHost({ made: true });
  return (
    <div className="flex flex-col gap-3 bg-background p-4 text-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <EngineListFilter
          block={props.block}
          space="tasks"
          query={query}
          onChange={setQuery}
          host={host}
          showControls
        />
        <EngineViewsMenu
          label={props.block.label}
          saved={saved}
          active={active}
          dirty={false}
          canShare={props.canShare}
          disabled={false}
          saving={false}
          problem={null}
          onClearProblem={() => undefined}
          onPick={setActive}
          onSave={async (params) => {
            props.onSave({ name: params.name, shared: params.shared });
            const made: AvalonEngineSavedView = {
              id: `view_${saved.length + 1}`,
              name: params.name,
              shared: params.shared,
              ownerId: "person_rhea",
              spec: { ...query },
              canEdit: true,
              updatedAt: 1_797_919_200_000,
            };
            setSaved((prev) => [...prev, made]);
            setActive(made);
            return made;
          }}
          onDelete={async (id) => {
            setSaved((prev) => prev.filter((one) => one.id !== id));
            setActive(null);
            return true;
          }}
        />
      </div>
      <EngineFilterChips block={props.block} query={query} host={host} onChange={setQuery} />
      <pre data-testid="query-json">{JSON.stringify(query)}</pre>
    </div>
  );
}

describe("EngineList views", () => {
  it("switches among rows, board, calendar and table on a list, and moves board cards where allowed", async () => {
    const sent: AvalonEngineCommand[] = [];
    await page.viewport(1440, 900);
    await using screen = await render(
      <Screen
        view={AVALON_ENGINE_SAMPLES.taskBoard}
        host={{
          act: async (commands) => {
            sent.push(...commands);
            return { _tag: "done", seq: 419, wrote: [] };
          },
        }}
      />,
    );

    const listSection = () =>
      screen.container.querySelector<HTMLElement>(
        'section[data-avalon-block][data-avalon-layout]:not([data-avalon-layout="figure"])',
      )!;
    expect(listSection().dataset.avalonLayout).toBe("board");

    // Switch to Table
    await screen.getByRole("button", { name: /View:.*Board/ }).click();
    await page.getByRole("menuitemradio", { name: "Table" }).click();
    await expect.poll(() => listSection().dataset.avalonLayout).toBe("table");
    await expect.element(screen.getByRole("table")).toBeVisible();

    // Switch to Calendar
    await screen.getByRole("button", { name: /View:.*Table/ }).click();
    await page.getByRole("menuitemradio", { name: "Calendar" }).click();
    await expect.poll(() => listSection().dataset.avalonLayout).toBe("calendar");

    // Switch to List (rows)
    await screen.getByRole("button", { name: /View:.*Calendar/ }).click();
    await page.getByRole("menuitemradio", { name: "List" }).click();
    await expect.poll(() => listSection().dataset.avalonLayout).toBe("rows");

    // Switch back to Board and move a card by keyboard where allowed
    await screen.getByRole("button", { name: /View:.*List/ }).click();
    await page.getByRole("menuitemradio", { name: "Board" }).click();
    await expect.poll(() => listSection().dataset.avalonLayout).toBe("board");

    const card = screen.container.querySelector<HTMLElement>('[data-avalon-row="tasks:2"]')!;
    card.focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => sent).toEqual([{ do: "move", id: "tasks:2", rev: 1, by: "start" }]);

    // Verify mobile 390px viewport in light & dark mode keeps the page free of horizontal overflow
    await page.viewport(390, 844);
    await screen.getByRole("button", { name: /View:.*Board/ }).click();
    await page.getByRole("menuitemradio", { name: "Table" }).click();
    await expect.poll(() => listSection().dataset.avalonLayout).toBe("table");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    document.documentElement.classList.add("dark");
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    document.documentElement.classList.remove("dark");
  });

  it("puts a calendar's day in order of time, and says each time", async () => {
    const at = new Map([
      ["tasks:1", "2026-12-24T14:00"],
      ["tasks:2", "2026-12-24T09:30"],
    ]);
    const timed = <B extends AvalonEnginePageView["blocks"][number]>(block: B): B =>
      block._tag !== "list"
        ? block
        : {
            ...block,
            views: ["rows", "calendar"],
            on: "due",
            lanes: undefined,
            columns: block.columns.map((one) =>
              one.name === "due" ? { ...one, type: { _tag: "date", time: true } } : one,
            ),
            rows: block.rows
              .filter((row) => at.has(row.id))
              .map((row) => ({ ...row, cells: { ...row.cells, due: at.get(row.id)! } })),
          };
    const view = AVALON_ENGINE_SAMPLES.taskBoard;
    await page.viewport(1440, 900);
    await using screen = await render(
      <Screen view={{ ...view, blocks: view.blocks.map(timed) }} />,
    );
    await screen.getByRole("button", { name: /View:.*List/ }).click();
    await page.getByRole("menuitemradio", { name: "Calendar" }).click();
    const rows = () =>
      [...screen.container.querySelectorAll<HTMLElement>("[data-avalon-row]")].map((row) => [
        row.dataset.avalonRow,
        /9:30|2:00/.exec(row.innerText)?.[0],
      ]);
    await expect.poll(rows).toEqual([
      ["tasks:2", "9:30"],
      ["tasks:1", "2:00"],
    ]);
  });

  it("filters by date, blank, group and sort, renders human chips, and saves personal or shared views", async () => {
    await page.viewport(1440, 900);
    const listBlock = AVALON_ENGINE_SAMPLES.taskBoard.blocks.find(
      (b): b is AvalonEngineListBlock => b._tag === "list",
    )!;
    const savedCalls: Array<{ readonly name: string; readonly shared: boolean }> = [];
    await using screen = await render(
      <FilterAndViewsHarness
        block={listBlock}
        canShare
        onSave={(params) => savedCalls.push(params)}
      />,
    );

    // Open Filter popover, select Due tab, pick "Before today", verify chip shows "Due: Before today"
    await screen.getByRole("button", { name: "Filter" }).click();
    await page.getByRole("tab", { name: "Due" }).click();
    await page.getByRole("button", { name: "Before today" }).click();
    await expect.element(screen.getByRole("button", { name: /Due: Before today/ })).toBeVisible();

    // Switch Due filter to Blank and verify chip updates to "Due: Blank"
    await page.getByRole("button", { name: "Blank", exact: true }).click();
    await expect.element(screen.getByRole("button", { name: /Due: Blank/ })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    // Group by Due and Sort by Due
    await screen.getByRole("button", { name: "Group by" }).click();
    await page.getByRole("menuitemradio", { name: "Due" }).click();
    await screen.getByRole("button", { name: "Sort by" }).click();
    await page.getByRole("menuitemradio", { name: "Due, earliest first" }).click();

    // Save view for everyone (owner sees "For everyone" switch)
    await screen.getByRole("button", { name: /Saved views/ }).click();
    await page.getByRole("menuitem", { name: "Save current view…" }).click();
    const dialog = page.getByRole("dialog", { name: "Save view" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Undated tasks");
    await dialog.getByRole("switch", { name: "For everyone" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => savedCalls).toEqual([{ name: "Undated tasks", shared: true }]);
    await expect
      .element(screen.getByRole("button", { name: /Saved view: Undated tasks/ }))
      .toBeVisible();

    // Clear the active filter chip
    await screen.getByRole("button", { name: /Remove filter Due: Blank/ }).click();
    await expect
      .poll(() => screen.getByTestId("query-json").element().textContent)
      .not.toContain("filters");
  });

  it("hides 'For everyone' when a non-owner saves a personal view", async () => {
    await page.viewport(1440, 900);
    const listBlock = AVALON_ENGINE_SAMPLES.taskBoard.blocks.find(
      (b): b is AvalonEngineListBlock => b._tag === "list",
    )!;
    const savedCalls: Array<{ readonly name: string; readonly shared: boolean }> = [];
    await using screen = await render(
      <FilterAndViewsHarness
        block={listBlock}
        canShare={false}
        onSave={(params) => savedCalls.push(params)}
      />,
    );

    await screen.getByRole("button", { name: /Saved views/ }).click();
    await page.getByRole("menuitem", { name: "Save current view…" }).click();
    const dialog = page.getByRole("dialog", { name: "Save view" });
    await expect
      .element(dialog.getByRole("switch", { name: "For everyone" }))
      .not.toBeInTheDocument();
    await dialog.getByRole("textbox", { name: "Name" }).fill("My focus");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => savedCalls).toEqual([{ name: "My focus", shared: false }]);
  });
});
