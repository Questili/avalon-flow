import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonPeopleProfilesResult,
  AvalonPersonProfile,
} from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { act, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonGroupDialogHost } from "./AvalonGroupDialog";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonClient } from "./avalonClient";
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
  /** Rhea's own quiet hours, as the host holds them. */
  quiet: undefined as { readonly from: string; readonly to: string } | undefined,
  /** Reads of everyone's profile waiting to be answered; null, each is answered at once. */
  reads: null as Array<() => void> | null,
  /** What the next profile save waits for. */
  saving: null as Promise<void> | null,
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
  state.quiet = undefined;
  state.reads = null;
  state.saving = null;
  appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }));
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
  const { AvalonPersonId } = await import("@t3tools/contracts/avalonChat");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  const profile = (personId: string, displayName: string): AvalonPersonProfile => {
    const githubLogin = state.logins[personId];
    return {
      personId: AvalonPersonId.make(personId),
      displayName,
      handle: personId,
      pictureId: personId === "rhea" && state.pictured ? "picture-rhea" : null,
      roleTags: [],
      skills: "",
      timeZone: null,
      workHours: null,
      ...(personId === "rhea" && state.quiet !== undefined ? { quietHours: state.quiet } : {}),
      ...(githubLogin === undefined ? {} : { githubLogin }),
    };
  };
  const profiles = (): AvalonPeopleProfilesResult => ({
    profiles: [profile("rhea", state.ownerName), profile("zoya", "Zoya")],
    ownerPersonId: AvalonPersonId.make("rhea"),
    ...(state.companyQuiet === undefined ? {} : { quietHours: state.companyQuiet }),
  });
  // A read answers with what the host held as it began, and a newer read ends it.
  const read = Atom.make((get) => {
    const answer = R.success(profiles());
    if (state.reads === null) return answer;
    let ended = false;
    get.addFinalizer(() => void (ended = true));
    state.reads.push(() => {
      if (!ended) get.setSelf(answer);
    });
    const shown = get.self<typeof answer>();
    return shown._tag === "Some" ? R.waiting(shown.value) : R.initial(true);
  }).pipe(Atom.keepAlive);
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
      profiles: () => read,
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
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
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
          await state.saving;
          state.updates.push(value.input);
          if ("quietHours" in value.input) state.quiet = value.input.quietHours as never;
          return AsyncResult.success({});
        }
        if (command.label !== "avalon:person:set-github-login")
          return AsyncResult.failure(Cause.fail("unused"));
        if (state.answer === "taken")
          return AsyncResult.failure(
            Cause.fail(
              new AvalonChatError({
                reason: "not_allowed",
                message: "That GitHub username is already linked to someone.",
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
      .element(page.getByText("That GitHub username is already linked to someone."))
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

  it("profile editing alone does not offer changing or removing a teammate's GitHub username", async () => {
    setup({ zoya: "zoya-ambermill" }, "saved", false, false);
    await using _theirs = await opened("/avalon", zoya);
    await expect.element(page.getByText("zoya-ambermill")).toBeVisible();
    expect(
      page.getByRole("button", { name: "GitHub username: zoya-ambermill" }).query(),
    ).toBeNull();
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

  it("switches quiet hours on and off at once, and edits their times on their own", async () => {
    setup({}, "failed");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonQuietHoursSetting environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=notifications" },
    );
    expect(document.getElementById("avalon-quiet-hours")).not.toBeNull();
    const toggle = page.getByRole("switch", { name: "Quiet hours" });
    const change = page.getByRole("button", { name: "Change your quiet hours" });
    await expect.element(toggle).not.toBeChecked();
    await expect.element(change).not.toBeInTheDocument();

    // A failed save says so on the row and puts the switch back.
    await toggle.click();
    await expect.element(page.getByText(/Couldn't save\./)).toBeVisible();
    await expect.element(toggle).not.toBeChecked();
    expect(state.updates).toEqual([]);

    // On saves 22:00 to 07:00 with no form in the way.
    state.answer = "saved";
    await toggle.click();
    await expect.element(toggle).toBeChecked();
    expect(page.getByRole("dialog").elements()).toHaveLength(0);
    expect(state.updates.splice(0)).toEqual([
      { orgId, personId: rhea, quietHours: { from: "22:00", to: "07:00" } },
    ]);

    await change.click();
    const dialog = page.getByRole("dialog", { name: "Quiet hours" });
    const until = dialog.getByLabelText("Quiet until");
    await userEvent.fill(until, "22:00");
    await expect.element(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.fill(until, "06:30");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    expect(state.updates.splice(0)).toEqual([
      { orgId, personId: rhea, quietHours: { from: "22:00", to: "06:30" } },
    ]);

    // Off is held as equal midnight times; on again brings back the times it had.
    await toggle.click();
    await expect.element(toggle).not.toBeChecked();
    await toggle.click();
    await expect.element(toggle).toBeChecked();
    expect(state.updates).toEqual([
      { orgId, personId: rhea, quietHours: { from: "00:00", to: "00:00" } },
      { orgId, personId: rhea, quietHours: { from: "22:00", to: "06:30" } },
    ]);
  });

  const openQuiet = () =>
    render(
      <AppAtomRegistryProvider>
        <AvalonQuietHoursSetting environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
      { router: "/avalon?settings=notifications" },
    );

  it("waits for a save, and an earlier save's late read never puts the switch back", async () => {
    setup({}, "saved");
    await using _screen = await openQuiet();
    const reads: Array<() => void> = (state.reads = []);
    const toggle = page.getByRole("switch", { name: "Quiet hours" });
    await toggle.click();
    await expect.element(toggle).toBeChecked();
    await expect.element(toggle).toBeEnabled();
    expect(reads).toHaveLength(1);

    const saved = Promise.withResolvers<void>();
    state.saving = saved.promise;
    await toggle.click();
    await expect.element(toggle).not.toBeChecked();
    await expect.element(toggle).toBeDisabled();

    // The first save's read comes in only now, saying quiet hours are on.
    await act(() => reads[0]!());
    await expect.element(toggle).not.toBeChecked();
    await act(() => saved.resolve());
    await expect.element(toggle).toBeEnabled();
    await expect.element(toggle).not.toBeChecked();
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    await act(() => reads[1]!());
    await expect.element(toggle).not.toBeChecked();

    // From here what the host says shows again: another device turned them on.
    state.reads = null;
    state.quiet = { from: "20:00", to: "06:00" };
    await act(() =>
      appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } })),
    );
    await expect.element(toggle).toBeChecked();
  });

  it("opens no times while the switch is saving", async () => {
    setup({}, "saved");
    await using _screen = await openQuiet();
    const saved = Promise.withResolvers<void>();
    state.saving = saved.promise;
    await page.getByRole("switch", { name: "Quiet hours" }).click();
    const change = page.getByRole("button", { name: "Change your quiet hours" });
    await change.click();
    expect(page.getByRole("dialog").elements()).toHaveLength(0);
    await act(() => saved.resolve());
    await expect.element(page.getByRole("switch", { name: "Quiet hours" })).toBeEnabled();
    await change.click();
    await expect.element(page.getByRole("dialog", { name: "Quiet hours" })).toBeVisible();
  });

  it("takes a failed save of the times away with the form that is cancelled", async () => {
    setup({}, "failed");
    state.companyQuiet = { from: "21:00", to: "08:00" };
    await using _screen = await openQuiet();
    await act(() =>
      appAtomRegistry.refresh(avalonClient.profiles({ environmentId, input: { orgId } })),
    );
    await page.getByRole("button", { name: "Change your quiet hours" }).click();
    const dialog = page.getByRole("dialog", { name: "Quiet hours" });
    await userEvent.fill(dialog.getByLabelText("Quiet until"), "06:30");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect.element(dialog.getByText(/Couldn't save\./)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(page.getByText(/Couldn't save\./)).not.toBeInTheDocument();
    await expect.element(page.getByRole("switch", { name: "Quiet hours" })).toBeChecked();
  });
});
