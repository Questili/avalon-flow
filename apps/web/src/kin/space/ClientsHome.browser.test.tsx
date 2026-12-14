import { RegistryContext } from "@effect/atom-react";
import { KIN_WORK_PAGE } from "@t3tools/client-runtime/kin/kinWorkList";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinClientsChosenAtom,
  kinClientsChosenKey,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type AuthSessionState,
  type KinContactListInput,
  type KinPartiesInput,
  type KinPartyPage,
  type KinPartyRow,
  type KinShell,
  type KinSpaceView,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { environmentSession } from "../../state/session";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { KinSpacePage } from "../KinSpacePage";
import { kinClient } from "../kinClient";
import { kinPlacesAtom } from "../kinPlacesAtom";
import { kinRouteHostAtom } from "../useKinHost";
import { kinWorkLiveAtom } from "../useKinWork";
import { ClientsHome, clientsHomeInlineKey } from "./ClientsHome";
import { ClientsHome as LazyClientsHome } from "./SpaceBlocks";
import type { Kit } from "./kit";

const zoya = KinPersonId.make("person-zoya");

const SHELL: KinShell = {
  rev: 0,
  sections: ["clients", "deals", "money", "invoices", "docs"].map((id) => ({ id, on: true })),
};

const row = (key: string, name: string, more: Partial<KinPartyRow> = {}): KinPartyRow => ({
  recordId: KinRecordId.make(`rec-${key}`),
  key: KinRecordKey.make(key),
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

const partyPage = (party: KinPartyRow): KinPartyPage => ({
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
  readonly orgId: KinOrgId;
  readonly detail?: KinPartyPage;
  readonly space?: KinSpaceView;
  readonly canImport?: boolean;
}) {
  const { environmentId, orgId } = input;
  const target = { environmentId, orgId };
  const initialValues = [
    Atom.initialValue(kinPlacesAtom(target), {
      destinations: ["chats", "tasks", "money", "clients", "files"],
    } as never),
    Atom.initialValue(kinClient.workRead.permissionStateAtom(environmentId), "granted" as const),
    Atom.initialValue(kinClient.workCreate.permissionAtom(environmentId), true),
    Atom.initialValue(kinClient.workProjectCreate.permissionAtom(environmentId), true),
    Atom.initialValue(kinClient.workUpdate.permissionAtom(environmentId), true),
    Atom.initialValue(kinClient.workNewInvoice.permissionAtom(environmentId), true),
    Atom.initialValue(kinClient.inviteCreate.permissionAtom(environmentId), false),
    Atom.initialValue(kinClient.spaceChange.permissionAtom(environmentId), true),
    Atom.initialValue(kinClient.importApply.permissionAtom(environmentId), input.canImport ?? true),
    Atom.initialValue(kinClient.workContactsExport.permissionAtom(environmentId), true),
    Atom.initialValue(
      kinWorkLiveAtom(target),
      AsyncResult.success({
        seq: 1,
        lists: {},
        changed: {},
        rows: null,
        unnamed: 0,
        unlisted: 0,
        failed: false,
        summary: { parties: { open: 2 }, edits: true },
      } as never),
    ),
    Atom.initialValue(kinAccessMeAtom(connectionAtomRuntime, environmentId), {
      personId: zoya,
      access: "owner",
      places: { clients: true, money: true, docs: true },
      shell: SHELL,
    } as never),
    Atom.initialValue(
      kinClient.spacesList({ environmentId, input: { orgId } }),
      AsyncResult.success({
        spaces: [
          { id: "clients", name: "Clients", rev: 0, mine: false, dock: true },
          { id: "prospects", name: "Prospects", rev: 0, mine: false, dock: false },
        ],
      } as never),
    ),
    Atom.initialValue(
      kinClient.people({ environmentId, input: { orgId } }),
      AsyncResult.success({
        people: [{ personId: zoya, displayName: "Zoya" }],
        joined: [],
        apart: [],
      } as never),
    ),
    Atom.initialValue(
      kinClient.workZone({ environmentId, input: { orgId } }),
      AsyncResult.success({ timeZone: "UTC" } as never),
    ),
    Atom.initialValue(
      kinClient.workChoices({ environmentId, input: { orgId } }),
      AsyncResult.success({ clients: [], projects: [] } as never),
    ),
    Atom.initialValue(
      kinClient.profiles({ environmentId, input: { orgId } }),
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
      kinClient.leads({ environmentId, input: { orgId } }),
      AsyncResult.success({ leads: [] } as never),
    ),
    Atom.initialValue(
      kinClient.workMarketing({ environmentId, input: { orgId } }),
      AsyncResult.success({ tags: ["harbour"], cameFrom: [] }),
    ),
    Atom.initialValue(
      kinClient.importRuns({ environmentId, input: { orgId } }),
      AsyncResult.success({ runs: [] }),
    ),
    ...(input.space === undefined
      ? []
      : [
          Atom.initialValue(
            environmentSession.sessionStateAtom(environmentId),
            AsyncResult.success<AuthSessionState>({
              authenticated: true,
              scopes: ["kin:chat"],
              auth: {
                policy: "loopback-browser",
                bootstrapMethods: [],
                sessionMethods: [],
                sessionCookieName: "test-session",
              },
            }),
          ),
          Atom.initialValue(kinRouteHostAtom(environmentId), {
            _tag: "host",
            environmentId,
            connected: true,
            probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId, personId: zoya }] } },
          }),
          Atom.initialValue(kinClient.spaceShape.permissionAtom(environmentId), true),
          Atom.initialValue(
            kinClient.spaceLive({
              environmentId,
              input: { orgId, space: input.space.space, homeOnly: true },
            }),
            AsyncResult.success(input.space),
          ),
        ]),
    ...(input.detail === undefined
      ? []
      : [
          Atom.initialValue(
            kinClient.workClient({ environmentId, input: { orgId, key: input.detail.party.key } }),
            AsyncResult.success(input.detail),
          ),
        ]),
  ];
  return AtomRegistry.make({ initialValues });
}

