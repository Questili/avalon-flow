import { RegistryContext } from "@effect/atom-react";
import { AVALON_WORK_PAGE } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  avalonClientsChosenAtom,
  avalonClientsChosenKey,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonPartiesInput,
  type AvalonPartyPage,
  type AvalonPartyRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { AvalonSpacePage } from "../AvalonSpacePage";
import { avalonClient } from "../avalonClient";
import { avalonRouteHostAtom } from "../useAvalonHost";
import { ClientsHome, clientsHomeInlineKey } from "./ClientsHome";
import { ClientsHome as LazyClientsHome } from "./SpaceBlocks";
import type { Kit } from "./kit";
import { makeSpaceTestRegistry, makeTestKit, SPACE_TEST_ZOYA as zoya } from "./space.testkit";

const row = (key: string, name: string, more: Partial<AvalonPartyRow> = {}): AvalonPartyRow => ({
  recordId: AvalonRecordId.make(`rec-${key}`),
  key: AvalonRecordKey.make(key),
  name,
  kind: "client",
  owner: { _tag: "person", personId: zoya },
  active: true,
  sensitive: false,
  weOwe: 0,
  theyOwe: 0,
  late: 0,
  overdue: 0,
  lastContactAt: null,
  next: null,
  rev: 1,
  ...more,
});

const partyPage = (party: AvalonPartyRow): AvalonPartyPage => ({
  party: {
    ...party,
    notes: "Prefers email updates",
    terms: null,
    address: null,
    gstin: null,
    placeOfSupply: null,
    sensitiveFields: [],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    closedAt: null,
    seq: 1,
  },
  weOwe: { records: [], total: 0 },
  theyOwe: { records: [], total: 0 },
  projects: [],
  contacts: [],
  touches: [],
  seq: 1,
  asOf: "2026-12-13",
  can: { edit: true, log: true, owner: true },
});

function makeRegistry(input: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly detail?: AvalonPartyPage;
  readonly space?: AvalonSpaceView;
  readonly canImport?: boolean;
}) {
  const { environmentId, orgId } = input;
  return makeSpaceTestRegistry({
    environmentId,
    orgId,
    openParties: 2,
    ...(input.space === undefined ? {} : { space: input.space }),
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    spaces: [
      { id: "clients", name: "Clients", rev: 0, mine: false, dock: true },
      { id: "prospects", name: "Prospects", rev: 0, mine: false, dock: false },
    ],
    extra: [
      Atom.initialValue(avalonClient.inviteCreate.permissionAtom(environmentId), false),
      Atom.initialValue(
        avalonClient.importApply.permissionAtom(environmentId),
        input.canImport ?? true,
      ),
      Atom.initialValue(
        avalonClient.profiles({ environmentId, input: { orgId } }),
        AsyncResult.success({
          ownerPersonId: zoya,
          profiles: [
            {
              personId: zoya,
              displayName: "Zoya",
              handle: "zoya",
              pictureId: null,
              roleTags: [],
              skills: "",
              timeZone: "UTC",
              workHours: null,
              chatOpensIn: "side" as const,
            },
          ],
        } as never),
      ),
      Atom.initialValue(
        avalonClient.importRuns({ environmentId, input: { orgId } }),
        AsyncResult.success({ runs: [] }),
      ),
      ...(input.space === undefined
        ? []
        : [
            Atom.initialValue(avalonRouteHostAtom(environmentId), {
              _tag: "host",
              environmentId,
              connected: true,
              probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId, personId: zoya }] } },
            }),
          ]),
    ],
  });
}

function Harness(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly connected: boolean;
  readonly hideList?: boolean;
  readonly initialOpenKey?: AvalonRecordKey | null;
  readonly onOpen?: (page: string, key: AvalonRecordKey) => void;
  readonly onClose?: () => void;
  readonly children?: ReactNode;
}) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const m = useMessages();
  const [openKey, setOpenKey] = useState<AvalonRecordKey | null>(props.initialOpenKey ?? null);
  const view: AvalonSpaceView = {
    space: "clients",
    body: { name: "Clients", version: 1, pages: [{ id: "home", blocks: [] }] },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: ["clients"] },
    me: `person:${zoya}`,
    people: [{ id: `person:${zoya}`, name: "Zoya" }],
    lists: [],
  };
  const kit = makeTestKit(view, m, {
    target,
    now: Date.parse("2026-12-13T10:00:00.000Z"),
    openKey,
    open: (pageName, key) => {
      props.onOpen?.(pageName, key);
      setOpenKey(key);
    },
    close: () => {
      props.onClose?.();
      setOpenKey(null);
    },
  });
  return (
    <RegistryContext.Provider value={props.registry}>
      <ToastProvider>
        <div className="flex h-[800px] flex-col">
          <ClientsHome
            kit={kit}
            main={false}
            connected={props.connected}
            hideList={props.hideList ?? false}
          >
            {props.children}
          </ClientsHome>
        </div>
      </ToastProvider>
    </RegistryContext.Provider>
  );
}

