import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  type KinPeopleProfilesResult,
  type KinPersonProfile,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinProfileSheetHost, openKinProfile } from "./KinProfileSheet";
import { KinGithubLoginRow, KinTeammateStatus } from "./KinGithubLogin";
import { KinSettingsRow } from "./settings/KinSettingsLayout";

const state = vi.hoisted(() => ({
  /** What the host sends for each person's GitHub username; absent, the reader may not change it. */
  logins: {} as Record<string, string | null | undefined>,
  saved: [] as Array<{
    readonly personId: string;
    readonly githubLogin: string | null;
    readonly confirm?: true;
  }>,
  /** Each profile save, as sent. */
  updates: [] as Array<Record<string, unknown>>,
  /** Whether Rhea has a picture of her own. */
  pictured: false,
  /** How the next save is answered. */
  answer: "saved" as "saved" | "taken",
  /** Whether the reader is the owner or a co-owner. */
  ownerLevel: true,
}));

function setup(
  logins: Record<string, string | null | undefined>,
  answer: "saved" | "taken",
  pictured = false,
  ownerLevel = true,
) {
  state.ownerLevel = ownerLevel;
  state.logins = logins;
  state.saved = [];
  state.updates = [];
  state.answer = answer;
  state.pictured = pictured;
}

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");
const rhea = KinPersonId.make("rhea");
const zoya = KinPersonId.make("zoya");

vi.mock("./useKinHost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useKinHost")>()),
  useKinHostAt: () => ({
    _tag: "host",
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [{ orgId: "org-1", agents: [] }],
        me: [{ orgId: "org-1", personId: "rhea", displayName: "Rhea" }],
      },
    },
  }),
}));

vi.mock("./kinPictures", async () => {
  const { AsyncResult: R } = await import("effect/reactivity");
  const contracts = await import("@t3tools/contracts");
  const profile = (personId: string, displayName: string): KinPersonProfile => {
    const githubLogin = state.logins[personId];
    return {
      personId: contracts.KinPersonId.make(personId),
      displayName,
      handle: personId,
      pictureId: personId === "rhea" && state.pictured ? "picture-rhea" : null,
      roleTags: [],
      skills: "",
      timeZone: null,
      workHours: null,
      ...(githubLogin === undefined ? {} : { githubLogin }),
    };
  };
  const profiles = (): KinPeopleProfilesResult => ({
    profiles: [profile("rhea", "Rhea"), profile("zoya", "Zoya")],
    ownerPersonId: contracts.KinPersonId.make("rhea"),
  });
  return { useKinProfiles: () => R.success(profiles()) };
});

vi.mock("./KinPersonTasks", () => ({
  KinPersonTasks: (props: { readonly personId: string }) => (
    <p>{`Tasks ${props.personId} holds`}</p>
  ),
}));
vi.mock("./KinAvatar", () => ({ KinAvatar: () => null, KinInitials: () => null }));
vi.mock("./KinAway", () => ({ KinAwayRow: () => null }));
vi.mock("./KinTasksKeys", () => ({ KinTasksKeysSection: () => null }));
vi.mock("./KinDevices", () => ({ KinMyDevices: () => null, KinMyBlockedDevices: () => null }));
vi.mock("./useKinOwnerLevel", () => ({
  useKinOwnerLevel: () => state.ownerLevel,
  useKinOwnerLevelKnown: () => state.ownerLevel,
}));
vi.mock("./KinPeopleChat", () => ({ useOpenKinPeopleChat: () => async () => null }));
vi.mock("./kinClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./kinClient")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    ...original,
    kinClient: {
      ...original.kinClient,
      personSetGithubLogin: {
        ...original.kinClient.personSetGithubLogin,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  const { KinChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async (value: {
        readonly input: {
          readonly personId: string;
          readonly githubLogin: string | null;
          readonly confirm?: true;
        };
      }) => {
        if (command.label === "kin:profile:update") {
          state.updates.push(value.input);
          return AsyncResult.success({});
        }
        if (command.label !== "kin:person:set-github-login")
          return AsyncResult.failure(Cause.fail("unused"));
        if (state.answer === "taken")
          return AsyncResult.failure(
            Cause.fail(
              new KinChatError({
                reason: "not_allowed",
                message: "That GitHub login is already linked to someone.",
              }),
            ),
          );
        state.saved.push({
          personId: value.input.personId,
          githubLogin: value.input.githubLogin,
          ...(value.input.confirm === true ? { confirm: true } : {}),
        });
        return AsyncResult.success({});
      },
  };
});

