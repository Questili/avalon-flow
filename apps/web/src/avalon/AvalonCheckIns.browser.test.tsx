import {
  EnvironmentId,
  AvalonAgentId,
  AvalonMemoryItemId,
  AvalonOrgId,
  type AvalonCheckIn,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { CheckInDialog, AvalonCheckInsPage } from "./AvalonCheckIns";

const host = vi.hoisted(() => ({
  checkIns: [] as Array<unknown>,
  acts: [] as Array<string>,
  /** Answers the Run now that is waiting: null for done, else the host's refusal. */
  answer: null as null | ((refusal: string | null) => void),
}));

vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { Atom, AsyncResult: R } = await import("effect/reactivity");
  const read = Atom.make(() =>
    R.success({
      zone: "Asia/Kolkata",
      checkIns: host.checkIns,
      agents: [{ agentId: "agent-chief", name: "Chief of staff" }],
    }),
  );
  const allowed = Atom.make(true);
  return {
    ...real,
    refreshAvalonBriefs: () => {},
    avalonClient: {
      ...real.avalonClient,
      checkIns: () => read,
      checkInSave: { ...real.avalonClient.checkInSave, permissionAtom: () => allowed },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      () =>
      ({ input }: { readonly input: { readonly scheduleId: string; readonly action: string } }) => {
        host.acts.push(`${input.action}:${input.scheduleId}`);
        return new Promise((resolve) => {
          host.answer = (refusal) => {
            host.answer = null;
            resolve(
              refusal === null
                ? AsyncResult.success(undefined)
                : AsyncResult.failure(
                    Cause.fail(new AvalonChatError({ reason: "invalid_state", message: refusal })),
                  ),
            );
          };
        });
      },
  };
});

const checkIn = (slug: string, over: Partial<AvalonCheckIn> = {}): AvalonCheckIn => ({
  scheduleId: AvalonMemoryItemId.make(`checkin-${slug}`),
  title: slug === "weekly" ? "Weekly brief" : "Morning check-in",
  what: "Look over the week.",
  agentId: AvalonAgentId.make("agent-chief"),
  agentName: "Chief of staff",
  at: "09:00",
  days: [1],
  on: true,
  runNowPending: false,
  ...over,
});
const result = {
  zone: "Europe/Oslo",
  checkIns: [],
  agents: [{ agentId: AvalonAgentId.make("agent-chief"), name: "Chief of staff" }],
};
const sheet = (one: AvalonCheckIn, onPipeline: (id: string, on: boolean) => Promise<boolean>) => (
  <CheckInDialog
    checkIn={one}
    result={result}
    onSave={async () => true}
    onRemove={async () => true}
    onPipeline={onPipeline}
    onClose={() => {}}
  />
);

describe("the weekly brief's sheet", () => {
  it("has the pipeline switch, saved with the rest on Save", async () => {
    const onPipeline = vi.fn(async () => true);
    // router: false: the sheet is a dialog with no links of its own.
    await using _screen = await render(sheet(checkIn("weekly", { numbers: [] }), onPipeline), {
      router: false,
    });
    const toggle = page.getByRole("switch", { name: "Add the pipeline to Monday's numbers" });
    await expect.element(toggle).not.toBeChecked();
    await expect
      .element(
        page.getByText(
          "Three lines Avalon Flow counts: what's open, last week's wins and losses, and late follow-ups.",
        ),
      )
      .toBeVisible();
    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(onPipeline).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Save check-in" }));
    await vi.waitFor(() =>
      expect(onPipeline).toHaveBeenCalledExactlyOnceWith("checkin-weekly", true),
    );
  });

  it("is on no other check-in's sheet", async () => {
    // router: false: the sheet is a dialog with no links of its own.
    await using _screen = await render(
      sheet(checkIn("morning"), async () => true),
      {
        router: false,
      },
    );
    await expect.element(page.getByText("Days")).toBeVisible();
    await expect
      .element(page.getByRole("switch", { name: "Add the pipeline to Monday's numbers" }))
      .not.toBeInTheDocument();
  });
});

describe("Settings → Check-ins, Run now", () => {
  const environmentId = EnvironmentId.make("env-1");
  const orgId = AvalonOrgId.make("org-1");
  const setup = (checkIns: ReadonlyArray<AvalonCheckIn>) => {
    host.checkIns = [...checkIns];
    host.acts = [];
    host.answer = null;
  };
  const renderPage = () =>
    render(
      <AppAtomRegistryProvider>
        <AvalonCheckInsPage environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
    );
  const openDialog = () =>
    userEvent.click(page.getByRole("button", { name: "Edit check-in: Morning check-in" }));

  it("omits the row ellipsis menu, says Starting from Run now in the dialog, and sends one request for two presses", async () => {
    setup([checkIn("morning")]);
    await using _screen = await renderPage();
    expect(page.getByRole("button", { name: /Actions for/i }).query()).toBeNull();
    await openDialog();
    const dialog = page.getByRole("dialog");
    await userEvent.click(dialog.getByRole("button", { name: "Run now" }));
    const again = dialog.getByRole("button", { name: "Starting" });
    await expect.element(again).toBeDisabled();
    await userEvent.click(again, { force: true });
    expect(host.acts).toEqual(["run_now:checkin-morning"]);
    host.answer?.(null);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("disables Run now in the dialog on a check-in that is off", async () => {
    setup([checkIn("morning", { on: false })]);
    await using _screen = await renderPage();
    await openDialog();
    const button = page.getByRole("dialog").getByRole("button", { name: "Run now" });
    await expect.element(button).toBeDisabled();
    await expect.element(button).toHaveAttribute("title", "Turn it on to run it now");
  });

  it("shows the host's refusal in the dialog and on the check-in's own row", async () => {
    setup([checkIn("morning")]);
    await using _screen = await renderPage();
    await openDialog();
    const dialog = page.getByRole("dialog");
    await userEvent.click(dialog.getByRole("button", { name: "Run now" }));
    host.answer?.("Resume this item before running it now.");
    await expect.element(dialog.getByText("Resume this item before running it now.")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    const refusal = page.getByText("Resume this item before running it now.");
    await expect.element(refusal).toBeVisible();
    // On the row it is about, not under the list.
    expect(refusal.element().closest("[data-slot=avalon-settings-row]")?.textContent).toContain(
      "Morning check-in",
    );
    expect(page.getByText("Starting").query()).toBeNull();
  });
});
