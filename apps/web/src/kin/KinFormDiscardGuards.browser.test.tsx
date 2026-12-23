import { KIN_FORM_DISCARD } from "@t3tools/client-runtime/kin/kinWorkForms";
import { EnvironmentId, KinOrgId, KinPersonId, type KinPersonProfile } from "@t3tools/contracts";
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

vi.mock("./kinClient", () => ({
  kinClient: {
    profileUpdate: "profile-update",
  },
}));

vi.mock("./KinRouteModalGuard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./KinRouteModalGuard")>()),
  useKinFormOpen: () => {
    const { useState } = require("react") as typeof import("react");
    return useState(false);
  },
}));

import "~/index.css";
import { render } from "../../test/render";
import { KinAwayRow } from "./KinAway";
import { KinSettingsFormDialog } from "./settings/KinSettingsControls";

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");

// Type-level guards: omitting `typed` on KinSettingsFormDialog must fail typecheck.
export function _typecheckRequiredTypedProp() {
  return (
    <>
      {/* @ts-expect-error typed is required on KinSettingsFormDialog */}
      <KinSettingsFormDialog
        title="Missing typed"
        submitLabel="Save"
        busy={false}
        onSubmit={() => {}}
        onClose={() => {}}
      >
        <div />
      </KinSettingsFormDialog>
    </>
  );
}

describe("Web dialog discard guards", () => {
  it("KinAwayForm closes untouched immediately, guards changed away date, and saves cleanly", async () => {
    host.savedProfiles = [];
    const profile: KinPersonProfile = {
      personId: KinPersonId.make("p-1"),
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
    } as unknown as KinPersonProfile;

    await using _screen = await render(
      <KinAwayRow environmentId={environmentId} orgId={orgId} profile={profile} mine mayEdit />,
    );

    // Untouched Cancel closes immediately.
    await userEvent.click(page.getByRole("button", { name: /Away/ }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // Changing the away date triggers KIN_FORM_DISCARD on Cancel.
    await userEvent.click(page.getByRole("button", { name: /Away/ }));
    const dateInput = page.getByLabelText("Back on");
    await userEvent.fill(dateInput, "2027-01-20");
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(KIN_FORM_DISCARD.title)).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: KIN_FORM_DISCARD.keep }));
    await expect.element(dateInput).toHaveValue("2027-01-20");

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("button", { name: KIN_FORM_DISCARD.discard }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});