const opened = async (path: string, personId: KinPersonId) => {
  const screen = await render(
    <AppAtomRegistryProvider>
      <KinProfileSheetHost />
    </AppAtomRegistryProvider>,
    { router: path },
  );
  await act(() => openKinProfile({ environmentId, orgId, personId }));
  return screen;
};

describe("a person's profile over a Kin page", () => {
  it("lists what someone else holds, as their Team page does", async () => {
    await using _screen = await opened("/kin", zoya);
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await expect.element(page.getByText("Tasks zoya holds")).toBeVisible();
  });

  it("lists none on your own profile", async () => {
    await using _mine = await opened("/kin", rhea);
    await expect.element(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
    await expect.element(page.getByText("Tasks rhea holds")).not.toBeInTheDocument();
  });

  it("lists none over Settings, where the Team page behind it already does", async () => {
    await using _settings = await opened("/kin?settings=team", zoya);
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await expect.element(page.getByText("Tasks zoya holds")).not.toBeInTheDocument();
  });
});

describe("editing a profile", () => {
  it("takes the picture away only when the form is saved", async () => {
    setup({}, "saved", true);
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "Edit name: Rhea" }).click();
    await page.getByRole("button", { name: "Remove picture" }).click();
    await expect.element(page.getByRole("button", { name: "Add picture" })).toBeVisible();
    expect(state.updates).toEqual([]);
    await page.getByRole("button", { name: "Save profile" }).click();
    await vi.waitFor(() =>
      expect(state.updates).toEqual([{ orgId, personId: rhea, picture: null }]),
    );
  });

  it("finds a time zone by its city, as the phone does, and saves its zone id", async () => {
    setup({}, "saved");
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "Edit name: Rhea" }).click();
    const zone = page.getByRole("combobox", { name: "Time zone" });
    await zone.fill("new york");
    await expect.element(page.getByRole("option", { name: "America/New York" })).toBeVisible();
    await zone.fill("kolkata");
    await page.getByRole("option", { name: "Asia/Kolkata" }).click();
    await expect.element(zone).toHaveValue("Asia/Kolkata");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect
      .element(page.getByRole("button", { name: "Save profile" }))
      .not.toBeInTheDocument();
    expect(state.updates).toEqual([{ orgId, personId: rhea, timeZone: "Asia/Kolkata" }]);
  });

  it("keeps the picture when the form is cancelled", async () => {
    setup({}, "saved", true);
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "Edit name: Rhea" }).click();
    await page.getByRole("button", { name: "Remove picture" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect
      .element(page.getByRole("button", { name: "Save profile" }))
      .not.toBeInTheDocument();
    expect(state.updates).toEqual([]);
  });
});

