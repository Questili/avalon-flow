import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonPeopleProfilesResult,
  type AvalonPersonProfile,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonGroupDialogHost } from "./AvalonGroupDialog";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { openAvalonProfile } from "./AvalonProfileSheet";
import { AvalonOwnerNameGate } from "./AvalonOwnerNameGate";
import { AvalonProfileSheetGate } from "./AvalonProfileSheetGate";
import { AvalonGithubLoginRow, AvalonTeammateStatus } from "./AvalonGithubLogin";
import { AvalonQuietHoursSetting } from "./settings/AvalonQuietHoursSetting";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";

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
  /** What everyone reads for the owner, Rhea. */
  ownerName: "Rhea",
  /** Whether Rhea has a picture of her own. */
  pictured: false,
  /** How the next save is answered. */
  answer: "saved" as "saved" | "taken" | "failed",
  /** Whether the reader is the owner or a co-owner. */
  ownerLevel: true,
  /** Optional company quiet hours for testing turning quiet hours off. */
  companyQuiet: undefined as { readonly from: string; readonly to: string } | undefined,
}));

function setup(
  logins: Record<string, string | null | undefined>,
  answer: "saved" | "taken" | "failed",
  pictured = false,
  ownerLevel = true,
) {
  state.ownerLevel = ownerLevel;
  state.logins = logins;
  state.saved = [];
  state.updates = [];
  state.answer = answer;
  state.pictured = pictured;
  state.companyQuiet = undefined;
}

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
const rhea = AvalonPersonId.make("rhea");
const zoya = AvalonPersonId.make("zoya");

vi.mock("./useAvalonHost", async (importOriginal) => {
  const host = {
    _tag: "host",
    environmentId: "env-1",
    connected: true,
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [{ orgId: "org-1", agents: [] }],
        me: [{ orgId: "org-1", personId: "rhea", displayName: "Rhea" }],
      },
    },
  };
  return {
    ...(await importOriginal<typeof import("./useAvalonHost")>()),
    useAvalonHost: () => host,
    useAvalonHostAt: () => host,
  };
});

