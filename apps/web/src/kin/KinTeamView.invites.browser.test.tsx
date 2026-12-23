import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinTeamView } from "./KinTeamView";

const host = vi.hoisted(() => ({
  people: null as unknown,
  invites: null as unknown,
  /** Each invite cancel sent, by invite id. */
  cancels: [] as Array<string>,
  /** The host's answer to a cancel: null takes it, else a refusal reason. */
  refuse: null as null | "not_allowed",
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
  useKinWorkDirectory: () => ({ names: new Map() }),
}));
vi.mock("@t3tools/client-runtime/kin/kinAccess", async () => {
  const { Atom } = await import("effect/reactivity");
  const owner = Atom.make("owner" as const);
  return { kinAccessAtom: () => owner };
});
// Docs read through Files' client, which this page never opens.
vi.mock("./useKinFiles", () => ({ kinFiles: {} }));
vi.mock("./KinAvatar", () => ({ KinAvatar: () => null, KinInitials: () => null }));
vi.mock("./KinAway", () => ({
  KinAwayRow: () => null,
}));
vi.mock("./KinDevices", () => ({ KinMyDevices: () => null, KinTeammateDevices: () => null }));
vi.mock("./kinProfileState", () => ({ openKinProfile: () => {} }));
vi.mock("./KinGithubLogin", () => ({
  KinGithubLoginRow: () => null,
  KinTeammateStatus: () => null,
}));
// Their Spaces read the engine; its own tests cover them.
vi.mock("./engine/EngineMany", () => ({ EngineHeldRow: () => null }));
vi.mock("./engine/EnginePersonSpaces", () => ({ EnginePersonSpaces: () => null }));
vi.mock("./KinReach", () => ({ KinPersonReach: () => null, KinReachList: () => null }));
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly inviteId?: string } }) => {
        if (command.label !== "kin:invite:cancel") return AsyncResult.success({});
        host.cancels.push(input.inviteId ?? "");
        if (host.refuse !== null)
          return AsyncResult.failure(
            Cause.fail(new KinChatError({ reason: host.refuse, message: "Refused." })),
          );
        host.invites = { invites: [] };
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
  const projects = Atom.make(R.success({ theirs: [], open: [] }));
  const reach = Atom.make(R.success({ limits: [] }));
  const allowed = Atom.make(true);
  const granted = Atom.make("granted" as const);
  const cmd = (label: string) => ({
    label,
    permissionAtom: () => allowed,
    permissionStateAtom: () => granted,
  });
  return {
    kinClient: {
      people: () => people,
      invites: () => invites,
      teammateProjects: () => projects,
      reach: () => reach,
      inviteCreate: cmd("kin:invite:create"),
      inviteCancel: cmd("kin:invite:cancel"),
      personRemoveAccess: cmd("kin:person:remove-access"),
      personSetAccess: cmd("kin:person:set-access"),
      workProjectPeople: cmd("kin:work:project-people"),
      reachSet: cmd("kin:reach:set"),
      personSetPlaces: cmd("kin:person:set-places"),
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
      <KinTeamView environmentId={environmentId} orgId={orgId} />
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

    await expect
      .element(page.getByRole("button", { name: "Link for another device" }))
      .toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Arjun Rao" })).toBeVisible();
    expect(page.getByRole("button", { name: "Cancel invite" }).query()).toBeNull();
  });

  it("says when the host refuses the cancel and keeps the invite", async () => {
    setup({ people: owner, invites: invited, refuse: "not_allowed" });
    await using _screen = await renderTeam();
    await page.getByRole("button", { name: /Invited, not joined yet/ }).click();
    await page.getByRole("button", { name: "Open Arjun Rao" }).click();
    await page.getByRole("button", { name: "Cancel invite" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel invite" }).click();

    await expect.element(page.getByText("Only an owner can cancel this invite.")).toBeVisible();
    expect(host.cancels).toEqual(["invite-1"]);
  });
});
