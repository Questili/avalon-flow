import { RegistryContext } from "@effect/atom-react";
import { it as effectIt } from "@effect/vitest";
import { useAvalonAccepted } from "@t3tools/client-runtime/avalon/engine/accepted";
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
import {
  AuthAvalonChatScope,
  AvalonOrgId,
  EnvironmentId,
  type AuthSessionState,
  type AvalonEngineCommand,
  type AvalonEngineListBlock,
  type AvalonEnginePageView,
  type AvalonEngineSavedView,
  type AvalonEngineViewQueryResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";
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
});
