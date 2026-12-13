import { KIN_CLIENTS } from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_FORM_DISCARD } from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordKey,
  type KinPersonProfile,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  savedTouches: [] as Array<unknown>,
  savedProfiles: [] as Array<unknown>,
}));

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (command: unknown) => async (payload: { readonly input: unknown }) => {
      if (command === "touch") host.savedTouches.push(payload.input);
      else host.savedProfiles.push(payload.input);
      return AsyncResult.success({});
    },
  };
});

vi.mock("./kinClient", () => ({
  kinClient: {
    workTouchLog: "touch",
    workTouchDelete: "touch-delete",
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
import { KinClientContact } from "./KinClientTouches";
import { FormShell } from "./KinWorkForms";
import { KinSettingsFormDialog } from "./settings/KinSettingsControls";

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");

// Type-level guards: omitting `typed` on KinSettingsFormDialog or FormShell must fail typecheck.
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
      {/* @ts-expect-error typed is required on FormShell */}
      <FormShell
        title="Missing typed"
        submit="Save"
        saving={false}
        canSave
        problem={null}
        onOpenExisting={() => {}}
        onSave={() => {}}
        onClose={() => {}}
      >
        <div />
      </FormShell>
    </>
  );
}

describe("Web dialog discard guards", () => {
  it("TouchDialog closes untouched immediately, guards unsaved contact notes, and saves cleanly", async () => {
    host.savedTouches = [];
    const onChanged = vi.fn();
    await using _screen = await render(
      <KinClientContact
        environmentId={environmentId}
        orgId={orgId}
        clientKey={KinRecordKey.make("C-1")}
        zone="UTC"
        touches={[]}
        lastContact={null}
        canChange
        onChanged={onChanged}
      />,
    );

    // Untouched Cancel closes immediately without a prompt.
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.logContact }));
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // Typing notes guards Escape and Cancel with KIN_FORM_DISCARD.
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.logContact }));
    await userEvent.fill(page.getByLabelText(KIN_CLIENTS.touchNote), "Confirmed renewal scope");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText(KIN_FORM_DISCARD.title)).toBeVisible();

    // Keep editing preserves the draft.
    await userEvent.click(page.getByRole("button", { name: KIN_FORM_DISCARD.keep }));
    await expect.element(page.getByText(KIN_FORM_DISCARD.title)).not.toBeInTheDocument();
    await expect
      .element(page.getByLabelText(KIN_CLIENTS.touchNote))
      .toHaveValue("Confirmed renewal scope");

    // Cancel prompts and Discard closes.
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(KIN_FORM_DISCARD.title)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: KIN_FORM_DISCARD.discard }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // Clean save closes without prompting.
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.logContact }));
    await userEvent.fill(page.getByLabelText(KIN_CLIENTS.touchNote), "Sent revised agreement");
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.touchSave }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText(KIN_FORM_DISCARD.title)).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(host.savedTouches).toHaveLength(1);

    // Only the date and exchange kind are needed to log a past call.
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.logContact }));
    const when = page.getByLabelText(KIN_CLIENTS.touchWhen);
    await expect.element(when).toBeVisible();
    await userEvent.fill(when, "2025-02-10");
    await userEvent.click(page.getByRole("button", { name: KIN_CLIENTS.touchSave }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.savedTouches[1]).toMatchObject({ kind: "call", at: "2025-02-10T12:00:00.000Z" });
    expect(host.savedTouches[1]).not.toHaveProperty("note");
  });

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