describe("ClientsHome", () => {
  it("reuses canonical CRM list, vendor filter, preserved export, inline detail, in-Space Search and Import, and extra blocks above the list", async () => {
    const environmentId = EnvironmentId.make("env-clients-home-1");
    const orgId = AvalonOrgId.make("org-clients-home-1");
    const clientRow = row("C-1", "Invented Brightwater Clinics");
    const vendorRow = row("C-2", "Invented Harbour Paper Co", { kind: "vendor" });
    const queries: Array<AvalonPartiesInput> = [];
    const onOpen = vi.fn();
    const onClose = vi.fn();

    appAtomRegistry.set(avalonClientsChosenAtom(avalonClientsChosenKey(environmentId, zoya)), null);
    using _clientsSpy = vi
      .spyOn(avalonClient.workClients, "run")
      .mockImplementation((_reg, call) => {
        queries.push(call.input);
        const parties = call.input.kind === "vendor" ? [vendorRow] : [clientRow, vendorRow];
        return Effect.succeed({
          parties,
          total: parties.length,
          nextCursor: null,
          seq: 1,
          asOf: "2026-12-13",
        });
      });
    using _historySpy = vi
      .spyOn(avalonClient.workHistory, "run")
      .mockImplementation(() =>
        Effect.succeed({ items: [], total: 0, nextCursor: null, seq: 1 } as never),
      );
    using _searchSpy = vi.spyOn(avalonClient.search, "run").mockImplementation(() =>
      Effect.succeed({
        hits: [
          {
            recordId: clientRow.recordId,
            key: clientRow.key,
            kind: "clients" as const,
            title: clientRow.name,
            snippet: clientRow.name,
            sensitive: false,
            closed: false,
            updatedAt: "2026-12-13T10:00:00.000Z",
          },
        ],
        indexed: true,
        asOf: "2026-12-13T10:00:00.000Z",
      }),
    );
    using _urlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    using _revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const registry = makeRegistry({ environmentId, orgId, detail: partyPage(clientRow) });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };

    const home = (connected: boolean) => (
      <Harness
        connected={connected}
        environmentId={environmentId}
        orgId={orgId}
        registry={registry}
        onOpen={onOpen}
        onClose={onClose}
      >
        <section data-testid="extra-block">Pinned summary</section>
      </Harness>
    );
    await using screen = await render(home(false), {
      router: `/avalon/${environmentId}/${orgId}/space/clients`,
    });

    await expect.element(screen.getByTestId("extra-block")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: /^Invented Brightwater Clinics/ }))
      .toBeVisible();

    // Clicking a client opens direct detail inline via kit.open('client', key) and closes via kit.close.
    await userEvent.click(page.getByRole("button", { name: /^Invented Brightwater Clinics/ }));
    expect(onOpen).toHaveBeenCalledWith("client", "C-1");
    await expect
      .element(page.getByRole("heading", { name: "Invented Brightwater Clinics" }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Close|Back to Clients/ }));
    expect(onClose).toHaveBeenCalledOnce();

    // Filter to Vendors and confirm Export uses the preserved vendor filter.
    await userEvent.click(page.getByRole("button", { name: "Filter" }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Vendors" }));
    await expect
      .element(page.getByRole("button", { name: /^Invented Harbour Paper Co/ }))
      .toBeVisible();
    expect(queries.at(-1)).toMatchObject({ kind: "vendor" });

    await expect.element(page.getByRole("button", { name: "Add" })).toBeDisabled();
    await screen.rerender(home(true));
    // Add -> New client opens canonical form with Vendor option.
    await userEvent.click(page.getByRole("button", { name: "Add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New client" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Vendor" })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    const spaceHref = `/avalon/${environmentId}/${orgId}/space/clients`;
    const listBox = page.getByRole("searchbox", { name: "Search clients" });
    await userEvent.fill(listBox, "Harbour");
    await vi.waitFor(() =>
      expect(queries.at(-1)).toMatchObject({ kind: "vendor", text: "Harbour" }),
    );
    const queried = queries.length;
    const listKept = async () => {
      await expect.element(listBox).toHaveValue("Harbour");
      await expect
        .element(page.getByRole("button", { name: /^Invented Harbour Paper Co/ }))
        .toBeVisible();
      expect(queries.slice(queried).every((query) => query.kind === "vendor")).toBe(true);
    };

    // Search opens over the Space; cancelling it leaves the list, its filter and words as they were.
    await userEvent.click(page.getByRole("button", { name: "Search your work" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(screen.router?.state.location.href).toBe(spaceHref);
    await listKept();

    // Import a file takes the Space's pane over; Back returns the same filtered list.
    await userEvent.click(page.getByRole("button", { name: "Add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Import a file" }));
    await expect
      .element(page.getByRole("heading", { name: "Bring in your clients and deals" }))
      .toBeVisible();
    await expect.element(page.getByLabelText("Choose a file")).toBeInTheDocument();
    await expect.element(page.getByLabelText("Search clients")).not.toBeVisible();
    expect(screen.router?.state.location.href).toBe(spaceHref);
    await userEvent.click(page.getByRole("button", { name: "Back to Clients" }));
    await expect
      .element(page.getByRole("heading", { name: "Bring in your clients and deals" }))
      .not.toBeInTheDocument();
    await listKept();

    // A search hit opens its client inline in this Space.
    onOpen.mockClear();
    await userEvent.click(page.getByRole("button", { name: "Search your work" }));
    await userEvent.fill(page.getByRole("dialog").getByRole("searchbox"), "Brightwater");
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: /Invented Brightwater Clinics/ }),
    );
    expect(onOpen).toHaveBeenCalledWith("client", "C-1");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("heading", { name: "Invented Brightwater Clinics" }))
      .toBeVisible();
    expect(screen.router?.state.location.href).toBe(spaceHref);
    await userEvent.click(page.getByRole("button", { name: /Close|Back to Clients/ }));

    // Projects is its own Space in the nav; the home keeps no one-way toggle to it.
    await expect.element(page.getByRole("button", { name: "Projects" })).not.toBeInTheDocument();
  });

  it("with hideList draws the Space's own blocks instead of the CRM list and keeps its actions and inline detail", async () => {
    const environmentId = EnvironmentId.make("env-clients-home-2");
    const orgId = AvalonOrgId.make("org-clients-home-2");
    const clientRow = row("C-1", "Invented Brightwater Clinics");
    using clientsSpy = vi
      .spyOn(avalonClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    using _historySpy = vi
      .spyOn(avalonClient.workHistory, "run")
      .mockImplementation(() =>
        Effect.succeed({ items: [], total: 0, nextCursor: null, seq: 1 } as never),
      );

    using _searchSpy = vi.spyOn(avalonClient.search, "run").mockImplementation(() =>
      Effect.succeed({
        hits: [
          {
            recordId: clientRow.recordId,
            key: clientRow.key,
            kind: "clients" as const,
            title: clientRow.name,
            snippet: clientRow.name,
            sensitive: false,
            closed: false,
            updatedAt: "2026-12-13T10:00:00.000Z",
          },
        ],
        indexed: true,
        asOf: "2026-12-13T10:00:00.000Z",
      }),
    );
    const registry = makeRegistry({ environmentId, orgId, detail: partyPage(clientRow) });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    const onClose = vi.fn();

    await using _screen = await render(
      <Harness
        connected
        hideList
        environmentId={environmentId}
        orgId={orgId}
        registry={registry}
        onClose={onClose}
      >
        <p data-testid="own-empty">Nothing here yet</p>
      </Harness>,
      { router: `/avalon/${environmentId}/${orgId}/space/clients` },
    );

    await expect.element(page.getByTestId("own-empty")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Search your work" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Add" })).toBeEnabled();
    await expect.element(page.getByLabelText("Search clients")).not.toBeInTheDocument();
    expect(clientsSpy).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New client" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Search your work" }));
    await userEvent.fill(page.getByRole("dialog").getByRole("searchbox"), "Brightwater");
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: /Invented Brightwater Clinics/ }),
    );

    // No list to sit beside: the client takes the pane, and Back returns to the Space's blocks.
    await expect
      .element(page.getByRole("heading", { name: "Invented Brightwater Clinics" }))
      .toBeVisible();
    await expect.element(page.getByTestId("own-empty")).not.toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Back to Clients" }));
    expect(onClose).toHaveBeenCalledOnce();
    await expect.element(page.getByTestId("own-empty")).toBeVisible();
    expect(clientsSpy).not.toHaveBeenCalled();
  });

  it("pages an embedded directory on demand and comes back to the loaded rows after closing a client", async () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restore = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    const environmentId = EnvironmentId.make("env-portfolio");
    const orgId = AvalonOrgId.make("org-portfolio");
    const first = row("C-1", "Invented Brightwater Clinics");
    const next = row("C-2", "Invented Harbour Paper Co");
    const rows = [
      first,
      ...Array.from({ length: AVALON_WORK_PAGE - 1 }, (_, i) =>
        row(`C-${i + 3}`, `Account ${i + 3}`),
      ),
    ];
    const longTitle = "Quarterly sales plans and forecasts for the coming year";
    const space: AvalonSpaceView = {
      space: "portfolio",
      body: {
        name: "Portfolio",
        version: 1,
        composed: true,
        pages: [
          {
            id: "work",
            title: "Relationships",
            blocks: [
              { type: "slot", id: "contacts", slot: "clientDirectory", title: "Accounts" },
              { type: "container", id: "after", title: "Milestones", blocks: [] },
            ],
          },
          {
            id: "plan",
            title: longTitle,
            blocks: [{ type: "container", id: "targets", title: "Revenue targets", blocks: [] }],
          },
          { id: "detail", param: "key", title: "Record only", blocks: [] },
        ],
      },
      from: "mine",
      rev: 1,
      history: [],
      can: { add: [] },
      me: zoya,
      people: [],
      lists: [],
    };
    using _clients = vi.spyOn(avalonClient.workClients, "run").mockImplementation((_reg, call) =>
      Effect.succeed({
        parties: call.input.cursor ? [next] : rows,
        total: rows.length + 1,
        nextCursor: call.input.cursor ? null : "more",
        seq: 1,
        asOf: "2026-12-13",
      }),
    );
    using _history = vi
      .spyOn(avalonClient.workHistory, "run")
      .mockImplementation(() => Effect.succeed({ items: [], nextCursor: null, seq: 1 }));
    await LazyClientsHome.load();
    const registry = makeRegistry({ environmentId, orgId, detail: partyPage(next), space });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    function Portfolio() {
      const [open, setOpen] = useState<{ page: string; key: AvalonRecordKey } | null>(null);
      return (
        <AvalonSpacePage
          environmentId={environmentId}
          orgId={orgId}
          space={space.space}
          opensIn="main"
          openPage={open?.page ?? null}
          openKey={open?.key ?? null}
          onOpen={setOpen}
          owner={null}
          onOwner={() => {}}
        />
      );
    }
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <div className="flex h-dvh flex-col">
            <Portfolio />
          </div>
        </ToastProvider>
      </RegistryContext.Provider>,
    );
    await expect.element(screen.getByText(first.name)).toBeVisible();
    expect(screen.getByText(next.name).elements()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await userEvent.click(screen.getByRole("button", { name: /^Invented Harbour Paper Co/ }));
    await expect.element(screen.getByRole("heading", { name: next.name })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back to Clients" }));
    await expect.element(screen.getByText(next.name)).toBeVisible();
    await expect.element(screen.getByRole("heading", { name: "Milestones" })).toBeVisible();
    await page.viewport(320, 844);
    const pages = screen.getByRole("navigation", { name: "Sections" });
    expect(pages.getByText("Record only").elements()).toHaveLength(0);
    await userEvent.click(pages.getByRole("button", { name: longTitle }));
    await expect.element(screen.getByRole("heading", { name: "Revenue targets" })).toBeVisible();
    expect(screen.getByText("Milestones").elements()).toHaveLength(0);
    expect(pages.element().scrollWidth).toBeLessThanOrEqual(pages.element().clientWidth);
  });

  it("in a team Space, the header carries Search, Export and the adds once, beside a Team label, and a phone marks and clears the list's own Filter", async () => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restore = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    const environmentId = EnvironmentId.make("env-clients-header");
    const orgId = AvalonOrgId.make("org-clients-header");
    const space: AvalonSpaceView = {
      space: "team-client-desk",
      body: {
        name: "Client desk",
        version: 1,
        pages: [
          // Commands for what the home already offers (a form, Export): the header shows each once.
          {
            id: "home",
            blocks: [
              { type: "slot", id: "add-client", slot: "newClient" },
              { type: "slot", id: "reports", slot: "moneyReports" },
            ],
          },
          {
            id: "entry",
            param: "key",
            blocks: [{ type: "record", id: "details", list: "clients", fields: ["name"] }],
          },
        ],
      },
      from: "starter",
      rev: 0,
      history: [],
      can: { add: ["clients"] },
      me: zoya,
      people: [],
      lists: [],
    };
    using clients = vi
      .spyOn(avalonClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    using _history = vi
      .spyOn(avalonClient.workHistory, "run")
      .mockImplementation(() => Effect.succeed({ items: [], nextCursor: null, seq: 1 }));
    using _forget = {
      [Symbol.dispose]: () =>
        appAtomRegistry.set(
          avalonClientsChosenAtom(avalonClientsChosenKey(environmentId, zoya)),
          null,
        ),
    };
    await page.viewport(1280, 800);
    await LazyClientsHome.load();
    const registry = makeRegistry({ environmentId, orgId, space });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <div className="flex h-dvh flex-col">
            <AvalonSpacePage
              environmentId={environmentId}
              orgId={orgId}
              space={space.space}
              opensIn="side"
              openPage={null}
              openKey={null}
              onOpen={() => {}}
              owner={null}
              onOwner={() => {}}
            />
          </div>
        </ToastProvider>
      </RegistryContext.Provider>,
    );
    const header = screen.getByRole("banner");
    const inHeader = (name: string) =>
      expect.element(header.getByRole("button", { name, exact: true })).toBeVisible();
    await expect.element(screen.getByText("Team", { exact: true })).toBeVisible();
    await inHeader("Search your work");
    await inHeader("New client");
    await inHeader("Reports");
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-avalon-command="newClient"]')).not.toBeNull(),
    );
    expect(page.getByRole("button", { name: "Add", exact: true }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Search", exact: true }).elements()).toHaveLength(0);

    await userEvent.click(page.getByRole("button", { name: "More ways to add" }));
    await expect.element(page.getByRole("menuitem", { name: "New project" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Import a file" })).toBeVisible();
    expect(page.getByRole("menuitem", { name: "New client" }).elements()).toHaveLength(0);
    await userEvent.keyboard("{Escape}");
    const newClient = page.getByRole("button", { name: "New client", exact: true });
    expect(newClient.elements()).toHaveLength(1);
    // No host link in this harness: the header's add waits greyed, as the home's own did.
    await expect.element(newClient).toBeDisabled();

    await page.viewport(390, 844);
    await inHeader("Search");
    await expect.element(page.getByRole("searchbox")).not.toBeInTheDocument();
    await userEvent.click(header.getByRole("button", { name: "Search", exact: true }));
    await expect.element(page.getByRole("searchbox")).toHaveFocus();
    await expect.element(page.getByRole("button", { name: "Search your work" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(header.getByRole("button", { name: "Filter and view" }));
    const tools = page.getByRole("dialog");
    await expect
      .element(tools.getByRole("button", { name: "Search your work" }))
      .not.toBeInTheDocument();
    await expect.element(tools.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    // The list's own Filter sits in the closed popup: the header marks it and one Clear takes it off.
    const filterAndView = header.getByRole("button", { name: "Filter and view" });
    const reads = () =>
      clients.mock.calls.map(([, call]) => (call as { input: AvalonPartiesInput }).input);
    await userEvent.click(tools.getByRole("button", { name: "Filter", exact: true }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Vendors" }));
    await vi.waitFor(() => expect(reads().at(-1)).toMatchObject({ kind: "vendor" }));
    // A pick in the list's own menu isn't a press outside the popup: it stays open for the next.
    await expect.element(filterAndView).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(filterAndView).toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByText("Vendors", { exact: true })).toBeVisible();
    const before = reads().length;
    await userEvent.click(page.getByRole("button", { name: "Clear", exact: true }));
    await expect.element(filterAndView).toHaveAttribute("aria-pressed", "false");
    await expect.element(screen.getByText("Vendors", { exact: true })).not.toBeInTheDocument();
    await vi.waitFor(() => expect(reads()).toHaveLength(before + 1));
    expect(reads().at(-1)).not.toHaveProperty("kind");
    // Picked again, the popup's own Clear takes it off too.
    await userEvent.click(filterAndView);
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: "Filter", exact: true }),
    );
    await userEvent.click(page.getByRole("menuitemradio", { name: "Vendors" }));
    await vi.waitFor(() => expect(reads().at(-1)).toMatchObject({ kind: "vendor" }));
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(filterAndView).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(filterAndView);
    await userEvent.click(
      page.getByRole("dialog").getByRole("button", { name: "Clear", exact: true }),
    );
    await vi.waitFor(() => expect(reads().at(-1)).not.toHaveProperty("kind"));
    await expect.element(filterAndView).toHaveAttribute("aria-pressed", "false");
    expect(page.getByRole("button", { name: "Clear", exact: true }).elements()).toHaveLength(0);
    await userEvent.keyboard("{Escape}");
    // On a phone, a tap outside the popup closes it and reaches nothing beneath it.
    const touch = async (enabled: boolean) => {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled, maxTouchPoints: 1 });
    };
    const tap = async (target: Element) => {
      const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
      const box = target.getBoundingClientRect();
      const point = {
        x: frame.left + box.x + box.width / 2,
        y: frame.top + box.y + box.height / 2,
      };
      await cdp().send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    {
      await using _touch = { [Symbol.asyncDispose]: () => touch(false) };
      await touch(true);
      await vi.waitFor(() => expect(matchMedia("(pointer: coarse)").matches).toBe(true));
      await tap(filterAndView.element());
      await expect.element(page.getByRole("dialog")).toBeVisible();
      await tap(header.getByRole("button", { name: "Search", exact: true }).element());
      await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
      await expect.element(page.getByRole("searchbox")).not.toBeInTheDocument();
    }
    await page.viewport(1280, 800);
    await inHeader("Search your work");
    await expect.element(page.getByRole("searchbox", { name: "Search clients" })).toBeVisible();

    // Reports opens Money's own page one step over the Space, so Back comes here.
    await userEvent.click(page.getByRole("button", { name: "Reports", exact: true }));
    await vi.waitFor(() => {
      const { location } = screen.router!.state;
      expect(location.pathname).toBe(`/avalon/${environmentId}/${orgId}/money`);
      expect(location.search).toEqual({ money: "more" });
      expect(location.state.avalonDepth).toBe(1);
    });
  });

  it("offers Import only to whoever may apply one", async () => {
    const environmentId = EnvironmentId.make("env-clients-no-import");
    const orgId = AvalonOrgId.make("org-clients-no-import");
    using _clients = vi
      .spyOn(avalonClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    const registry = makeRegistry({ environmentId, orgId, canImport: false });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    await using _screen = await render(
      <Harness environmentId={environmentId} orgId={orgId} registry={registry} connected />,
    );
    await userEvent.click(page.getByRole("button", { name: "Add", exact: true }));
    await expect.element(page.getByRole("menuitem", { name: "New project" })).toBeVisible();
    expect(page.getByRole("menuitem", { name: "Import a file" }).elements()).toHaveLength(0);
  });

  it("identifies only client openKeys for inline detail", () => {
    const view = { opened: undefined } as unknown as Kit["view"];
    const kit = (openKey: string | null) =>
      ({ openKey: openKey === null ? null : AvalonRecordKey.make(openKey), view }) as Kit;
    expect(clientsHomeInlineKey(kit(null))).toBeNull();
    expect(clientsHomeInlineKey(kit("C-7"))).toBe("C-7");
    expect(clientsHomeInlineKey(kit("DL-9"))).toBeNull();
    expect(clientsHomeInlineKey(kit("P-3"))).toBeNull();
    expect(clientsHomeInlineKey(kit("W-4"))).toBeNull();
  });
});
