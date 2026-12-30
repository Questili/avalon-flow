import { RegistryContext } from "@effect/atom-react";
import { it as effectIt } from "@effect/vitest";
import { useAvalonAccepted } from "@t3tools/client-runtime/avalon/engine/accepted";
import { makeAvalonEngineColumnHooks } from "@t3tools/client-runtime/avalon/engine/column";
import { avalonOwnSaved } from "@t3tools/client-runtime/avalon/engine/own";
import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonViewQuery } from "@t3tools/client-runtime/avalon/engine/lists";
import { makeAvalonEngineViewsHooks } from "@t3tools/client-runtime/avalon/engine/views";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { AuthSessionState } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCommand,
  AvalonEngineListBlock,
  AvalonEnginePageView,
} from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineSavedView,
  AvalonEngineViewQueryResult,
} from "@t3tools/contracts/avalonEngineViews";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { EngineFilterChips, EngineListFilter } from "./EngineListFilter";
import { EngineViewsMenu } from "./EngineViewsBar";
import { LiveListRead, StillListRead, type EngineHost, type EngineListRead } from "./engineHost";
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
          spaceName="Tasks Space"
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

  it("keeps a table's amounts and menus in reach where it has little room on a wide screen", async () => {
    await page.viewport(1440, 900);
    const shown = (width: number) => (
      <div style={{ width }}>
        <Screen view={AVALON_ENGINE_SAMPLES.taskBoard} />
      </div>
    );
    await using screen = await render(shown(420));
    await screen.getByRole("button", { name: /View:.*Board/ }).click();
    await page.getByRole("menuitemradio", { name: "Table" }).click();
    await expect.element(screen.getByRole("table")).toBeVisible();
    const surface = screen.getByRole("table").element().parentElement!;
    const cut = () => surface.scrollWidth - surface.clientWidth;
    expect(cut()).toBe(0);
    await screen.rerender(shown(760));
    await expect
      .poll(() => cut() <= 0 || getComputedStyle(surface).overflowX === "auto")
      .toBe(true);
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

    // Deleting a shared view requires confirmation naming the view & Space.
    await screen.getByRole("button", { name: /Saved view: Undated tasks/ }).click();
    await page.getByRole("menuitem", { name: 'Remove "Undated tasks"' }).click();
    const confirmDialog = page.getByRole("dialog", { name: /Remove “Undated tasks”\?/ });
    await expect.element(confirmDialog).toBeVisible();
    await expect.element(confirmDialog.getByText(/Tasks Space/)).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Cancel" }).click();
    await expect
      .element(screen.getByRole("button", { name: /Saved view: Undated tasks/ }))
      .toBeVisible();
    // Confirming actually deletes the shared view.
    await screen.getByRole("button", { name: /Saved view: Undated tasks/ }).click();
    await page.getByRole("menuitem", { name: 'Remove "Undated tasks"' }).click();
    await page
      .getByRole("dialog", { name: /Remove “Undated tasks”\?/ })
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await expect
      .element(screen.getByRole("button", { name: /Saved view: Undated tasks/ }))
      .not.toBeInTheDocument();

    // Clear the active filter chip
    await screen.getByRole("button", { name: /Remove filter Due: Blank/ }).click();
    await expect
      .poll(() => screen.getByTestId("query-json").element().textContent)
      .not.toContain("filters");
  });

  it("empties an open amount filter once it is cleared, and never drops an end it can't read", async () => {
    await page.viewport(1440, 900);
    const listBlock = AVALON_ENGINE_SAMPLES.invoiceList.blocks.find(
      (b): b is AvalonEngineListBlock => b._tag === "list",
    )!;
    const amount = listBlock.columns.find((one) => one.type._tag === "money")!;
    await using screen = await render(
      <FilterAndViewsHarness block={listBlock} canShare={false} onSave={() => undefined} />,
    );
    const asked = () =>
      (JSON.parse(screen.getByTestId("query-json").element().textContent) as AvalonViewQuery)
        .filters;
    await screen.getByRole("button", { name: "Filter" }).click();
    await page.getByRole("tab", { name: amount.label, exact: true }).click();
    const least = page.getByRole("textbox", { name: `${amount.label} at least` });
    const most = page.getByRole("textbox", { name: `${amount.label} at most` });
    const apply = page.getByRole("button", { name: "Apply" });
    await least.fill("100");
    await most.fill("500");
    await apply.click();
    const applied = [{ name: amount.name, min: 10_000, max: 50_000 }];
    await expect.poll(asked).toEqual(applied);

    await least.fill("lots");
    await expect.element(page.getByText("Type a number.")).toBeVisible();
    await expect.element(apply).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(asked()).toEqual(applied);

    await page.getByRole("button", { name: "Clear all" }).click();
    await expect.poll(asked).toBeUndefined();
    await expect.element(least).toHaveValue("");
    await expect.element(most).toHaveValue("");

    await least.fill("100");
    await apply.click();
    await expect.poll(asked).toEqual([{ name: amount.name, min: 10_000 }]);
    await page.getByRole("dialog").getByRole("button", { name: "Clear", exact: true }).click();
    await expect.poll(asked).toBeUndefined();
    await expect.element(least).toHaveValue("");
  });

  it("leaves reading a live list to the list itself, whatever words it opens with", async () => {
    const block = AVALON_ENGINE_SAMPLES.taskBoard.blocks.find(
      (b): b is AvalonEngineListBlock => b._tag === "list",
    )!;
    const { target } = makeHost();
    const place = { space: "tasks", screen: "home" };
    const start = { search: "inv" };
    let read: EngineListRead | undefined;
    await using _screen = await render(
      <LiveListRead target={target} place={place} block={block} seq={7} start={start} saves={0}>
        {(given) => {
          read = given;
          return null;
        }}
      </LiveListRead>,
    );
    // Waiting here would be a second read, still asking for these words once others are typed.
    expect(read).toMatchObject({ block, place, seq: 7, query: start, loading: false });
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

    // Removing a personal view stays immediate (no confirmation dialog).
    await screen.getByRole("button", { name: /Saved view: My focus/ }).click();
    await page.getByRole("menuitem", { name: 'Remove "My focus"' }).click();
    await expect
      .element(screen.getByRole("button", { name: /Saved view: My focus/ }))
      .not.toBeInTheDocument();
  });

  effectIt.live(
    "catches up a filtered list when the page advances after a failed speculative query with no subsequent event, and clears accepted rows on release",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          class QueryFailed extends Schema.TaggedError<QueryFailed>()("QueryFailed", {
            message: Schema.String,
          }) {}

          const environmentId = EnvironmentId.make("env-views-catchup");
          const orgId = AvalonOrgId.make("org-views-catchup");
          const registry = AtomRegistry.make();
          yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

          const listBlock = AVALON_ENGINE_SAMPLES.taskBoard.blocks.find(
            (b): b is AvalonEngineListBlock => b._tag === "list",
          )!;
          const initialRow = { ...listBlock.rows[0]!, id: "tasks:1", rev: 1 };
          const updatedRow = { ...initialRow, rev: 2 };
          const makeBlock = (rows: ReadonlyArray<typeof initialRow>): AvalonEngineListBlock => ({
            ...listBlock,
            rows,
            count: rows.length,
          });
          let phase: "initial" | "fail" | "updated" = "initial";
          let queryCalls = 0;
          const client = {
            "avalon.engine.views.list": () =>
              Effect.succeed({
                views: ["rows"],
                boardBy: undefined,
                calendarOn: undefined,
                many: "tasks",
                saved: [],
                canShare: false,
              }),
            "avalon.engine.views.query": (): Effect.Effect<
              AvalonEngineViewQueryResult,
              QueryFailed
            > => {
              queryCalls += 1;
              if (phase === "fail") {
                return Effect.fail(new QueryFailed({ message: "Temporary query error" }));
              }
              return Effect.succeed({
                block: makeBlock(phase === "initial" ? [initialRow] : []),
                views: ["rows"],
                boardBy: undefined,
                calendarOn: undefined,
                many: "tasks",
              });
            },
          };
          const target = new PrimaryConnectionTarget({
            environmentId,
            label: "Catchup test host",
            httpBaseUrl: "https://host.example.test",
            wsBaseUrl: "wss://host.example.test",
          });
          const sessionState: AuthSessionState = {
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test",
            },
            scopes: [AuthAvalonChatScope],
            permissions: [AuthAvalonChatScope],
          };
          const connState: SupervisorConnectionState = {
            ...AVAILABLE_CONNECTION_STATE,
            desired: true,
            network: "online",
            phase: "connected",
            attempt: 1,
            generation: 1,
          };
          const prepared: PreparedConnection = {
            environmentId,
            label: "Catchup test host",
            target,
            httpBaseUrl: target.httpBaseUrl,
            socketUrl: target.wsBaseUrl,
            httpAuthorization: null,
          };
          const stateRef = yield* SubscriptionRef.make<SupervisorConnectionState>(connState);
          const sessionRef = yield* SubscriptionRef.make(
            Option.some({
              client,
              ready: Effect.void,
              probe: Effect.void,
              inboundFrames: Effect.succeed(0),
              awaitingReply: Effect.succeed(false),
              closed: Effect.never,
              initialConfig: Effect.never,
              subscribeServerConfig: () => Stream.never,
            }),
          );
          const preparedRef = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
            Option.some(prepared),
          );
          const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
            target,
            state: stateRef,
            session: sessionRef as never,
            prepared: preparedRef,
            connect: Effect.void,
            disconnect: Effect.void,
            retryNow: Effect.void,
          });
          const registryService = {
            run: <A, E>(
              _id: EnvironmentId,
              eff: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Effect.provideService(eff, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
            followStream: <A, E>(
              _id: EnvironmentId,
              stream: Stream.Stream<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Stream.provideService(
                stream,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            stateChanges: () => SubscriptionRef.changes(stateRef),
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
          const runtime = Atom.runtime(
            Layer.mergeAll(
              Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.succeed(
                    HttpClientResponse.fromWeb(
                      request,
                      new Response(JSON.stringify(sessionState), {
                        status: 200,
                        headers: { "content-type": "application/json" },
                      }),
                    ),
                  ),
                ),
              ),
            ),
          );
          const liveViewerAtom = Atom.make({ viewer: "dev", atom: Atom.make(null as never) });
          const { useAvalonEngineViews } = makeAvalonEngineViewsHooks({
            runtime,
            registry,
            avalonClient: { liveViewer: () => liveViewerAtom },
            avalonHostConnected: () => true,
            useLiveActive: () => true,
            newId: () => "req-1",
          } as never);

          function Harness(props: { readonly base: AvalonEngineListBlock; readonly seq: number }) {
            const views = useAvalonEngineViews({
              target: { environmentId, orgId },
              viewer: "dev",
              place: { space: "tasks", screen: "home" },
              base: props.base,
              seq: props.seq,
              start: { filters: [{ name: "stage", is: ["open"] }] },
              saves: 0,
            });
            const accepted = useAvalonAccepted(props.seq, [views], true);
            return (
              <div>
                <span data-testid="rows">{views.block.rows.map((r) => r.id).join(",")}</span>
                <span data-testid="failed">{views.failed === null ? "ok" : "failed"}</span>
                <span data-testid="accepted">{accepted.rows.size}</span>
                <button
                  type="button"
                  onClick={() => {
                    accepted.start("tasks:1", true);
                    accepted.answered("tasks:1", {
                      _tag: "done",
                      seq: 11,
                      wrote: [{ id: "tasks:1", kind: "tasks", rev: 2 }],
                    });
                  }}
                >
                  Accept
                </button>
                <button type="button" onClick={() => accepted.clear()}>
                  Clear accepted
                </button>
              </div>
            );
          }

          yield* Effect.promise(async () => {
            const base10 = makeBlock([initialRow]);
            await using screen = await render(
              <RegistryContext.Provider value={registry}>
                <Harness base={base10} seq={10} />
              </RegistryContext.Provider>,
            );
            await expect.poll(() => queryCalls).toBeGreaterThan(0);
            await expect.element(screen.getByTestId("rows")).toHaveTextContent("tasks:1");
            await expect.element(screen.getByTestId("failed")).toHaveTextContent("ok");

            // Track an accepted row and verify clear() removes it even while list is stale.
            await screen.getByRole("button", { name: "Accept" }).click();
            await expect.element(screen.getByTestId("accepted")).toHaveTextContent("1");

            // Own save triggers a speculative query that fails.
            phase = "fail";
            const callsBeforeSave = queryCalls;
            avalonOwnSaved(
              registry,
              { environmentId, orgId },
              { seq: 11, wrote: [{ id: "tasks:1" }] },
            );
            await expect.poll(() => queryCalls).toBeGreaterThan(callsBeforeSave);
            await expect.element(screen.getByTestId("failed")).toHaveTextContent("failed");

            // Page catches up to seq 11 with no subsequent event: filtered query re-runs and recovers.
            phase = "updated";
            const callsAfterFail = queryCalls;
            const base11 = makeBlock([updatedRow]);
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <Harness base={base11} seq={11} />
              </RegistryContext.Provider>,
            );
            await expect.poll(() => queryCalls).toBeGreaterThan(callsAfterFail);
            await expect.element(screen.getByTestId("failed")).toHaveTextContent("ok");
            await expect.element(screen.getByTestId("rows")).toHaveTextContent("");

            // Explicit clear empties the accepted map immediately.
            await screen.getByRole("button", { name: "Clear accepted" }).click();
            await expect.element(screen.getByTestId("accepted")).toHaveTextContent("0");
          });
        }),
      ),
  );

  effectIt.live(
    "never displays prior filter rows when a new filter fails, keeps user edits over delayed metadata, releases held rows on refresh, and reconciles vanished column rows & refresh failures",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          class QueryFailed extends Schema.TaggedError<QueryFailed>()("QueryFailed", {
            message: Schema.String,
          }) {}

          const environmentId = EnvironmentId.make("env-views-truth");
          const orgId = AvalonOrgId.make("org-views-truth");
          const registry = AtomRegistry.make();
          yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

          const listBlock = AVALON_ENGINE_SAMPLES.taskBoard.blocks.find(
            (b): b is AvalonEngineListBlock => b._tag === "list",
          )!;
          const baseRow = listBlock.rows[0]!;
          const textCol = listBlock.columns.find((c) => c.type._tag === "text" && c.editable)!;
          const redRow = { ...baseRow, id: "tasks:red", title: "Red task", rev: 1 };
          const goneRow = {
            ...baseRow,
            id: "tasks:gone",
            title: "Gone task",
            rev: 1,
            cells: { ...baseRow.cells, [textCol.name]: "old-gone" },
            can: ["edit"],
          };
          const stillRow = {
            ...baseRow,
            id: "tasks:still",
            title: "Still task",
            rev: 1,
            cells: { ...baseRow.cells, [textCol.name]: "old-still" },
            can: ["edit"],
          };
          const newRow = {
            ...baseRow,
            id: "tasks:new",
            title: "New task",
            rev: 1,
            cells: { ...baseRow.cells, [textCol.name]: "old-new" },
            can: ["edit"],
          };
          const makeBlock = (rows: ReadonlyArray<typeof baseRow>): AvalonEngineListBlock => ({
            ...listBlock,
            rows,
            count: rows.length,
          });

          let releaseMeta: (() => void) | null = null;
          const metaGate = new Promise<void>((resolve) => {
            releaseMeta = resolve;
          });
          let redPhase: "ok" | "fail-same-key" | "updated" = "ok";
          let columnPhase:
            | "initial"
            | "refreshed"
            | "fail-later"
            | "revalidate-drop"
            | "snapshot-gate"
            | "conflict"
            | "retype-after-own-save" = "initial";
          let releaseRevalidate: (() => void) | null = null;
          let revalidateGate: Promise<void> | null = null;
          let releaseApply: (() => void) | null = null;
          let applyGate: Promise<void> | null = null;
          let keepCalls = 0;
          let manyCheckCalls = 0;
          let manyApplyCalls = 0;
          const appliedValues: Array<
            ReadonlyArray<{ readonly id: string; readonly value: unknown }>
          > = [];

          const client = {
            "avalon.engine.views.list": () =>
              Effect.promise(async () => {
                await metaGate;
                return {
                  views: ["rows"],
                  boardBy: undefined,
                  calendarOn: undefined,
                  many: "tasks",
                  saved: [
                    {
                      id: "saved-stale",
                      name: "Stale kept view",
                      shared: false,
                      ownerId: "dev",
                      spec: {
                        search: "stale-from-server",
                        filters: [{ name: "stage", is: ["done"] }],
                      },
                      canEdit: true,
                      updatedAt: 1,
                    },
                  ],
                  kept: { viewId: "saved-stale" },
                  canShare: false,
                };
              }),
            "avalon.engine.views.keep": () => {
              keepCalls += 1;
              return Effect.void;
            },
            "avalon.engine.views.query": (input: {
              readonly block?: string;
              readonly filters?: ReadonlyArray<{ readonly is?: ReadonlyArray<string | null> }>;
            }): Effect.Effect<AvalonEngineViewQueryResult, QueryFailed> => {
              if (input.block === "col.block") {
                if (columnPhase === "fail-later") {
                  return Effect.fail(new QueryFailed({ message: "Column refresh failed" }));
                }
                if (columnPhase === "snapshot-gate") {
                  return Effect.promise(async () => {
                    if (revalidateGate !== null) await revalidateGate;
                    return {
                      block: makeBlock([
                        { ...stillRow, rev: 3 },
                        { ...newRow, rev: 1 },
                      ]),
                      views: ["rows"],
                      boardBy: undefined,
                      calendarOn: undefined,
                      many: "tasks",
                    };
                  });
                }
                const rows =
                  columnPhase === "initial"
                    ? [goneRow, stillRow]
                    : columnPhase === "refreshed"
                      ? [{ ...stillRow, rev: 2 }, newRow]
                      : columnPhase === "conflict"
                        ? [
                            {
                              ...newRow,
                              rev: 4,
                              cells: { ...newRow.cells, [textCol.name]: "colleague-edit" },
                            },
                          ]
                        : columnPhase === "retype-after-own-save"
                          ? [
                              {
                                ...newRow,
                                rev: 5,
                                cells: { ...newRow.cells, [textCol.name]: "typed-after-save" },
                              },
                            ]
                          : [newRow];
                return Effect.succeed({
                  block: makeBlock(rows),
                  views: ["rows"],
                  boardBy: undefined,
                  calendarOn: undefined,
                  many: "tasks",
                });
              }
              const stage = input.filters?.[0]?.is?.[0];
              if (stage === "blue") {
                return Effect.fail(new QueryFailed({ message: "Blue filter failed" }));
              }
              if (stage === "red") {
                if (redPhase === "fail-same-key") {
                  return Effect.fail(new QueryFailed({ message: "Temporary red refresh error" }));
                }
                const rows = redPhase === "updated" ? [redRow, newRow] : [redRow];
                return Effect.succeed({
                  block: makeBlock(rows),
                  views: ["rows"],
                  boardBy: undefined,
                  calendarOn: undefined,
                  many: "tasks",
                });
              }
              return Effect.succeed({
                block: makeBlock([redRow]),
                views: ["rows"],
                boardBy: undefined,
                calendarOn: undefined,
                many: "tasks",
              });
            },
            "avalon.engine.many.check": (input: {
              readonly change?: { readonly values?: ReadonlyArray<unknown> };
            }) => {
              manyCheckCalls += 1;
              const changes = input.change?.values?.length ?? 0;
              return Effect.succeed({
                changes,
                same: 0,
                what: `${changes} task`,
                stays: [],
                notices: [],
                undo: { can: true },
                fingerprint: `fp-${manyCheckCalls}`,
              });
            },
            "avalon.engine.many.apply": (input: {
              readonly change?: {
                readonly values?: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
              };
            }) =>
              Effect.promise(async () => {
                if (applyGate !== null) await applyGate;
                manyApplyCalls += 1;
                const vals = input.change?.values ?? [];
                appliedValues.push(vals);
                return {
                  batch: `batch-${manyApplyCalls}`,
                  changes: vals.length,
                  undo: true,
                };
              }),
          };

          const target = new PrimaryConnectionTarget({
            environmentId,
            label: "Truthfulness test host",
            httpBaseUrl: "https://host.example.test",
            wsBaseUrl: "wss://host.example.test",
          });
          const sessionState: AuthSessionState = {
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test",
            },
            scopes: [AuthAvalonChatScope],
            permissions: [AuthAvalonChatScope],
          };
          const connState: SupervisorConnectionState = {
            ...AVAILABLE_CONNECTION_STATE,
            desired: true,
            network: "online",
            phase: "connected",
            attempt: 1,
            generation: 1,
          };
          const prepared: PreparedConnection = {
            environmentId,
            label: "Truthfulness test host",
            target,
            httpBaseUrl: target.httpBaseUrl,
            socketUrl: target.wsBaseUrl,
            httpAuthorization: null,
          };
          const stateRef = yield* SubscriptionRef.make<SupervisorConnectionState>(connState);
          const sessionRef = yield* SubscriptionRef.make(
            Option.some({
              client,
              ready: Effect.void,
              probe: Effect.void,
              inboundFrames: Effect.succeed(0),
              awaitingReply: Effect.succeed(false),
              closed: Effect.never,
              initialConfig: Effect.never,
              subscribeServerConfig: () => Stream.never,
            }),
          );
          const preparedRef = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
            Option.some(prepared),
          );
          const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
            target,
            state: stateRef,
            session: sessionRef as never,
            prepared: preparedRef,
            connect: Effect.void,
            disconnect: Effect.void,
            retryNow: Effect.void,
          });
          const registryService = {
            run: <A, E>(
              _id: EnvironmentId,
              eff: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Effect.provideService(eff, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
            followStream: <A, E>(
              _id: EnvironmentId,
              stream: Stream.Stream<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Stream.provideService(
                stream,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            stateChanges: () => SubscriptionRef.changes(stateRef),
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
          const runtime = Atom.runtime(
            Layer.mergeAll(
              Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.succeed(
                    HttpClientResponse.fromWeb(
                      request,
                      new Response(JSON.stringify(sessionState), {
                        status: 200,
                        headers: { "content-type": "application/json" },
                      }),
                    ),
                  ),
                ),
              ),
            ),
          );
          const liveViewerAtom = Atom.make({ viewer: "dev", atom: Atom.make(null as never) });
          const hookApp = {
            runtime,
            registry,
            avalonClient: { liveViewer: () => liveViewerAtom },
            avalonHostConnected: () => true,
            useLiveActive: () => true,
            newId: () => "req-1",
          } as never;
          const { useAvalonEngineViews } = makeAvalonEngineViewsHooks(hookApp);
          const { useAvalonColumn } = makeAvalonEngineColumnHooks(hookApp);

          function ViewsHarness(props: { readonly seq: number }) {
            const views = useAvalonEngineViews({
              target: { environmentId, orgId },
              viewer: "dev",
              place: { space: "tasks", screen: "home" },
              base: makeBlock([baseRow]),
              seq: props.seq,
              saves: 0,
            });
            return (
              <div>
                <span data-testid="v-rows">{views.block.rows.map((r) => r.id).join(",")}</span>
                <span data-testid="v-count">{views.block.count}</span>
                <span data-testid="v-matched">{String(views.matched)}</span>
                <span data-testid="v-failed">{views.failed === null ? "ok" : "failed"}</span>
                <span data-testid="v-fresh">{views.fresh}</span>
                <span data-testid="v-saved">{views.saved.map((one) => one.id).join(",")}</span>
                <span data-testid="v-query">{JSON.stringify(views.query)}</span>
                <button
                  type="button"
                  onClick={() => views.setQuery({ filters: [{ name: "stage", is: ["red"] }] })}
                >
                  Filter Red
                </button>
                <button
                  type="button"
                  onClick={() => views.setQuery({ filters: [{ name: "stage", is: ["blue"] }] })}
                >
                  Filter Blue
                </button>
                <button type="button" onClick={() => views.hold()}>
                  Hold
                </button>
                <button type="button" onClick={() => views.refresh()}>
                  Pull Refresh
                </button>
              </div>
            );
          }

          let columnDoneCalls = 0;
          function ColumnHarness(props: { readonly seq: number }) {
            const col = useAvalonColumn({
              target: { environmentId, orgId },
              draftKey: "draft-col-test",
              place: { space: "tasks", screen: "home" },
              block: { id: "col.block" },
              column: textCol,
              query: {},
              seq: props.seq,
              online: true,
              context: { currency: "INR", m: mSource },
              look: { now: Date.parse("2026-12-22T10:05:00+05:30"), m: mSource },
              onSaved: () => undefined,
              onDone: () => {
                columnDoneCalls += 1;
              },
            });
            const newBox = col.rows?.find((r) => r.id === "tasks:new");
            const newState = newBox === undefined ? null : col.boxOf(newBox);
            return (
              <div>
                <span data-testid="c-rows">{(col.rows ?? []).map((r) => r.id).join(",")}</span>
                <span data-testid="c-count">{col.count}</span>
                <span data-testid="c-saving">{String(col.saving)}</span>
                <span data-testid="c-missing">
                  {col.missing.map((one) => `${one.id}:${one.title}`).join(",")}
                </span>
                <span data-testid="c-stale">{col.stale === null ? "ok" : "failed"}</span>
                <span data-testid="c-new-moved">{newState?.moved ?? "none"}</span>
                <span data-testid="c-new-problem">{newState?.problem ?? "ok"}</span>
                <button
                  type="button"
                  onClick={() => {
                    const gone = col.rows?.find((r) => r.id === "tasks:gone");
                    const still = col.rows?.find((r) => r.id === "tasks:still");
                    if (gone) col.put(gone, "edited-gone");
                    if (still) col.put(still, "edited-still");
                  }}
                >
                  Edit Both
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const row = col.rows?.find((r) => r.id === "tasks:new");
                    if (row) col.put(row, "typed-after-save");
                  }}
                >
                  Edit New
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const row = col.rows?.find((r) => r.id === "tasks:new");
                    if (row) col.put(row, "retyped-while-saving");
                  }}
                >
                  Retype New
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const row = col.rows?.find((r) => r.id === "tasks:still");
                    if (row) col.put(row, "snapshot-still");
                  }}
                >
                  Edit Still
                </button>
                <button type="button" onClick={() => col.dropMissing("tasks:gone")}>
                  Discard Gone
                </button>
                <button type="button" onClick={() => col.dropMissing()}>
                  Discard All Missing
                </button>
                <button type="button" onClick={() => void col.save()}>
                  Save Column
                </button>
              </div>
            );
          }

          yield* Effect.promise(async () => {
            await using screen = await render(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={1} />
                <ColumnHarness seq={1} />
              </RegistryContext.Provider>,
            );

            // 1. User filters Red BEFORE delayed metadata resolves; late metadata must NOT clobber Red,
            // and filter/search edits before metadata loads must NOT overwrite kept choice via views.keep.
            await screen.getByRole("button", { name: "Filter Red" }).click();
            await expect.element(screen.getByTestId("v-rows")).toHaveTextContent("tasks:red");
            await expect.element(screen.getByTestId("v-matched")).toHaveTextContent("true");
            expect(keepCalls).toBe(0);
            releaseMeta?.();
            await expect.element(screen.getByTestId("v-saved")).toHaveTextContent("saved-stale");
            await expect
              .element(screen.getByTestId("v-query"))
              .toHaveTextContent('{"filters":[{"name":"stage","is":["red"]}]}');

            // 2. Same-key refresh failure keeps Red rows visible and matched.
            redPhase = "fail-same-key";
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={2} />
                <ColumnHarness seq={1} />
              </RegistryContext.Provider>,
            );
            await expect.element(screen.getByTestId("v-failed")).toHaveTextContent("failed");
            await expect.element(screen.getByTestId("v-rows")).toHaveTextContent("tasks:red");
            await expect.element(screen.getByTestId("v-matched")).toHaveTextContent("true");

            // 3. Pull-to-refresh releases held rows when newer rows arrive on same key.
            redPhase = "updated";
            await screen.getByRole("button", { name: "Hold" }).click();
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={3} />
                <ColumnHarness seq={1} />
              </RegistryContext.Provider>,
            );
            await expect.element(screen.getByTestId("v-fresh")).toHaveTextContent("1");
            await screen.getByRole("button", { name: "Pull Refresh" }).click();
            await expect.element(screen.getByTestId("v-fresh")).toHaveTextContent("0");
            await expect
              .element(screen.getByTestId("v-rows"))
              .toHaveTextContent("tasks:red,tasks:new");

            // 4. Filter Red -> Blue fails: Red rows must NOT remain shown or matched.
            await screen.getByRole("button", { name: "Filter Blue" }).click();
            await expect.element(screen.getByTestId("v-failed")).toHaveTextContent("failed");
            await expect.element(screen.getByTestId("v-matched")).toHaveTextContent("false");
            await expect.element(screen.getByTestId("v-rows")).toHaveTextContent("");
            await expect.element(screen.getByTestId("v-count")).toHaveTextContent("0");

            // 5. Column editor: [gone, still] -> [still, new] drops gone and surfaces dirty missing row.
            await expect
              .element(screen.getByTestId("c-rows"))
              .toHaveTextContent("tasks:gone,tasks:still");
            await screen.getByRole("button", { name: "Edit Both" }).click();
            await expect.element(screen.getByTestId("c-count")).toHaveTextContent("2");

            columnPhase = "refreshed";
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={3} />
                <ColumnHarness seq={2} />
              </RegistryContext.Provider>,
            );
            await expect
              .element(screen.getByTestId("c-rows"))
              .toHaveTextContent("tasks:still,tasks:new");
            await expect
              .element(screen.getByTestId("c-missing"))
              .toHaveTextContent("tasks:gone:Gone task");
            await expect.element(screen.getByTestId("c-count")).toHaveTextContent("1");
            await screen.getByRole("button", { name: "Discard Gone" }).click();
            await expect.element(screen.getByTestId("c-missing")).toHaveTextContent("");

            // 6. Later column fetch failure surfaces stale notice even when prior rows exist.
            columnPhase = "fail-later";
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={3} />
                <ColumnHarness seq={3} />
              </RegistryContext.Provider>,
            );
            await expect.element(screen.getByTestId("c-stale")).toHaveTextContent("failed");
            await expect
              .element(screen.getByTestId("c-rows"))
              .toHaveTextContent("tasks:still,tasks:new");

            // 7. Save revalidates target rows before saving: vanished row is excluded from real many.check/apply & surfaced in missing.
            columnPhase = "revalidate-drop";
            await screen.getByRole("button", { name: "Save Column" }).click();
            await expect.element(screen.getByTestId("c-rows")).toHaveTextContent("tasks:new");
            await expect
              .element(screen.getByTestId("c-missing"))
              .toHaveTextContent("tasks:still:Still task");
            expect(manyCheckCalls).toBe(0);
            expect(manyApplyCalls).toBe(0);
            expect(columnDoneCalls).toBe(0);
            await screen.getByRole("button", { name: "Discard All Missing" }).click();
            await expect.element(screen.getByTestId("c-missing")).toHaveTextContent("");

            // 8. Save captures snapshot on press: typing into another row during revalidation is NOT committed.
            columnPhase = "refreshed";
            await screen.rerender(
              <RegistryContext.Provider value={registry}>
                <ViewsHarness seq={3} />
                <ColumnHarness seq={4} />
              </RegistryContext.Provider>,
            );
            await expect
              .element(screen.getByTestId("c-rows"))
              .toHaveTextContent("tasks:new,tasks:still");
            await screen.getByRole("button", { name: "Edit Still" }).click();
            await expect.element(screen.getByTestId("c-count")).toHaveTextContent("1");
            columnPhase = "snapshot-gate";
            revalidateGate = new Promise<void>((resolve) => {
              releaseRevalidate = resolve;
            });
            await screen.getByRole("button", { name: "Save Column" }).click();
            await expect.element(screen.getByTestId("c-saving")).toHaveTextContent("true");
            // Type into tasks:new AFTER pressing Save while revalidation is still pending.
            await screen.getByRole("button", { name: "Edit New" }).click();
            releaseRevalidate?.();
            await expect.element(screen.getByTestId("c-saving")).toHaveTextContent("false");
            expect(manyCheckCalls).toBe(1);
            expect(manyApplyCalls).toBe(1);
            expect(appliedValues[0]).toEqual([{ id: "tasks:still", value: "snapshot-still" }]);
            // The post-press edit on tasks:new stays dirty for the next save.
            await expect.element(screen.getByTestId("c-count")).toHaveTextContent("1");

            // 9. Save revalidation detects concurrent colleague edits instead of silently overwriting them.
            columnPhase = "conflict";
            await screen.getByRole("button", { name: "Save Column" }).click();
            await expect
              .element(screen.getByTestId("c-new-moved"))
              .toHaveTextContent("colleague-edit");
            await expect
              .element(screen.getByTestId("c-new-problem"))
              .toHaveTextContent("Changed since you started. Save again to keep yours.");
            // Blocked: no additional many.check or many.apply call was sent.
            expect(manyCheckCalls).toBe(1);
            expect(manyApplyCalls).toBe(1);

            // Second Save explicitly confirms keeping the user's edit over colleague-edit.
            // Retype the SAME box while many.apply is in flight; next Save must NOT flag our own save as a conflict.
            applyGate = new Promise<void>((resolve) => {
              releaseApply = resolve;
            });
            await screen.getByRole("button", { name: "Save Column" }).click();
            await expect.element(screen.getByTestId("c-saving")).toHaveTextContent("true");
            await screen.getByRole("button", { name: "Retype New" }).click();
            releaseApply?.();
            applyGate = null;
            await expect.element(screen.getByTestId("c-saving")).toHaveTextContent("false");
            expect(manyApplyCalls).toBe(2);
            expect(appliedValues[1]).toEqual([{ id: "tasks:new", value: "typed-after-save" }]);
            await expect.element(screen.getByTestId("c-count")).toHaveTextContent("1");

            // Host now reflects our own save ("typed-after-save"); saving "retyped-while-saving" succeeds with no conflict.
            columnPhase = "retype-after-own-save";
            await screen.getByRole("button", { name: "Save Column" }).click();
            await expect.poll(() => manyApplyCalls).toBe(3);
            expect(appliedValues[2]).toEqual([{ id: "tasks:new", value: "retyped-while-saving" }]);
            await expect.element(screen.getByTestId("c-new-problem")).toHaveTextContent("ok");
          });
        }),
      ),
  );

  effectIt.live(
    "keeps Search, Filter and Saved views visible on web when switching a plain list to Board fails",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          class BoardQueryFailed extends Schema.TaggedError<BoardQueryFailed>()(
            "BoardQueryFailed",
            {
              message: Schema.String,
            },
          ) {}

          const environmentId = EnvironmentId.make("env-board-toolbar");
          const orgId = AvalonOrgId.make("org-board-toolbar");
          const registry = AtomRegistry.make();
          yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

          const sample = AVALON_ENGINE_SAMPLES.taskBoard;
          const baseList = sample.blocks.find(
            (b): b is AvalonEngineListBlock => b._tag === "list",
          )!;
          const sixRows = Array.from({ length: 6 }, (_, i) => ({
            ...baseList.rows[0]!,
            id: `tasks:${i + 1}`,
            title: `Task ${i + 1}`,
          }));
          const plainList: AvalonEngineListBlock = {
            ...baseList,
            views: ["rows", "board"],
            groups: undefined,
            rows: sixRows,
            count: sixRows.length,
          };

          const client = {
            "avalon.engine.views.list": () =>
              Effect.succeed({
                views: ["rows", "board"],
                boardBy: "stage",
                calendarOn: undefined,
                many: "tasks",
                saved: [],
                canShare: false,
              }),
            "avalon.engine.views.keep": () => Effect.void,
            "avalon.engine.views.query": (): Effect.Effect<
              AvalonEngineViewQueryResult,
              BoardQueryFailed
            > => Effect.fail(new BoardQueryFailed({ message: "Board load failed" })),
          };

          const target = new PrimaryConnectionTarget({
            environmentId,
            label: "Board toolbar test host",
            httpBaseUrl: "https://host.example.test",
            wsBaseUrl: "wss://host.example.test",
          });
          const sessionState: AuthSessionState = {
            authenticated: true,
            auth: {
              policy: "remote-reachable",
              bootstrapMethods: [],
              sessionMethods: [],
              sessionCookieName: "test",
            },
            scopes: [AuthAvalonChatScope],
            permissions: [AuthAvalonChatScope],
          };
          const connState: SupervisorConnectionState = {
            ...AVAILABLE_CONNECTION_STATE,
            desired: true,
            network: "online",
            phase: "connected",
            attempt: 1,
            generation: 1,
          };
          const prepared: PreparedConnection = {
            environmentId,
            label: "Board toolbar test host",
            target,
            httpBaseUrl: target.httpBaseUrl,
            socketUrl: target.wsBaseUrl,
            httpAuthorization: null,
          };
          const stateRef = yield* SubscriptionRef.make<SupervisorConnectionState>(connState);
          const sessionRef = yield* SubscriptionRef.make(
            Option.some({
              client,
              ready: Effect.void,
              probe: Effect.void,
              inboundFrames: Effect.succeed(0),
              awaitingReply: Effect.succeed(false),
              closed: Effect.never,
              initialConfig: Effect.never,
              subscribeServerConfig: () => Stream.never,
            }),
          );
          const preparedRef = yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
            Option.some(prepared),
          );
          const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
            target,
            state: stateRef,
            session: sessionRef as never,
            prepared: preparedRef,
            connect: Effect.void,
            disconnect: Effect.void,
            retryNow: Effect.void,
          });
          const registryService = {
            run: <A, E>(
              _id: EnvironmentId,
              eff: Effect.Effect<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Effect.provideService(eff, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
            followStream: <A, E>(
              _id: EnvironmentId,
              stream: Stream.Stream<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
            ) =>
              Stream.provideService(
                stream,
                EnvironmentSupervisor.EnvironmentSupervisor,
                supervisor,
              ),
            stateChanges: () => SubscriptionRef.changes(stateRef),
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"];
          const runtime = Atom.runtime(
            Layer.mergeAll(
              Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registryService),
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.succeed(
                    HttpClientResponse.fromWeb(
                      request,
                      new Response(JSON.stringify(sessionState), {
                        status: 200,
                        headers: { "content-type": "application/json" },
                      }),
                    ),
                  ),
                ),
              ),
            ),
          );
          const liveViewerAtom = Atom.make({ viewer: "dev", atom: Atom.make(null as never) });
          const { useAvalonEngineViews } = makeAvalonEngineViewsHooks({
            runtime,
            registry,
            avalonClient: { liveViewer: () => liveViewerAtom },
            avalonHostConnected: () => true,
            useLiveActive: () => true,
            newId: () => "req-board",
          } as never);

          function BoardSwitchHarness() {
            const views = useAvalonEngineViews({
              target: { environmentId, orgId },
              viewer: "dev",
              place: { space: "tasks", screen: "home" },
              base: plainList,
              seq: 1,
              saves: 0,
            });
            const knownCount = views.matched ? views.block.count : plainList.count;
            const narrows =
              views.narrowed ||
              views.saved.length > 0 ||
              views.query.sort !== undefined ||
              views.query.group !== undefined ||
              knownCount > 5;
            return (
              <div>
                <span data-testid="b-failed">{views.failed === null ? "ok" : "failed"}</span>
                <span data-testid="b-matched">{String(views.matched)}</span>
                <span data-testid="b-narrows">{String(narrows)}</span>
                <button type="button" onClick={() => views.setView("board")}>
                  Switch Board
                </button>
              </div>
            );
          }

          yield* Effect.promise(async () => {
            await using screen = await render(
              <RegistryContext.Provider value={registry}>
                <BoardSwitchHarness />
              </RegistryContext.Provider>,
            );
            await expect.element(screen.getByTestId("b-narrows")).toHaveTextContent("true");
            await screen.getByRole("button", { name: "Switch Board" }).click();
            await expect.element(screen.getByTestId("b-failed")).toHaveTextContent("failed");
            await expect.element(screen.getByTestId("b-matched")).toHaveTextContent("false");
            await expect.element(screen.getByTestId("b-narrows")).toHaveTextContent("true");
          });
        }),
      ),
  );
});
