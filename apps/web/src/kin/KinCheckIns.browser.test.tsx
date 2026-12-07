import {
  EnvironmentId,
  KinAgentId,
  KinMemoryItemId,
  KinOrgId,
  type KinCheckIn,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { CheckInDialog, KinCheckInsPage } from "./KinCheckIns";

const host = vi.hoisted(() => ({
  checkIns: [] as Array<unknown>,
  acts: [] as Array<string>,
  /** Answers the Run now that is waiting: null for done, else the host's refusal. */
  answer: null as null | ((refusal: string | null) => void),
}));

vi.mock("./kinClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./kinClient")>();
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
    refreshKinBriefs: () => {},
    kinClient: {
      ...real.kinClient,
      checkIns: () => read,
      checkInSave: { ...real.kinClient.checkInSave, permissionAtom: () => allowed },
    },
  };
});
vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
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
                    Cause.fail(new KinChatError({ reason: "invalid_state", message: refusal })),
                  ),
            );
          };
        });
      },
  };
});

const checkIn = (slug: string, over: Partial<KinCheckIn> = {}): KinCheckIn => ({
  scheduleId: KinMemoryItemId.make(`checkin-${slug}`),
  title: slug === "weekly" ? "Weekly brief" : "Morning check-in",
  what: "Look over the week.",
  agentId: KinAgentId.make("agent-chief"),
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
  agents: [{ agentId: KinAgentId.make("agent-chief"), name: "Chief of staff" }],
};
const sheet = (one: KinCheckIn, onPipeline: (id: string, on: boolean) => Promise<boolean>) => (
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
  const orgId = KinOrgId.make("org-1");
  const setup = (checkIns: ReadonlyArray<KinCheckIn>) => {
    host.checkIns = [...checkIns];
    host.acts = [];
    host.answer = null;
  };
  const renderPage = () =>
    render(
      <AppAtomRegistryProvider>
        <KinCheckInsPage environmentId={environmentId} orgId={orgId} />
      </AppAtomRegistryProvider>,
    );
  const openMenu = () =>
    userEvent.click(page.getByRole("button", { name: /Morning check-in/, exact: false }).last());

  it("says Starting from the press and sends one request for two presses", async () => {
    setup([checkIn("morning")]);
    await using _screen = await renderPage();
    await openMenu();
    await userEvent.click(page.getByRole("menuitem", { name: "Run now" }));
    await expect.element(page.getByText("Starting")).toBeVisible();
    await openMenu();
    const again = page.getByRole("menuitem", { name: "Starting" });
    await expect.element(again).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(again, { force: true });
    expect(host.acts).toEqual(["run_now:checkin-morning"]);
    host.answer?.(null);
  });

  it("is not offered on a check-in that is off", async () => {
    setup([checkIn("morning", { on: false })]);
    await using _screen = await renderPage();
    await openMenu();
    await expect
      .element(page.getByRole("menuitem", { name: "Turn it on to run it now" }))
      .toHaveAttribute("aria-disabled", "true");
    expect(page.getByRole("menuitem", { name: "Run now" }).query()).toBeNull();
  });

  it("shows the host's refusal on the check-in's own row", async () => {
    setup([checkIn("morning")]);
    await using _screen = await renderPage();
    await openMenu();
    await userEvent.click(page.getByRole("menuitem", { name: "Run now" }));
    host.answer?.("Resume this item before running it now.");
    const refusal = page.getByText("Resume this item before running it now.");
    await expect.element(refusal).toBeVisible();
    // On the row it is about, not under the list.
    expect(refusal.element().closest("[data-slot=kin-settings-row]")?.textContent).toContain(
      "Morning check-in",
    );
    expect(page.getByText("Starting").query()).toBeNull();
  });
});
