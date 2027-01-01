import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonSpaceField, AvalonSpaceList } from "@t3tools/contracts/avalonSpace";
import type { AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createBrowserHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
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
import { useState } from "react";
import { AvalonAwayRow } from "./AvalonAway";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { ownTestRouter } from "./avalonTestRouter.testkit";
import type { FieldKit } from "./space/kit";
import { RecordProperties } from "./space/RecordProperties";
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

/** On the browser's own history: a test router's never asks before Back. */
async function showOnBrowserHistory(component: () => React.ReactNode) {
  const stack = new AsyncDisposableStack();
  const before = window.location.href;
  stack.defer(() => window.history.replaceState(null, "", before));
  const history = createBrowserHistory();
  stack.defer(() => history.destroy());
  history.push("/avalon/first");
  history.flush();
  const owned = ownTestRouter("/avalon", () =>
    createRouter({ routeTree: createRootRoute({ component }), history }),
  )!;
  stack.defer(owned.dispose);
  stack.use(await render(<RouterProvider router={owned.router} />, { router: false }));
  return { history, [Symbol.asyncDispose]: () => stack.disposeAsync() };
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

  it("asks before another page or browser Back loses typed words, and never after a save", async () => {
    const go = vi.fn<() => void>();
    function NoteForm() {
      const [note, setNote] = useState("");
      const discard = useAvalonFormDiscard(note !== "", () => setNote(""));
      return (
        <>
          <input aria-label="Note" value={note} onChange={(event) => setNote(event.target.value)} />
          <button
            type="button"
            onClick={() => {
              setNote("");
              go();
            }}
          >
            Save and open
          </button>
          {discard.ask}
        </>
      );
    }
    await using shown = await showOnBrowserHistory(NoteForm);
    const { history } = shown;
    const open = (path: string) => history.push(path);
    const at = () => window.location.pathname;
    const question = page.getByText(AVALON_FORM_DISCARD.title);
    const note = page.getByLabelText("Note");

    // Untouched: another page opens without a question.
    open("/avalon/second");
    await expect.poll(at).toBe("/avalon/second");

    // Typed: Back and another page both ask, and Keep editing keeps the words and the place.
    await userEvent.fill(note, "Call Rhea");
    for (const leave of [() => window.history.back(), () => open("/avalon/third")]) {
      leave();
      await expect.element(question).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
      await expect.element(question).not.toBeInTheDocument();
      await expect.element(note).toHaveValue("Call Rhea");
      await expect.poll(at).toBe("/avalon/second");
    }
    // Closing the tab gets the browser's own warning.
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);

    // Discard goes on, once.
    open("/avalon/third");
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    await expect.poll(at).toBe("/avalon/third");
    await expect.element(question).not.toBeInTheDocument();

    // A save that clears the form and moves on in the same turn is never asked about.
    await userEvent.fill(note, "Saved");
    go.mockImplementation(() => open("/avalon/made"));
    await userEvent.click(page.getByRole("button", { name: "Save and open" }));
    await expect.poll(at).toBe("/avalon/made");
    await expect.element(question).not.toBeInTheDocument();
  });

  it("lets a click elsewhere save a record's field and move on without a question", async () => {
    let finish: (saved: boolean) => void = () => {};
    const edit = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
    const field = { name: "city", label: "City", kind: "text", writes: true };
    const Page = () => (
      <>
        <RecordProperties
          kit={
            {
              edit,
              mayChange: true,
              m: (text: string) => text,
              now: 0,
              view: { zone: "UTC", people: [] },
            } as unknown as FieldKit
          }
          list={{ fields: [field] } as unknown as AvalonSpaceList}
          row={{ key: "r1", rev: 1, values: { city: "Pune" }, can: { edit: true, remove: false } }}
          fields={[field] as unknown as ReadonlyArray<AvalonSpaceField>}
        />
        <button type="button" onClick={() => shown.history.push("/avalon/second")}>
          Another page
        </button>
      </>
    );
    await using shown = await showOnBrowserHistory(Page);
    const { history } = shown;
    await userEvent.fill(page.getByLabelText("City"), "Mumbai");
    await userEvent.click(page.getByRole("button", { name: "Another page" }));
    // The save is still on its way, and nothing was asked.
    await expect.poll(() => window.location.pathname).toBe("/avalon/second");
    expect(edit).toHaveBeenCalledOnce();
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
    // Refused: the words are still there, and leaving asks again.
    finish(false);
    await expect.element(page.getByLabelText("City")).toBeEnabled();
    history.push("/avalon/third");
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
  });

  it("drops one of two edits alone, and asks nothing while a save runs until it fails", async () => {
    function TwoEdits() {
      const [edits, setEdits] = useState({ A: "", B: "" });
      const [saving, setSaving] = useState(false);
      const discard = useAvalonFormDiscard(
        edits.A !== "" || edits.B !== "",
        () => setEdits({ A: "", B: "" }),
        { saving },
      );
      const edit = (id: "A" | "B", text: string) => setEdits((held) => ({ ...held, [id]: text }));
      return (
        <>
          {(["A", "B"] as const).map((id) => (
            <input
              key={id}
              aria-label={id}
              value={edits[id]}
              onChange={(event) => edit(id, event.target.value)}
            />
          ))}
          <button type="button" onClick={() => discard.askAbout(() => edit("B", ""))}>
            Cancel B
          </button>
          <button type="button" onClick={() => setSaving(!saving)}>
            {saving ? "Fail" : "Save"}
          </button>
          {discard.ask}
        </>
      );
    }
    await using shown = await showOnBrowserHistory(TwoEdits);
    const at = () => window.location.pathname;
    const question = page.getByText(AVALON_FORM_DISCARD.title);
    await userEvent.fill(page.getByLabelText("A"), "First");
    await userEvent.fill(page.getByLabelText("B"), "Second");
    await userEvent.click(page.getByRole("button", { name: "Cancel B" }));
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    await expect.element(question).not.toBeInTheDocument();
    await expect.element(page.getByLabelText("B")).toHaveValue("");
    await expect.element(page.getByLabelText("A")).toHaveValue("First");

    await userEvent.click(page.getByRole("button", { name: "Save" }));
    shown.history.push("/avalon/second");
    await expect.poll(at).toBe("/avalon/second");
    await expect.element(question).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Fail" }));
    shown.history.push("/avalon/third");
    await expect.element(question).toBeVisible();
    expect(at()).toBe("/avalon/second");
  });
});