function Harness(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly connected: boolean;
  readonly hideList?: boolean;
  readonly initialOpenKey?: KinRecordKey | null;
  readonly onOpen?: (page: string, key: KinRecordKey) => void;
  readonly onClose?: () => void;
  readonly children?: ReactNode;
}) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const m = useMessages();
  const [openKey, setOpenKey] = useState<KinRecordKey | null>(props.initialOpenKey ?? null);
  const view: KinSpaceView = {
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
  const kit: Kit = {
    target,
    view,
    m,
    now: Date.parse("2026-12-13T10:00:00.000Z"),
    param: undefined,
    settling: false,
    text: (field, value) =>
      kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-US" }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-US"),
    reshape: () => undefined,
    edit: async () => true,
    send: {} as Kit["send"],
    openKey,
    open: (pageName, key) => {
      props.onOpen?.(pageName, key);
      setOpenKey(key);
    },
    close: () => {
      props.onClose?.();
      setOpenKey(null);
    },
    owner: null,
    narrowTo: () => undefined,
  };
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
    const orgId = KinOrgId.make("org-clients-home-1");
    const clientRow = row("C-1", "Invented Brightwater Clinics");
    const vendorRow = row("C-2", "Invented Harbour Paper Co", { kind: "vendor" });
    const queries: Array<KinPartiesInput> = [];
    const exports: Array<KinContactListInput> = [];
    const onOpen = vi.fn();
    const onClose = vi.fn();

    appAtomRegistry.set(kinClientsChosenAtom(kinClientsChosenKey(environmentId, zoya)), null);
    using _clientsSpy = vi.spyOn(kinClient.workClients, "run").mockImplementation((_reg, call) => {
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
    using _exportSpy = vi
      .spyOn(kinClient.workContactsExport, "run")
      .mockImplementation((_reg, call) => {
        exports.push(call.input);
        return Effect.succeed({
          csv: "name\nHarbour Paper Co\n",
          filename: "vendors.csv",
          rows: 1,
        });
      });
    using _historySpy = vi
      .spyOn(kinClient.workHistory, "run")
      .mockImplementation(() =>
        Effect.succeed({ items: [], total: 0, nextCursor: null, seq: 1 } as never),
      );
    using _searchSpy = vi.spyOn(kinClient.search, "run").mockImplementation(() =>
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
      router: `/kin/${environmentId}/${orgId}/space/clients`,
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

    await userEvent.click(page.getByRole("button", { name: "Export this list" }));
    await vi.waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0]).toMatchObject({ parties: { kind: "vendor" } });

    await expect.element(page.getByRole("button", { name: "Add" })).toBeDisabled();
    await screen.rerender(home(true));
    // Add -> New client opens canonical form with Vendor option.
    await userEvent.click(page.getByRole("button", { name: "Add" }));
    await userEvent.click(page.getByRole("menuitem", { name: "New client" }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Vendor" })).toBeVisible();
    await userEvent.keyboard("{Escape}");

    const spaceHref = `/kin/${environmentId}/${orgId}/space/clients`;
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
    const orgId = KinOrgId.make("org-clients-home-2");
    const clientRow = row("C-1", "Invented Brightwater Clinics");
    using clientsSpy = vi
      .spyOn(kinClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    using _historySpy = vi
      .spyOn(kinClient.workHistory, "run")
      .mockImplementation(() =>
        Effect.succeed({ items: [], total: 0, nextCursor: null, seq: 1 } as never),
      );

    using _searchSpy = vi.spyOn(kinClient.search, "run").mockImplementation(() =>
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
      { router: `/kin/${environmentId}/${orgId}/space/clients` },
    );

    await expect.element(page.getByTestId("own-empty")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Search your work" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Export this list" })).toBeVisible();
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
    const environmentId = EnvironmentId.make("env-portfolio");
    const orgId = KinOrgId.make("org-portfolio");
    const first = row("C-1", "Invented Brightwater Clinics");
    const next = row("C-2", "Invented Harbour Paper Co");
    const rows = [
      first,
      ...Array.from({ length: KIN_WORK_PAGE - 1 }, (_, i) => row(`C-${i + 3}`, `Account ${i + 3}`)),
    ];
    const longTitle = "Quarterly sales plans and forecasts for the coming year";
    const space: KinSpaceView = {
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
    using _clients = vi.spyOn(kinClient.workClients, "run").mockImplementation((_reg, call) =>
      Effect.succeed({
        parties: call.input.cursor ? [next] : rows,
        total: rows.length + 1,
        nextCursor: call.input.cursor ? null : "more",
        seq: 1,
        asOf: "2026-12-13",
      }),
    );
    using _history = vi
      .spyOn(kinClient.workHistory, "run")
      .mockImplementation(() => Effect.succeed({ items: [], nextCursor: null, seq: 1 }));
    await LazyClientsHome.load();
    const registry = makeRegistry({ environmentId, orgId, detail: partyPage(next), space });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    function Portfolio() {
      const [open, setOpen] = useState<{ page: string; key: KinRecordKey } | null>(null);
      return (
        <KinSpacePage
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
    const environmentId = EnvironmentId.make("env-clients-header");
    const orgId = KinOrgId.make("org-clients-header");
    const space: KinSpaceView = {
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
              { type: "slot", id: "export", slot: "exportClients" },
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
      .spyOn(kinClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    using _history = vi
      .spyOn(kinClient.workHistory, "run")
      .mockImplementation(() => Effect.succeed({ items: [], nextCursor: null, seq: 1 }));
    using _forget = {
      [Symbol.dispose]: () =>
        appAtomRegistry.set(kinClientsChosenAtom(kinClientsChosenKey(environmentId, zoya)), null),
    };
    await page.viewport(1280, 800);
    await LazyClientsHome.load();
    const registry = makeRegistry({ environmentId, orgId, space });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ToastProvider>
          <div className="flex h-dvh flex-col">
            <KinSpacePage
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
    await inHeader("Export this list");
    await inHeader("New client");
    await inHeader("Reports");
    expect(page.getByRole("button", { name: "Export clients" }).elements()).toHaveLength(0);
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-kin-command="newClient"]')).not.toBeNull(),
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
      clients.mock.calls.map(([, call]) => (call as { input: KinPartiesInput }).input);
    await userEvent.click(tools.getByRole("button", { name: "Filter", exact: true }));
    await userEvent.click(page.getByRole("menuitemradio", { name: "Vendors" }));
    await vi.waitFor(() => expect(reads().at(-1)).toMatchObject({ kind: "vendor" }));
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
    await page.viewport(1280, 800);
    await inHeader("Search your work");
    await expect.element(page.getByRole("searchbox", { name: "Search clients" })).toBeVisible();

    // Reports opens Money's own page one step over the Space, so Back comes here.
    await userEvent.click(page.getByRole("button", { name: "Reports", exact: true }));
    await vi.waitFor(() => {
      const { location } = screen.router!.state;
      expect(location.pathname).toBe(`/kin/${environmentId}/${orgId}/money`);
      expect(location.search).toEqual({ money: "more" });
      expect(location.state.kinDepth).toBe(1);
    });
  });

  it("offers Import only to whoever may apply one, and Export without it", async () => {
    const environmentId = EnvironmentId.make("env-clients-no-import");
    const orgId = KinOrgId.make("org-clients-no-import");
    using _clients = vi
      .spyOn(kinClient.workClients, "run")
      .mockImplementation(() =>
        Effect.succeed({ parties: [], total: 0, nextCursor: null, seq: 1, asOf: "2026-12-13" }),
      );
    const registry = makeRegistry({ environmentId, orgId, canImport: false });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    await using _screen = await render(
      <Harness environmentId={environmentId} orgId={orgId} registry={registry} connected />,
    );
    await expect.element(page.getByRole("button", { name: "Export this list" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Add", exact: true }));
    await expect.element(page.getByRole("menuitem", { name: "New project" })).toBeVisible();
    expect(page.getByRole("menuitem", { name: "Import a file" }).elements()).toHaveLength(0);
  });

  it("identifies only client openKeys for inline detail", () => {
    const view = { opened: undefined } as unknown as Kit["view"];
    const kit = (openKey: string | null) =>
      ({ openKey: openKey === null ? null : KinRecordKey.make(openKey), view }) as Kit;
    expect(clientsHomeInlineKey(kit(null))).toBeNull();
    expect(clientsHomeInlineKey(kit("C-7"))).toBe("C-7");
    expect(clientsHomeInlineKey(kit("DL-9"))).toBeNull();
    expect(clientsHomeInlineKey(kit("P-3"))).toBeNull();
    expect(clientsHomeInlineKey(kit("W-4"))).toBeNull();
  });
});
