import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  savedProfiles: [] as Array<unknown>,
}));

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: () => async (payload: { readonly input: unknown }) => {
      host.savedProfiles.push(payload.input);
      return AsyncResult.success({});
    },
  };
});

vi.mock("./avalonClient", () => ({
  avalonClient: {
    profileUpdate: "profile-update",
  },
}));

vi.mock("./AvalonRouteModalGuard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./AvalonRouteModalGuard")>()),
  useAvalonFormOpen: () => {
    const { useState } = require("react") as typeof import("react");
    return useState(false);
  },
}));

import "~/index.css";
import { render } from "../../test/render";
import { AvalonAwayRow } from "./AvalonAway";
import { AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");

// Type-level guards: omitting `typed` on AvalonSettingsFormDialog must fail typecheck.
export function _typecheckRequiredTypedProp() {
  return (
    <>
      {/* @ts-expect-error typed is required on AvalonSettingsFormDialog */}
      <AvalonSettingsFormDialog
        title="Missing typed"
        submitLabel="Save"
        busy={false}
        onSubmit={() => {}}
        onClose={() => {}}
      >
        <div />
      </AvalonSettingsFormDialog>
    </>
  );
}

describe("Web dialog discard guards", () => {
  it("AvalonAwayForm closes untouched immediately, guards changed away date, and saves cleanly", async () => {
    host.savedProfiles = [];
    const profile: AvalonPersonProfile = {
      personId: AvalonPersonId.make("p-1"),
      displayName: "Rhea",
      handle: "rhea",
      email: null,
      role: "owner",
      title: null,
      about: null,
      timeZone: "UTC",
      workDays: [1, 2, 3, 4, 5],
      workStart: "09:00",
      workEnd: "17:00",
      awayUntil: "2027-01-10",
      awayReturn: null,
      photo: null,
      rev: 1,
    } as unknown as AvalonPersonProfile;

    await using _screen = await render(
      <AvalonAwayRow environmentId={environmentId} orgId={orgId} profile={profile} mine mayEdit />,
    );

    // Untouched Cancel closes immediately.
    await userEvent.click(page.getByRole("button", { name: /Away/ }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // Changing the away date triggers AVALON_FORM_DISCARD on Cancel.
    await userEvent.click(page.getByRole("button", { name: /Away/ }));
    // Back on the 10th: the 9th is the last day away.
    const dateInput = page.getByLabelText("Last day");
    await expect.element(dateInput).toHaveValue("2027-01-09");
    await userEvent.fill(dateInput, "2027-01-20");
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
    await expect.element(dateInput).toHaveValue("2027-01-20");

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    // While the question is up it hides the form, so the form alone would look closed.
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // Booked ahead: the last day follows the first, and the host gets both ends.
    await userEvent.click(page.getByRole("button", { name: /Away/ }));
    await userEvent.fill(page.getByLabelText("First day"), "2099-01-14");
    await expect.element(page.getByLabelText("Last day")).toHaveValue("2099-01-14");
    await userEvent.fill(page.getByLabelText("Last day"), "2099-01-15");
    await userEvent.click(page.getByRole("button", { name: "Set away" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.savedProfiles).toEqual([
      { orgId, personId: profile.personId, awayFrom: "2099-01-14", awayUntil: "2099-01-16" },
    ]);
  });

  it("removes a leave that hasn't started, where I'm back would be", async () => {
    host.savedProfiles = [];
    const profile = {
      personId: AvalonPersonId.make("p-1"),
      displayName: "Rhea",
      timeZone: "UTC",
      awayFrom: "2099-01-14",
      awayUntil: "2099-01-16",
    } as unknown as AvalonPersonProfile;
    await using _screen = await render(
      <AvalonAwayRow environmentId={environmentId} orgId={orgId} profile={profile} mine mayEdit />,
    );
    await userEvent.click(page.getByRole("button", { name: /Away: .*14–15/ }));
    await userEvent.click(page.getByRole("button", { name: "Remove leave" }));
    expect(host.savedProfiles).toEqual([
      { orgId, personId: profile.personId, awayFrom: null, awayUntil: null },
    ]);
  });
});