describe("a GitHub username on a profile", () => {
  const field = () => page.getByRole("textbox", { name: "GitHub username" });
  const save = () => page.getByRole("button", { name: "Save username" });

  it("is added on your own profile and refused plainly when it isn't one", async () => {
    setup({ rhea: null }, "saved");
    await using _mine = await opened("/kin", rhea);
    expect(document.getElementById("kin-github-username")?.textContent).toContain("Not set");
    await page.getByRole("button", { name: "GitHub username: Not set" }).click();
    await expect
      .element(
        page.getByText(
          "Avalon Flow uses it to find your pull requests when you ask an agent to review them.",
        ),
      )
      .toBeVisible();
    await userEvent.type(field(), "-rhea");
    await save().click();
    await expect.element(page.getByText(/That isn't a GitHub username/)).toBeVisible();
    expect(state.saved).toEqual([]);
    await userEvent.clear(field());
    await userEvent.type(field(), "@rhea-ambermill");
    await save().click();
    await expect.element(field()).not.toBeInTheDocument();
    expect(state.saved).toEqual([{ personId: rhea, githubLogin: "rhea-ambermill" }]);
  });

  it("is cleared with Remove, after asking", async () => {
    setup({ rhea: "rhea-ambermill" }, "saved");
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "GitHub username: rhea-ambermill" }).click();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect.element(page.getByText("Remove the GitHub username?")).toBeVisible();
    expect(state.saved).toEqual([]);
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await vi.waitFor(() => expect(state.saved).toEqual([{ personId: rhea, githubLogin: null }]));
  });

  it("says when someone else already has it, without saying who", async () => {
    setup({ rhea: null }, "taken");
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "GitHub username: Not set" }).click();
    await userEvent.type(field(), "zoya-ambermill");
    await save().click();
    await expect
      .element(page.getByText("That GitHub username is already on file for someone else."))
      .toBeVisible();
    await expect.element(field()).toBeVisible();
  });

  it("is set on a teammate's page by the owner", async () => {
    setup({ rhea: null, zoya: null }, "saved");
    await using _theirs = await opened("/kin", zoya);
    await page.getByRole("button", { name: "GitHub username: Not set" }).click();
    await expect
      .element(
        page.getByText(
          "Avalon Flow uses it to find their pull requests when they ask an agent to review them.",
        ),
      )
      .toBeVisible();
    await userEvent.type(field(), "zoya-ambermill");
    await save().click();
    await expect.element(field()).not.toBeInTheDocument();
    expect(state.saved).toEqual([{ personId: zoya, githubLogin: "zoya-ambermill" }]);
  });

  it("a member changes their own username", async () => {
    setup({ rhea: "invented-old" }, "saved", false, false);
    await using _mine = await opened("/kin", rhea);
    await page.getByRole("button", { name: "GitHub username: invented-old" }).click();
    await userEvent.clear(field());
    await userEvent.type(field(), "invented-new");
    await save().click();
    await expect.element(field()).not.toBeInTheDocument();
    expect(state.saved).toEqual([{ personId: rhea, githubLogin: "invented-new" }]);
  });

  it("shows who set an unconfirmed username and confirms the exact name from Team", async () => {
    setup({}, "saved");
    const profile = {
      personId: zoya,
      displayName: "Zoya",
      handle: "zoya",
      pictureId: null,
      roleTags: [],
      skills: "",
      timeZone: null,
      workHours: null,
      githubLogin: "invented-zoya",
      githubLoginPending: true,
    } satisfies KinPersonProfile;
    await using _team = await render(
      <AppAtomRegistryProvider>
        <KinGithubLoginRow
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine={false}
          editable
          confirmPending
        />
      </AppAtomRegistryProvider>,
      { router: "/kin" },
    );
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restoreViewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    const status = page.getByText("invented-zoya · Set by Zoya, not confirmed");
    const confirm = page.getByRole("button", { name: "Confirm", exact: true });
    for (const width of [390, 1440]) {
      await page.viewport(width, 900);
      await expect.element(status).toBeVisible();
      await expect.element(confirm).toBeVisible();
    }
    await confirm.click();
    expect(state.saved).toEqual([{ personId: zoya, githubLogin: "invented-zoya", confirm: true }]);
  });

  it("tells a member their own unconfirmed username waits for the owner or a co-owner", async () => {
    setup({}, "saved", false, false);
    const profile = {
      personId: rhea,
      displayName: "Rhea",
      handle: "rhea",
      pictureId: null,
      roleTags: [],
      skills: "",
      timeZone: null,
      workHours: null,
      githubLogin: "invented-rhea",
      githubLoginPending: true,
    } satisfies KinPersonProfile;
    await using _mine = await render(
      <AppAtomRegistryProvider>
        <KinGithubLoginRow
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine
          editable
        />
      </AppAtomRegistryProvider>,
      { router: "/kin" },
    );
    await expect
      .element(page.getByText("invented-rhea · Waiting for the owner or a co-owner to confirm it"))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Confirm", exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "GitHub username: invented-rhea" }).click();
    await expect
      .element(page.getByText(/confirms it in Team before Avalon Flow uses it/))
      .toBeVisible();
  });

  it("prompts to confirm a waiting username on a Team row that already has a status", async () => {
    await using _row = await render(
      <div className="w-full">
        <KinSettingsRow
          title="Zoya Sheikh"
          detail="Design"
          status={<KinTeammateStatus status="Away" githubToConfirm />}
          openLabel="Open Zoya Sheikh"
          onOpen={() => {}}
        />
      </div>,
      { router: "/kin" },
    );
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _restoreViewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    const name = page.getByText("Zoya Sheikh");
    for (const width of [390, 1440]) {
      await page.viewport(width, 900);
      await expect.element(page.getByText("Away")).toBeVisible();
      await expect.element(page.getByText("Confirm GitHub")).toBeVisible();
      const shown = name.element();
      expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
    }
  });

  it("isn't on someone else's page when the host doesn't let the reader change it", async () => {
    setup({ rhea: null }, "saved");
    await using _theirs = await opened("/kin", zoya);
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await expect.element(page.getByText("GitHub username")).not.toBeInTheDocument();
  });
});