vi.mock("./avalonPictures", async () => {
  const { AsyncResult: R } = await import("effect/reactivity");
  const contracts = await import("@t3tools/contracts");
  const profile = (personId: string, displayName: string): AvalonPersonProfile => {
    const githubLogin = state.logins[personId];
    return {
      personId: contracts.AvalonPersonId.make(personId),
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
  const profiles = (): AvalonPeopleProfilesResult => ({
    profiles: [profile("rhea", state.ownerName), profile("zoya", "Zoya")],
    ownerPersonId: contracts.AvalonPersonId.make("rhea"),
    ...(state.companyQuiet === undefined ? {} : { quietHours: state.companyQuiet }),
  });
  return { useAvalonProfiles: () => R.success(profiles()) };
});

vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null, AvalonInitials: () => null }));
vi.mock("./AvalonAway", () => ({ AvalonAwayRow: () => null }));
vi.mock("./AvalonTasksKeys", () => ({ AvalonTasksKeysSection: () => null }));
vi.mock("./AvalonDevices", () => ({ AvalonMyDevices: () => null }));
vi.mock("./useAvalonOwnerLevel", () => ({
  useAvalonOwnerLevel: () => state.ownerLevel,
  useAvalonOwnerLevelKnown: () => state.ownerLevel,
}));
vi.mock("./useOpenAvalonPeopleChat", () => ({ useOpenAvalonPeopleChat: () => async () => null }));
vi.mock("./avalonClient", async (importOriginal) => {
  const original = await importOriginal<typeof import("./avalonClient")>();
  const { AsyncResult: R, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  // What New group lists: nobody here but the reader's teammates.
  const leads = Atom.make(() => R.success({ leads: [] }));
  const people = Atom.make(() =>
    R.success({ people: [{ personId: "zoya", displayName: "Zoya" }], joined: ["zoya"] }),
  );
  const github = Atom.make(() =>
    R.success({
      configured: true,
      account: { login: "ambermill", repos: [], connectedAt: "2026-12-01T00:00:00.000Z" },
    }),
  );
  return {
    ...original,
    avalonClient: {
      ...original.avalonClient,
      leads: () => leads,
      people: () => people,
      github: () => github,
      // Not one who hands out access, so New group reads no invites.
      inviteCreate: { ...original.avalonClient.inviteCreate, permissionAtom: () => denied },
      profileUpdate: { ...original.avalonClient.profileUpdate, permissionAtom: () => allowed },
      personSetGithubLogin: {
        ...original.avalonClient.personSetGithubLogin,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  const { AvalonChatError } = await import("@t3tools/contracts");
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
        if (command.label === "avalon:profile:update") {
          if (state.answer === "failed")
            return AsyncResult.failure(Cause.fail(new Error("socket closed")));
          state.updates.push(value.input);
          return AsyncResult.success({});
        }
        if (command.label !== "avalon:person:set-github-login")
          return AsyncResult.failure(Cause.fail("unused"));
        if (state.answer === "taken")
          return AsyncResult.failure(
            Cause.fail(
              new AvalonChatError({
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

const opened = async (path: string, personId: AvalonPersonId) => {
  const screen = await render(
    <AppAtomRegistryProvider>
      <AvalonProfileSheetGate />
    </AppAtomRegistryProvider>,
    { router: path },
  );
  await act(() => openAvalonProfile({ environmentId, orgId, personId }));
  return screen;
};

describe("a person's profile over an Avalon page", () => {
  it("opens, closes, and opens again without reloading", async () => {
    await using _screen = await opened("/avalon", zoya);
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();
    await expect.element(page.getByRole("heading", { name: "Zoya" })).not.toBeInTheDocument();
    await act(() => openAvalonProfile({ environmentId, orgId, personId: rhea }));
    await expect.element(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Edit name: Rhea" })).toBeVisible();
  });
});

/** Sheets and dialogs on screen, counted as the UI walk's one-sheet rule counts them. */
const overlaysShown = () =>
  [...document.querySelectorAll("[data-slot=dialog-popup],[data-slot=sheet-popup]")].filter(
    (one) =>
      (one as HTMLElement).offsetParent !== null || getComputedStyle(one).position === "fixed",
  ).length;

describe("an owner nobody has named", () => {
  const gate = (path = "/avalon") =>
    render(
      <AppAtomRegistryProvider>
        <AvalonOwnerNameGate />
      </AppAtomRegistryProvider>,
      { router: path },
    );
  const ask = page.getByRole("dialog", { name: "Set up your profile" });

  it("is asked for their name once, and may skip it", async () => {
    setup({}, "saved");
    localStorage.clear();
    state.ownerName = "Owner";
    await using _named = {
      [Symbol.asyncDispose]: async () => {
        state.ownerName = "Rhea";
        localStorage.clear();
      },
    };
    {
      await using _first = await gate();
      await userEvent.fill(ask.getByRole("textbox", { name: "Your name" }), " Rhea ");
      await ask.getByRole("button", { name: "Continue" }).click();
      await expect.element(ask).not.toBeInTheDocument();
      expect(state.updates).toEqual([{ orgId, personId: rhea, displayName: "Rhea" }]);
    }
    localStorage.clear();
    {
      await using _again = await gate();
      await ask.getByRole("button", { name: "Close" }).click();
      await expect.element(ask).not.toBeInTheDocument();
    }
    await using _later = await gate();
    await expect.element(ask).not.toBeInTheDocument();
    expect(state.updates).toHaveLength(1);
  });
});

describe("a profile and New group", () => {
  it("Back to a profile while New group is open keeps one sheet, and the profile comes after", async () => {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonProfileSheetGate />
        <AvalonGroupDialogHost />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await act(() => openAvalonProfile({ environmentId, orgId, personId: zoya }));
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    // On to another page, then New group with a name typed, then Back to the profile's page.
    await act(() => screen.router!.history.push("/avalon/tasks"));
    await expect.element(page.getByRole("heading", { name: "Zoya" })).not.toBeInTheDocument();
    await act(() =>
      appAtomRegistry.set(avalonGroupFormAtom, { environmentId, orgId, chatId: null }),
    );
    const group = page.getByRole("dialog", { name: "New group" });
    await userEvent.fill(group.getByRole("textbox", { name: "Name" }), "Launch crew");
    await act(() => screen.router!.history.back());
    await expect.poll(() => screen.router!.history.location.search).toContain("profile=zoya");
    await expect.poll(overlaysShown).toBe(1);
    await expect.element(group.getByRole("textbox", { name: "Name" })).toHaveValue("Launch crew");
    // Done with New group, the profile its page holds is there.
    await userEvent.click(group.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("button", { name: "Discard" }));
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await expect.poll(overlaysShown).toBe(1);
  });
});

describe("editing a profile", () => {
  it("takes the picture away only when the form is saved", async () => {
    setup({}, "saved", true);
    await using _mine = await opened("/avalon", rhea);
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
    await using _mine = await opened("/avalon", rhea);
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
    await using _mine = await opened("/avalon", rhea);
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
    await using _mine = await opened("/avalon", rhea);
    expect(document.getElementById("avalon-github-username")?.textContent).toContain("Not set");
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
    await using _mine = await opened("/avalon", rhea);
    await page.getByRole("button", { name: "GitHub username: rhea-ambermill" }).click();
    await page.getByRole("button", { name: "Remove" }).click();
    await expect.element(page.getByText("Remove the GitHub username?")).toBeVisible();
    expect(state.saved).toEqual([]);
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await vi.waitFor(() => expect(state.saved).toEqual([{ personId: rhea, githubLogin: null }]));
  });

  it("says when someone else already has it, without saying who", async () => {
    setup({ rhea: null }, "taken");
    await using _mine = await opened("/avalon", rhea);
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
    await using _theirs = await opened("/avalon", zoya);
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
    await using _mine = await opened("/avalon", rhea);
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
    } satisfies AvalonPersonProfile;
    await using _team = await render(
      <AppAtomRegistryProvider>
        <AvalonGithubLoginRow
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine={false}
          editable
          confirmPending
        />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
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

  it("tells a member their own unconfirmed username waits for an owner", async () => {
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
    } satisfies AvalonPersonProfile;
    await using _mine = await render(
      <AppAtomRegistryProvider>
        <AvalonGithubLoginRow
          environmentId={environmentId}
          orgId={orgId}
          profile={profile}
          mine
          editable
        />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await expect
      .element(page.getByText("invented-rhea · Waiting for an owner to confirm it"))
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
        <AvalonSettingsRow
          title="Zoya Sheikh"
          detail="Design"
          status={<AvalonTeammateStatus status="Away" githubToConfirm />}
          openLabel="Open Zoya Sheikh"
          onOpen={() => {}}
        />
      </div>,
      { router: "/avalon" },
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
    await using _theirs = await opened("/avalon", zoya);
    await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
    await expect.element(page.getByText("GitHub username")).not.toBeInTheDocument();
  });
});

describe("quiet hours on Notifications rather than your own Profile", () => {
  it("hides quiet hours on your own profile while keeping it read-only on a teammate's", async () => {
    setup({}, "saved");
    {
      await using _mine = await opened("/avalon", rhea);
      await expect.element(page.getByRole("heading", { name: "Your profile" })).toBeVisible();
      await expect.element(page.getByText("Quiet hours")).not.toBeInTheDocument();
      await page.getByRole("button", { name: "Edit name: Rhea" }).click();
      await expect.element(page.getByRole("dialog", { name: "Edit profile" })).toBeVisible();
      await expect.element(page.getByLabelText("Quiet from")).not.toBeInTheDocument();
    }
    {
      await using _theirs = await opened("/avalon", zoya);
      await expect.element(page.getByRole("heading", { name: "Zoya" })).toBeVisible();
      await expect.element(page.getByText("Quiet hours")).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: /quiet hours/i }))
        .not.toBeInTheDocument();
    }
  });

  it("edits your own quiet hours in place on Notifications and saves only quietHours", async () => {
    setup({}, "failed");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonQuietHoursSetting environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=notifications" },
    );
    expect(document.getElementById("avalon-quiet-hours")).not.toBeNull();
    await expect.element(page.getByText("Off")).toBeVisible();
    // Untouched Cancel closes immediately; off hides the times and names "Quiet hours" once.
    await page.getByRole("button", { name: "Change your quiet hours" }).click();
    const dialog = page.getByRole("dialog", { name: "Quiet hours" });
    await expect.element(dialog).toBeVisible();
    expect(dialog.element().textContent?.match(/Quiet hours/gi)).toHaveLength(1);
    const toggle = dialog.getByRole("switch", { name: "Quiet hours" });
    await expect.element(toggle).not.toBeChecked();
    await expect.element(dialog.getByLabelText("Quiet from")).not.toBeInTheDocument();
    await expect.element(dialog.getByLabelText("Quiet until")).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(dialog).not.toBeInTheDocument();

    // Turning on fills 22:00 to 07:00; toggling off and back on restores edited times;
    // a failed save shows the error in place and retrying saves only quietHours.
    await page.getByRole("button", { name: "Change your quiet hours" }).click();
    await toggle.click();
    await expect.element(toggle).toBeChecked();
    const from = dialog.getByLabelText("Quiet from");
    const until = dialog.getByLabelText("Quiet until");
    await expect.element(from).toHaveValue("22:00");
    await expect.element(until).toHaveValue("07:00");
    await userEvent.fill(from, "23:00");
    await userEvent.fill(until, "06:30");
    await toggle.click();
    await expect.element(from).not.toBeInTheDocument();
    await toggle.click();
    await expect.element(from).toHaveValue("23:00");
    await expect.element(until).toHaveValue("06:30");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.element(dialog.getByText(/Couldn't save\./)).toBeVisible();
    state.answer = "saved";
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(state.updates).toEqual([
      { orgId, personId: rhea, quietHours: { from: "23:00", to: "06:30" } },
    ]);
  });

  it("turns active quiet hours off and saves equal midnight times", async () => {
    setup({}, "saved");
    state.companyQuiet = { from: "21:00", to: "08:00" };
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonQuietHoursSetting environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=notifications" },
    );
    await page.getByRole("button", { name: "Change your quiet hours" }).click();
    const dialog = page.getByRole("dialog", { name: "Quiet hours" });
    const toggle = dialog.getByRole("switch", { name: "Quiet hours" });
    await expect.element(toggle).toBeChecked();
    await expect.element(dialog.getByLabelText("Quiet from")).toHaveValue("21:00");
    await expect.element(dialog.getByLabelText("Quiet until")).toHaveValue("08:00");
    await toggle.click();
    await expect.element(toggle).not.toBeChecked();
    await expect.element(dialog.getByLabelText("Quiet from")).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(state.updates).toEqual([
      { orgId, personId: rhea, quietHours: { from: "00:00", to: "00:00" } },
    ]);
  });
});
