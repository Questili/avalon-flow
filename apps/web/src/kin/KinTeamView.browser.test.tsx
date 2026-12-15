import {
  EnvironmentId,
  KinOrgId,
  type KinPeopleListInvitesResult,
  type KinPeopleListResult,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { Dialog, DialogPopup, DialogTitle } from "../components/ui/dialog";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinTeamView } from "./KinTeamView";

type Read<T> = { readonly _tag: "loading" } | { readonly _tag: "failed" } | (T & { _tag?: never });

const host = vi.hoisted(() => ({
  people: null as unknown,
  invites: null as unknown,
  tasks: null as unknown,
  sent: [] as Array<{ readonly label: string; readonly input: unknown }>,
  viewer: "owner" as "owner" | "co_owner" | "member",
  maySetPlaces: true,
  invitesSent: [] as Array<Record<string, unknown>>,
}));

const environmentId = EnvironmentId.make("env-team");
const orgId = KinOrgId.make("org-1");

vi.mock("./useKinHost", () => ({
  useKinGate: () => null,
  useKinHostAt: () => ({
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
vi.mock("./kinPictures", async () => {
  const { AsyncResult: R } = await import("effect/reactivity");
  const { KinPersonId } = await import("@t3tools/contracts");
  const profile = (personId: string, displayName: string, open: number) => ({
    personId: KinPersonId.make(personId),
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
    useKinProfiles: () =>
      R.success({
        profiles: [profile("rhea", "Rhea Kapoor", 0), profile("zoya", "Zoya Sheikh", 2)],
        ownerPersonId: KinPersonId.make("rhea"),
      }),
  };
});
vi.mock("./useKinWork", () => ({
  useKinOpenCounts: () => undefined,
  useKinWorkDirectory: () => ({ names: new Map() }),
}));
vi.mock("./useKinShell", () => ({
  useKinShell: () => null,
  useKinSectionNamed: () => (text: string) => text,
}));
vi.mock("@t3tools/client-runtime/kin/kinAccess", async () => {
  const { Atom } = await import("effect/reactivity");
  const access = Atom.make(() => host.viewer);
  const me = Atom.make(null);
  return { kinAccessAtom: () => access, kinAccessMeAtom: () => me };
});
// Docs read through Files' client, which this page never opens.
vi.mock("./useKinFiles", () => ({ kinFiles: {} }));
vi.mock("./KinAvatar", () => ({ KinAvatar: () => null, KinInitials: () => null }));
vi.mock("./KinAway", () => ({
  KinAwayRow: () => null,
  KinHandOverButton: () => <button type="button">Give all open tasks to…</button>,
}));
vi.mock("./KinDevices", () => ({ KinMyDevices: () => null, KinTeammateDevices: () => null }));
vi.mock("./KinProfileSheet", () => ({ openKinProfile: () => {} }));
vi.mock("./KinGithubLogin", () => ({
  KinGithubLoginRow: () => null,
  KinTeammateStatus: () => null,
}));
vi.mock("./KinReach", () => ({ KinPersonReach: () => null, KinReachList: () => null }));
vi.mock("./KinTeamAgent", () => ({ KinTalkToSection: () => null }));
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      (command: { readonly label?: string }) =>
      async (value: { readonly input?: Record<string, unknown> }) => {
        host.sent.push({ label: command?.label ?? "", input: value.input });
        if (command?.label === "kin:invite:create") {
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
vi.mock("./kinClient", async () => {
  const { Atom, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  const answer = (read: unknown) => {
    const value = read as { readonly _tag?: string } | null;
    if (value === null || value._tag === "loading") return R.initial(true);
    if (value._tag === "failed")
      return R.failure(Cause.fail(new KinChatError({ reason: "unavailable", message: "down" })));
    return R.success(value);
  };
  const people = Atom.make(() => answer(host.people));
  const invites = Atom.make(() => answer(host.invites));
  const tasks = Atom.make(() => answer(host.tasks));
  const projects = Atom.make(R.success({ theirs: [], open: [] }));
  const reach = Atom.make(R.success({ limits: [] }));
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
    refreshKinAccessMe: () => {},
    kinClient: {
      people: () => people,
      invites: () => invites,
      personTasks: () => tasks,
      teammateProjects: () => projects,
      reach: () => reach,
      inviteCreate: cmd("kin:invite:create"),
      inviteCancel: cmd("kin:invite:cancel"),
      personRemoveAccess: cmd("kin:person:remove-access"),
      personSetAccess: cmd("kin:person:set-access"),
      workProjectPeople: cmd("kin:work:project-people"),
      reachSet: cmd("kin:reach:set"),
      personSetPlaces: cmd("kin:person:set-places", placesAllowed),
      handoverGive: cmd("kin:handover:give"),
      handoverTakeBack: cmd("kin:handover:take-back"),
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
  readonly people: Read<KinPeopleListResult> | Record<string, unknown>;
  readonly invites?: Read<KinPeopleListInvitesResult> | Record<string, unknown>;
  readonly tasks?: unknown;
  readonly viewer?: "owner" | "co_owner" | "member";
  readonly maySetPlaces?: boolean;
}) {
  host.people = input.people;
  host.invites = input.invites ?? { invites: [] };
  host.tasks = input.tasks ?? { _tag: "loading" };
  host.viewer = input.viewer ?? "owner";
  host.maySetPlaces = input.maySetPlaces ?? true;
  host.invitesSent = [];
}

const renderTeam = () =>
  render(
    <AppAtomRegistryProvider>
      <KinTeamView environmentId={environmentId} orgId={orgId} />
    </AppAtomRegistryProvider>,
  );

describe("Settings → Team says what it offers", () => {
  it("offers Give all open tasks only once their task list has loaded", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
      },
      tasks: { _tag: "loading" },
    });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: "Open Zoya Sheikh" }).click();

    await expect.element(page.getByRole("heading", { name: "Tasks" })).toBeVisible();
    expect(page.getByRole("button", { name: "Give all open tasks to…" }).query()).toBeNull();
  });

  it("offers Give all open tasks beside a loaded list", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
      },
      tasks: { records: [], total: 1, count: "1 open task" },
    });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: "Open Zoya Sheikh" }).click();

    await expect
      .element(page.getByRole("button", { name: "Give all open tasks to…" }))
      .toBeVisible();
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
            <KinTeamView environmentId={environmentId} orgId={orgId} />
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

  it("lists what a teammate holds beside Money and Clients, and switching one off takes it back", async () => {
    setup({
      people: {
        people: [person("rhea", "Rhea Kapoor", "owner"), person("zoya", "Zoya Sheikh", "member")],
        joined: ["rhea", "zoya"],
        places: [{ personId: "zoya", money: false, clients: true, leads: [] }],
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

    await expect
      .element(page.getByRole("heading", { name: "What they can see and do" }))
      .toBeVisible();
    await expect.element(page.getByRole("switch", { name: "Can see Clients" })).toBeChecked();
    await expect.element(page.getByRole("switch", { name: "Keeps the books" })).toBeChecked();
    await expect.element(page.getByRole("switch", { name: "Manages people" })).not.toBeChecked();
    await expect
      .element(page.getByRole("switch", { name: "Sends from Sales inbox" }))
      .toBeChecked();

    await page.getByRole("switch", { name: "Keeps the books" }).click();
    await page.getByRole("switch", { name: "Manages people" }).click();
    await expect
      .poll(() => host.sent.map((one) => one.label))
      .toEqual(["kin:handover:take-back", "kin:handover:give"]);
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
      tasks: { records: [], total: 0, count: "Nothing open" },
    });
    await using _screen = await renderTeam();

    // Add teammate hides the Money/Clients chooser and sends no `sees` payload.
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
    await expect.element(page.getByText("Can see Clients")).toBeVisible();
    expect(page.getByRole("switch", { name: "Can see Clients" }).query()).toBeNull();
    expect(page.getByRole("switch", { name: "Can see Money" }).query()).toBeNull();
    expect(page.getByRole("switch", { name: "Keeps the books" }).query()).toBeNull();
    expect(page.getByText("What they can do").query()).toBeNull();
    await expect.element(page.getByRole("button", { name: "Remove" })).toBeVisible();

    // Co-owner page hides Remove and Invite link.
    await page.getByRole("button", { name: "Back to Team" }).click();
    await page.getByRole("button", { name: "Open Meera Nair" }).click();
    expect(page.getByRole("button", { name: "Remove" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Link for another device" }).query()).toBeNull();
  });
});
