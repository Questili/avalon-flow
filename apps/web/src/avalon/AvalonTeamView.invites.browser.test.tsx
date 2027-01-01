import { AVALON_TEAM_ADD_COPY } from "@t3tools/client-runtime/avalon/avalonTeam";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonTeamView } from "./AvalonTeamView";

const host = vi.hoisted(() => ({
  people: null as unknown,
  invites: null as unknown,
  /** Each invite cancel sent, by invite id. */
  cancels: [] as Array<string>,
  /** The host's answer to a cancel: null takes it, else a refusal reason. */
  refuse: null as null | "not_allowed",
  /** Each thing the page said arrived. */
  received: [] as Array<unknown>,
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
  const owner = Atom.make("owner" as const);
  return { ...(await importOriginal()), avalonAccessAtom: () => owner };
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
vi.mock("./avalonProfileState", () => ({ openAvalonProfile: () => {} }));
vi.mock("./AvalonGithubLogin", () => ({
  AvalonGithubLoginRow: () => null,
  AvalonTeammateStatus: () => null,
}));
// Their Spaces read the engine; its own tests cover them.
vi.mock("./engine/EngineMany", () => ({ EngineHeldRow: () => null }));
vi.mock("./engine/EnginePersonSpaces", () => ({ EnginePersonSpaces: () => null }));
vi.mock("./AvalonReach", () => ({ AvalonPersonReach: () => null, AvalonReachList: () => null }));
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly inviteId?: string } }) => {
        if (command.label === "avalon:received") {
          host.received.push(input);
          return AsyncResult.success({ works: true });
        }
        if (command.label === "avalon:invite:create")
          return AsyncResult.success({
            inviteId: "invite-new",
            displayName: "Kabir Shah",
            handle: "kabir",
            secret: "sekret-123",
            expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            unseenUntil: new Date(Date.now() + 600_000).toISOString(),
          });
        if (command.label !== "avalon:invite:cancel") return AsyncResult.success({});
        host.cancels.push(input.inviteId ?? "");
        if (host.refuse !== null)
          return AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: host.refuse, message: "Refused." })),
          );
        host.invites = { invites: [] };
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
  const reach = Atom.make(R.success({ limits: [] }));
  const defaults = Atom.make(R.initial(true));
  const allowed = Atom.make(true);
  const granted = Atom.make("granted" as const);
  const cmd = (label: string) => ({
    label,
    permissionAtom: () => allowed,
    permissionStateAtom: () => granted,
  });
  return {
    refreshAvalonAccessMe: () => {},
    avalonClient: {
      people: () => people,
      invites: () => invites,
      teammateProjects: () => projects,
      reach: () => reach,
      inviteCreate: cmd("avalon:invite:create"),
      inviteCancel: cmd("avalon:invite:cancel"),
      received: cmd("avalon:received"),
      agentDefaults: () => defaults,
      personRemoveAccess: cmd("avalon:person:remove-access"),
      personSetAccess: cmd("avalon:person:set-access"),
      workProjectPeople: cmd("avalon:work:project-people"),
      reachSet: cmd("avalon:reach:set"),
      personSetPlaces: cmd("avalon:person:set-places"),
    },
  };
});

const person = (personId: string, displayName: string, access: "owner" | "member") => ({
  personId,
  orgId: "org-1",
  handle: personId,
  displayName,
  githubLogin: null,
  access,
});

function setup(input: {
  readonly people: unknown;
  readonly invites?: unknown;
  readonly refuse?: "not_allowed";
}) {
  host.people = input.people;
  host.invites = input.invites ?? { invites: [] };
  host.cancels = [];
  host.refuse = input.refuse ?? null;
  host.received = [];
}

const owner = { people: [person("rhea", "Rhea Kapoor", "owner")], joined: ["rhea"] };
const invited = {
  invites: [
    {
      inviteId: "invite-1",
      personId: null,
      displayName: "Arjun Rao",
      handle: "arjun",
      createdAt: "2026-12-06T09:00:00.000Z",
      expiresAt: "2026-12-13T09:00:00.000Z",
    },
  ],
};

const renderTeam = () =>
  render(
    <AppAtomRegistryProvider>
      <AvalonTeamView environmentId={environmentId} orgId={orgId} />
    </AppAtomRegistryProvider>,
  );

describe("Settings → Team: adding and invites", () => {
  it("draws no Add teammate while the list is failing, and offers Try again", async () => {
    setup({ people: { _tag: "failed" } });
    await using _screen = await renderTeam();

    await expect.element(page.getByText("Couldn't load your team.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(page.getByRole("button", { name: "Add teammate" }).query()).toBeNull();
  });

  it("draws no Add teammate while the list is loading", async () => {
    setup({ people: { _tag: "loading" } });
    await using _screen = await renderTeam();

    await expect.element(page.getByRole("status", { name: /Loading/ })).toBeVisible();
    expect(page.getByRole("button", { name: "Add teammate" }).query()).toBeNull();
  });

  it("closes at once, and tells the host nothing, when the connection dropped before a new link could show", async () => {
    setup({ people: owner });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: "Add teammate" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox").fill("Kabir Shah");
    await dialog.getByRole("button", { name: AVALON_TEAM_ADD_COPY.submit }).click();
    await expect
      .element(dialog.getByText(AVALON_TEAM_ADD_COPY.linkDropped("Kabir Shah")))
      .toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(page.getByRole("alertdialog").query()).toBeNull();
    expect(host.received).toEqual([]);
  });

  it("cancels a pending invite after saying what happens, and the row goes", async () => {
    setup({ people: owner, invites: invited });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: /Invited, not joined yet/ }).click();
    await page.getByRole("button", { name: "Open Arjun Rao" }).click();
    await page.getByRole("button", { name: "Cancel invite" }).click();

    const confirm = page.getByRole("alertdialog");
    await expect
      .element(confirm.getByText("The link you gave Arjun Rao stops working.", { exact: false }))
      .toBeVisible();
    expect(host.cancels).toEqual([]);
    await confirm.getByRole("button", { name: "Cancel invite" }).click();

    await vi.waitFor(() => expect(host.cancels).toEqual(["invite-1"]));
    await expect
      .element(page.getByRole("button", { name: "Open Arjun Rao" }))
      .not.toBeInTheDocument();
  });

  it("opens someone's own page when they joined while their row still said invited", async () => {
    setup({ people: owner, invites: invited });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: /Invited, not joined yet/ }).click();
    host.people = {
      people: [...owner.people, person("arjun", "Arjun Rao", "member")],
      joined: ["rhea", "arjun"],
    };
    host.invites = { invites: [] };
    await page.getByRole("button", { name: "Open Arjun Rao" }).click();

    await expect.element(page.getByRole("heading", { name: "Arjun Rao" })).toBeVisible();
    await page.getByRole("button", { name: "Sign-in and devices" }).click();
    await expect
      .element(page.getByRole("button", { name: "Link for another device" }))
      .toBeVisible();
    expect(page.getByRole("button", { name: "Cancel invite" }).query()).toBeNull();
  });

  it("says when the host refuses the cancel and keeps the invite", async () => {
    setup({ people: owner, invites: invited, refuse: "not_allowed" });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: /Invited, not joined yet/ }).click();
    await page.getByRole("button", { name: "Open Arjun Rao" }).click();
    await page.getByRole("button", { name: "Cancel invite" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel invite" }).click();

    await expect.element(page.getByText("You can't cancel this invite.")).toBeVisible();
    expect(host.cancels).toEqual(["invite-1"]);
  });
});
