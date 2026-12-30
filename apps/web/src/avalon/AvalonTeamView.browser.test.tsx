import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleListInvitesResult,
  AvalonPeopleListResult,
} from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { setAvalonProfileHistory } from "./avalonProfileState";
import { closeAvalonSettings, openAvalonSettings } from "./avalonSettingsAddress";
import { AvalonTeamView } from "./AvalonTeamView";
import { ownTestRouter } from "./avalonTestRouter.testkit";

type Read<T> = { readonly _tag: "loading" } | { readonly _tag: "failed" } | (T & { _tag?: never });

const host = vi.hoisted(() => ({
  people: null as unknown,
  invites: null as unknown,
  sent: [] as Array<{ readonly label: string; readonly input: unknown }>,
  viewer: "owner" as "owner" | "co_owner" | "member",
  maySetPlaces: true,
  invitesSent: [] as Array<Record<string, unknown>>,
}));

const environmentId = EnvironmentId.make("env-team");
const orgId = AvalonOrgId.make("org-1");

vi.mock("./useAvalonHost", () => ({
  useAvalonGate: () => null,
  useAvalonHostAt: () => ({
    _tag: "host",
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [{ orgId: "org-1", agents: [] }],
        me: [{ orgId: "org-1", personId: "rhea", displayName: "Rhea Kapoor" }],
      },
    },
  }),
}));
vi.mock("./avalonPictures", async () => {
  const { AsyncResult: R } = await import("effect/reactivity");
  const { AvalonPersonId } = await import("@t3tools/contracts/avalonChat");
  const profile = (personId: string, displayName: string, open: number) => ({
    personId: AvalonPersonId.make(personId),
    displayName,
    handle: personId,
    pictureId: null,
    roleTags: [],
    skills: "",
    timeZone: null,
    workHours: null,
    canEdit: true,
    load: { open, late: 0 },
  });
  return {
    useAvalonProfiles: () =>
      R.success({
        profiles: [profile("rhea", "Rhea Kapoor", 0), profile("zoya", "Zoya Sheikh", 2)],
        ownerPersonId: AvalonPersonId.make("rhea"),
      }),
  };
});
vi.mock("./useAvalonWork", () => ({
  useAvalonWorkDirectory: () => ({ names: new Map() }),
}));
vi.mock(import("@t3tools/client-runtime/avalon/avalonAccess"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const access = Atom.make(() => host.viewer);
  const me = Atom.make(null);
  return {
    ...(await importOriginal()),
    avalonAccessAtom: () => access,
    avalonAccessMeAtom: () => me,
  };
});
// Docs read through Files' client, which this page never opens.
vi.mock("./useAvalonFiles", () => ({ avalonFiles: {} }));
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null, AvalonInitials: () => null }));
vi.mock("./AvalonAway", () => ({
  AvalonAwayRow: () => null,
}));
vi.mock("./AvalonDevices", () => ({
  AvalonMyDevices: () => null,
  AvalonTeammateDevices: () => null,
}));
vi.mock("./AvalonGithubLogin", () => ({
  AvalonGithubLoginRow: () => null,
  AvalonTeammateStatus: () => null,
}));
// Their Spaces read the engine; its own tests cover them.
vi.mock("./engine/EngineMany", () => ({ EngineHeldRow: () => null }));
vi.mock("./engine/EnginePersonSpaces", () => ({ EnginePersonSpaces: () => null }));
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      (command: { readonly label?: string }) =>
      async (value: { readonly input?: Record<string, unknown> }) => {
        host.sent.push({ label: command?.label ?? "", input: value.input });
        if (command?.label === "avalon:invite:create") {
          host.invitesSent.push(value.input ?? {});
          return AsyncResult.success({
            inviteId: "inv-new",
            secret: "org-1.inv-new.secret",
            displayName: String(value.input?.displayName ?? "New"),
            handle: "new",
            expiresAt: "2027-01-01T00:00:00.000Z",
          });
        }
        return AsyncResult.success({});
      },
  };
});
vi.mock("./avalonClient", async () => {
  const { Atom, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const answer = (read: unknown) => {
    const value = read as { readonly _tag?: string } | null;
    if (value === null || value._tag === "loading") return R.initial(true);
    if (value._tag === "failed")
      return R.failure(Cause.fail(new AvalonChatError({ reason: "unavailable", message: "down" })));
    return R.success(value);
  };
  const people = Atom.make(() => answer(host.people));
  const invites = Atom.make(() => answer(host.invites));
  const projects = Atom.make(R.success({ theirs: [], open: [] }));
  const reach = Atom.make(R.success({ limits: [], restrictable: ["zoya"] }));
  const agentDefaults = Atom.make(R.success({ orgId: "org-1", model: null, chosen: false }));
  const leads = Atom.make(
    R.success({ leads: [{ agentId: "finance", name: "Finance", ownerChatId: "rhea-finance" }] }),
  );
  const connections = Atom.make(
    R.success({ connections: [{ connectionId: "box-sales", label: "Sales inbox" }] }),
  );
  const allowed = Atom.make(() => true);
  const placesAllowed = Atom.make(() => host.maySetPlaces);
  const granted = Atom.make("granted" as const);
  const cmd = (label: string, perm = allowed) => ({
    label,
    permissionAtom: () => perm,
    permissionStateAtom: () => granted,
  });
  return {
    refreshAvalonAccessMe: () => {},
    avalonClient: {
      people: () => people,
      invites: () => invites,
      teammateProjects: () => projects,
      reach: () => reach,
      agentDefaults: () => agentDefaults,
      leads: () => leads,
      inviteCreate: cmd("avalon:invite:create"),
      inviteCancel: cmd("avalon:invite:cancel"),
      personRemoveAccess: cmd("avalon:person:remove-access"),
      personSetAccess: cmd("avalon:person:set-access"),
      workProjectPeople: cmd("avalon:work:project-people"),
      reachSet: cmd("avalon:reach:set"),
      personSetPlaces: cmd("avalon:person:set-places", placesAllowed),
      handoverGive: cmd("avalon:handover:give"),
      handoverTakeBack: cmd("avalon:handover:take-back"),
      connections: () => connections,
    },
  };
});

const person = (
  personId: string,
  displayName: string,
  access: "owner" | "co_owner" | "member",
) => ({
  personId,
  orgId: "org-1",
  handle: personId,
  displayName,
  githubLogin: null,
  access,
});

function setup(input: {
  readonly people: Read<AvalonPeopleListResult> | Record<string, unknown>;
  readonly invites?: Read<AvalonPeopleListInvitesResult> | Record<string, unknown>;
  readonly viewer?: "owner" | "co_owner" | "member";
  readonly maySetPlaces?: boolean;
}) {
  host.people = input.people;
  host.invites = input.invites ?? { invites: [] };
  host.viewer = input.viewer ?? "owner";
  host.maySetPlaces = input.maySetPlaces ?? true;
  host.invitesSent = [];
}

const renderTeam = (router = "/") =>
  render(
    <AppAtomRegistryProvider>
      <AvalonTeamView environmentId={environmentId} orgId={orgId} />
    </AppAtomRegistryProvider>,
    { router },
  );

describe("Settings → Team says what it offers", () => {
  it("shows who can message when a search came for it, with nobody restricted", async () => {
    setup({ people: { people: [person("rhea", "Rhea Kapoor", "owner")], joined: ["rhea"] } });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTeamView environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=team&at=avalon-who-can-message" },
    );
    await expect.element(page.getByText(/Nobody is restricted/)).toBeVisible();
  });

  it("opens a teammate at an address a reload opens again, and Back returns to the list", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
      },
    });
    const address = "?settings=team&open=person%3Azoya";
    {
      await using view = await renderTeam("/avalon?settings=team");
      await userEvent.click(page.getByRole("button", { name: /Zoya Sheikh/ }));
      await vi.waitFor(() => expect(view.router!.state.location.searchStr).toBe(address));
      await expect.element(page.getByText("Rhea Kapoor")).not.toBeInTheDocument();
      view.router!.history.back();
      await expect.element(page.getByText("Rhea Kapoor").first()).toBeVisible();
      expect(view.router!.state.location.searchStr).toBe("?settings=team");
    }
    await using reloaded = await renderTeam(`/avalon${address}`);
    await expect.element(page.getByText("Zoya Sheikh").first()).toBeVisible();
    await expect.element(page.getByText("Rhea Kapoor")).not.toBeInTheDocument();
    closeAvalonSettings(reloaded.router!.history);
    await vi.waitFor(() => expect(reloaded.router!.state.location.href).toBe("/avalon"));
  });

  it("keeps a teammate's page to a summary, each part a page Back and a reload know", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
        places: [{ personId: "zoya", money: true, clients: true, leads: [] }],
      },
    });
    const address = "?settings=team&open=person%3Azoya%2Fdevices";
    {
      await using view = await renderTeam("/avalon?settings=team&open=person%3Azoya");
      const parts = ["Access", "Who they can message", "Sign-in and devices"];
      for (const name of parts)
        await expect.element(page.getByRole("button", { name, exact: true })).toBeVisible();
      expect(page.getByRole("switch").elements()).toHaveLength(0);
      expect(page.getByRole("button", { name: "Remove" }).query()).toBeNull();

      await page.getByRole("button", { name: "Sign-in and devices" }).click();
      await vi.waitFor(() => expect(view.router!.state.location.searchStr).toBe(address));
      await expect
        .element(page.getByRole("button", { name: "Link for another device" }))
        .toBeVisible();
      await page.getByRole("button", { name: "Back to Zoya Sheikh" }).click();
      await expect.element(page.getByRole("button", { name: "Access", exact: true })).toBeVisible();
      expect(view.router!.state.location.searchStr).toBe("?settings=team&open=person%3Azoya");
    }
    host.sent = [];
    await using reloaded = await renderTeam(`/avalon${address}`);
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove access" }).click();
    // Removed, there is nothing left on that page: their summary shows, with the way back in.
    await vi.waitFor(() =>
      expect(reloaded.router!.state.location.searchStr).toBe("?settings=team&open=person%3Azoya"),
    );
    expect(host.sent.map((one) => one.label)).toEqual(["avalon:person:remove-access"]);
    closeAvalonSettings(reloaded.router!.history);
    await vi.waitFor(() => expect(reloaded.router!.state.location.href).toBe("/avalon"));
  });

  it.each([
    [
      "their profile",
      "person:zoya",
      "Open Zoya Sheikh's profile",
      "/avalon?settings=team&open=person%3Azoya&profile=zoya",
    ],
    [
      "an agent's chat",
      "person:zoya/messages",
      "Open Finance's page",
      "/avalon/env-team/org-1/rhea-finance",
    ],
  ])("opens %s from a teammate, and Back returns to them", async (_what, at, button, opened) => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
      },
    });
    // The browser's own history goes back on its own time, which a test router's never does.
    using stack = new DisposableStack();
    const before = window.location.href;
    stack.defer(() => window.history.replaceState(null, "", before));
    const history = createBrowserHistory();
    stack.defer(() => history.destroy());
    history.push("/avalon");
    history.flush();
    openAvalonSettings(history, "team", { open: at });
    history.flush();
    setAvalonProfileHistory(history);
    stack.defer(() => setAvalonProfileHistory(null));
    const Page = () => <AvalonTeamView environmentId={environmentId} orgId={orgId} />;
    const owned = ownTestRouter("/avalon", () => {
      const root = createRootRoute();
      return createRouter({
        routeTree: root.addChildren([
          createRoute({ getParentRoute: () => root, path: "/avalon", component: Page }),
          createRoute({
            getParentRoute: () => root,
            path: "/avalon/$environmentId/$orgId/$chatId",
            component: () => <p>The chat</p>,
          }),
        ]),
        history,
      });
    })!;
    stack.defer(owned.dispose);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <RouterProvider router={owned.router} />
      </AppAtomRegistryProvider>,
      // The router above runs on the browser's history.
      { router: false },
    );
    const here = () => `${window.location.pathname}${window.location.search}`;
    await userEvent.click(page.getByRole("button", { name: button }));
    await vi.waitFor(() => expect(here()).toBe(opened));
    // One step back is the teammate: nothing else was popped behind the page that opened.
    history.back();
    await vi.waitFor(() =>
      expect(here()).toBe(`/avalon?settings=team&open=${encodeURIComponent(at)}`),
    );
    history.forward();
    await vi.waitFor(() => expect(here()).toBe(opened));
  });

  it("gives focus back to Add teammate inside Settings when its dialog closes", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
      },
    });
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <Dialog open>
          <DialogPopup>
            <DialogTitle>Settings</DialogTitle>
            <AvalonTeamView environmentId={environmentId} orgId={orgId} />
          </DialogPopup>
        </Dialog>
      </AppAtomRegistryProvider>,
    );
    const add = page.getByRole("button", { name: "Add teammate" });
    await add.click();
    const adding = page.getByRole("dialog", { name: "Add a teammate" });
    await expect.element(adding).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(adding).not.toBeInTheDocument();
    await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect.element(add).toHaveFocus();
  });

  it("lists what a teammate holds beside money papers, and switching one off takes it back", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
        places: [{ personId: "zoya", money: true, clients: true, leads: [] }],
        handovers: [
          { personId: "zoya", thing: "clients" },
          { personId: "zoya", thing: "books" },
          { personId: "zoya", thing: "mailbox", scope: "box-sales" },
        ],
      },
    });
    host.sent = [];
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: "Open Zoya Sheikh" }).click();
    await page.getByRole("button", { name: "Access", exact: true }).click();

    await expect
      .element(page.getByRole("heading", { name: "What they can see and do" }))
      .toBeVisible();
    await expect.element(page.getByRole("switch", { name: "Can see money papers" })).toBeChecked();
    // Clients are a Space: its own people list says who sees them, so no switch here pretends to.
    expect(page.getByText("Can see Clients").query()).toBeNull();
    await expect.element(page.getByRole("switch", { name: "Keeps the books" })).toBeChecked();
    await expect.element(page.getByRole("switch", { name: "Manages people" })).not.toBeChecked();
    await expect
      .element(page.getByRole("switch", { name: "Sends from Sales inbox" }))
      .toBeChecked();

    await page.getByRole("switch", { name: "Keeps the books" }).click();
    await page.getByRole("switch", { name: "Manages people" }).click();
    await expect
      .poll(() => host.sent.map((one) => one.label))
      .toEqual(["avalon:handover:take-back", "avalon:handover:give"]);
    expect(host.sent.map((one) => one.input)).toEqual([
      { orgId: "org-1", personId: "zoya", thing: "books" },
      { orgId: "org-1", personId: "zoya", thing: "people" },
    ]);
  });

  it("hides owner-only switches, level changes and co-owner actions from a people holder", async () => {
    setup({
      viewer: "member",
      maySetPlaces: false,
      people: {
        people: [
          person("rhea", "Rhea Kapoor", "owner"),
          person("meera", "Meera Nair", "co_owner"),
          person("zoya", "Zoya Sheikh", "member"),
        ],
        joined: ["rhea", "meera", "zoya"],
        places: [{ personId: "zoya", clients: true, docs: true, money: false, leads: [] }],
      },
    });
    await using _screen = await renderTeam();

    // Add teammate hides the money papers chooser and sends no `sees` payload.
    await page.getByRole("button", { name: "Add teammate" }).click();
    await expect.element(page.getByRole("dialog", { name: "Add a teammate" })).toBeVisible();
    expect(page.getByRole("button", { name: /More/ }).query()).toBeNull();
    await page.getByLabelText("Their name").fill("Arjun Rao");
    await page.getByRole("button", { name: "Make link" }).click();
    await vi.waitFor(() => expect(host.invitesSent).toHaveLength(1));
    expect(host.invitesSent[0]).not.toHaveProperty("sees");
    await userEvent.keyboard("{Escape}");

    // Teammate page shows places read-only (no switches) and hides Access picker.
    await page.getByRole("button", { name: "Open Zoya Sheikh" }).click();
    await page.getByRole("button", { name: "Access", exact: true }).click();
    await expect.element(page.getByText("Can see money papers")).toBeVisible();
    expect(page.getByRole("switch", { name: "Can see money papers" }).query()).toBeNull();
    expect(page.getByRole("switch", { name: "Keeps the books" }).query()).toBeNull();
    expect(page.getByText("What they can do").query()).toBeNull();
    await page.getByRole("button", { name: "Back to Zoya Sheikh" }).click();
    await page.getByRole("button", { name: "Sign-in and devices" }).click();
    await expect.element(page.getByRole("button", { name: "Remove" })).toBeVisible();

    // Co-owner page hides Remove and Invite link.
    await page.getByRole("button", { name: "Back to Zoya Sheikh" }).click();
    await page.getByRole("button", { name: "Back to Team" }).click();
    await page.getByRole("button", { name: "Open Meera Nair" }).click();
    await expect.element(page.getByRole("heading", { name: "Meera Nair" })).toBeVisible();
    expect(page.getByRole("button", { name: "Sign-in and devices" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Remove" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Link for another device" }).query()).toBeNull();
  });
});
