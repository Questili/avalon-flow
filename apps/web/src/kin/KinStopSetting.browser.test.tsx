import type { KinOrgState } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinStopSetting } from "./KinStopSetting";

const host = vi.hoisted(() => ({
  paused: null as { readonly reason: string | null } | null,
  leads: [] as ReadonlyArray<{
    readonly agentId: string;
    readonly name?: string;
    readonly paused?: object;
  }>,
  calls: [] as Array<string>,
  /**
   * What the next pause leaves running: agent ids, `"unnamed"` for an older host's error, or
   * `"ended"` for an error naming work the host's read then finds stopped, or `"refused"` for a
   * press the host refuses, leaving what runs as it was.
   */
  leaves: [] as Array<ReadonlyArray<string> | "unnamed" | "ended" | "refused">,
  /** What still runs, as the host's pause state says it now; null while nothing does. */
  running: null as ReadonlyArray<string> | null,
  show: () => {},
}));

vi.mock(import("./KinNewLeadButton"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinNewLeadTarget: () => ({ environmentId: "env-1", orgId: "org-1", lead: null }) as never,
}));

vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinHostConnected: () => true,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const { appAtomRegistry: registry } = await import("../rpc/atomRegistry");
  const { KinAgentId, KinChatError, KinOrgId, KinPersonId } = await import("@t3tools/contracts");
  const Cause = await import("effect/Cause");
  const DateTime = await import("effect/DateTime");
  const orgId = KinOrgId.make("org-1");
  const state = (): KinOrgState =>
    host.paused === null
      ? { orgId, paused: false, pausedAt: null, pausedBy: null, reason: null }
      : {
          orgId,
          paused: true,
          pausedAt: DateTime.makeUnsafe("2026-11-20T08:30:00.000Z"),
          pausedBy: KinPersonId.make("rhea"),
          reason: host.paused.reason,
          ...(host.running === null
            ? {}
            : {
                stillRunning: {
                  agents: host.running.map((id) => KinAgentId.make(id)),
                  other: false,
                },
              }),
        };
  const read = A.make(() => R.success(state())).pipe(A.keepAlive);
  const people = A.make(() =>
    R.success({ profiles: [{ personId: "rhea", displayName: "Rhea" }] }),
  ).pipe(A.keepAlive);
  const leads = A.make(() => R.success({ leads: host.leads })).pipe(A.keepAlive);
  const allowed = A.make(true);
  host.show = () => {
    registry.refresh(read);
    registry.refresh(leads);
  };
  const command = <C extends object>(
    real: C,
    name: string,
    act: (input: { readonly reason?: string }) => void,
  ) => ({
    ...real,
    permissionAtom: () => allowed,
    run: async (
      _registry: unknown,
      { input }: { readonly input: { readonly reason?: string } },
    ) => {
      host.calls.push(`${name}:${input.reason ?? ""}`);
      act(input);
      const leaves = name === "pause" ? host.leaves.shift() : undefined;
      if (leaves === "refused")
        return R.failure(
          Cause.fail(
            new KinChatError({
              reason: "not_allowed",
              message: "Only the owner or a co-owner can stop or resume Avalon Flow.",
            }),
          ),
        );
      // The host reads what still runs again on each press; an older host never says.
      host.running =
        leaves === undefined || leaves === "unnamed" || leaves === "ended" ? null : leaves;
      if (leaves === undefined) return R.success(state());
      const message =
        "Avalon Flow is paused, but some running work could not be stopped. Try again.";
      return R.failure(
        Cause.fail(
          leaves === "unnamed"
            ? new KinChatError({ reason: "unavailable", message })
            : new KinChatError({
                reason: "unavailable",
                message,
                stillRunning: {
                  agents: (leaves === "ended" ? ["ledger"] : leaves).map((id) =>
                    KinAgentId.make(id),
                  ),
                  other: false,
                },
              }),
        ),
      );
    },
  });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      orgState: () => read,
      profiles: () => people as never,
      leads: () => leads as never,
      orgPause: command(real.kinClient.orgPause, "pause", (input) => {
        host.paused = { reason: input.reason ?? null };
      }),
      orgResume: command(real.kinClient.orgResume, "resume", () => {
        host.paused = null;
      }),
    },
  };
});

vi.mock("../state/use-atom-command", () => ({
  useAtomCommand:
    (command: { run: (registry: unknown, input: unknown) => Promise<unknown> }) =>
    (input: unknown) =>
      command.run(null, input),
}));

function setup(leads: typeof host.leads = []) {
  host.paused = null;
  host.leads = leads;
  host.calls.length = 0;
  host.leaves.length = 0;
  host.running = null;
  host.show();
}

const team = [
  { agentId: "ledger", name: "Ledger" },
  { agentId: "scout", name: "Scout" },
  { agentId: "quill", name: "Quill" },
];

// Set VITE_KIN_STOP_PICTURES to a folder name to save the states as pictures next to this file.
async function snap(name: string) {
  const folder = import.meta.env.VITE_KIN_STOP_PICTURES;
  if (!folder) return;
  document.body.style.background = "var(--background)";
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    for (const width of [390, 1100]) {
      await page.viewport(width, 360);
      // The dialog fades out: the picture is of the row once it has gone.
      await Promise.all(
        document
          .getAnimations()
          .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity)
          .map((one) => one.finished.catch(() => undefined)),
      );
      await expect.poll(() => document.querySelector("[role=alertdialog]")).toBeNull();
      await page.screenshot({ path: `__screenshots__/${folder}/${name}-${width}-${theme}.png` });
    }
  }
  document.documentElement.classList.remove("dark");
  document.body.style.background = "";
  await page.viewport(1100, 900);
}

async function stopAll() {
  await userEvent.click(page.getByRole("button", { name: "Stop all agents" }));
  await userEvent.click(
    page.getByRole("alertdialog").getByRole("button", { name: "Stop all agents" }),
  );
}

describe("Settings → Stop all agents", () => {
  it("asks once before stopping, with an optional reason, and resumes without asking", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Agents are working.")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Stop all agents" }));
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText(/^Every agent stops now, for everyone/)).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await expect.element(ask).not.toBeInTheDocument();
    expect(host.calls).toEqual([]);

    await userEvent.click(page.getByRole("button", { name: "Stop all agents" }));
    await userEvent.type(page.getByLabelText("Reason (optional)"), "Checking a wrong invoice");
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Stop all agents" }),
    );
    expect(host.calls).toEqual(["pause:Checking a wrong invoice"]);
    await expect.element(page.getByText("All agents are stopped.")).toBeVisible();
    await expect.element(page.getByText(/^Stopped by Rhea, /)).toBeVisible();
    await expect.element(page.getByText("Reason: Checking a wrong invoice")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Resume" }));
    await expect.element(page.getByText("Agents are working.")).toBeVisible();
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
    expect(host.calls).toEqual(["pause:Checking a wrong invoice", "resume:"]);
  });

  it("says Paused, not working, while every agent is paused on its own page", async () => {
    setup([
      { agentId: "tech", paused: { at: "2026-11-20T08:30:00.000Z" } },
      { agentId: "money", paused: { at: "2026-11-20T08:31:00.000Z" } },
    ]);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
    expect(page.getByText("Agents are working.").elements()).toHaveLength(0);
    await expect.element(page.getByRole("button", { name: "Stop all agents" })).toBeVisible();
  });

  it("names the agents a pause couldn't stop, offers Try again, and still resumes", async () => {
    setup(team);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Agents are working.")).toBeVisible();

    host.leaves.push(["ledger", "scout"]);
    await stopAll();
    await expect.element(page.getByText(/still running|didn.t go through/).first()).toBeVisible();
    await snap("partial");
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Paused, but these are still running: Ledger and Scout. Try again.");
    // Not "all stopped", and not the generic line.
    expect(page.getByText("All agents are stopped.").elements()).toHaveLength(0);
    expect(page.getByText(/didn.t go through/).elements()).toHaveLength(0);
    await expect.element(page.getByText(/^Stopped by Rhea, /)).toBeVisible();

    // Trying again stops the rest: the row reads all stopped.
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText("All agents are stopped.")).toBeVisible();
    expect(page.getByRole("button", { name: "Try again" }).elements()).toHaveLength(0);
    expect(page.getByText(/still running/).elements()).toHaveLength(0);
    await snap("paused");
    expect(host.calls).toEqual(["pause:", "pause:"]);

    // A second partial pause, then Resume: the way back still works from here.
    await userEvent.click(page.getByRole("button", { name: "Resume" }));
    await expect.element(page.getByText("Agents are working.")).toBeVisible();
    host.leaves.push(["quill"]);
    await stopAll();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Paused, but this is still running: Quill. Try again.");
    await userEvent.click(page.getByRole("button", { name: "Resume" }));
    await expect.element(page.getByText("Agents are working.")).toBeVisible();
    expect(page.getByText(/still running/).elements()).toHaveLength(0);
  });

  it("keeps the old line when an older host doesn't say what still runs", async () => {
    setup(team);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    host.leaves.push("unnamed");
    await stopAll();
    await expect.element(page.getByText(/^That didn.t go through\./)).toBeVisible();
    await expect.element(page.getByText("All agents are stopped.")).toBeVisible();
    await snap("before-generic");
    expect(page.getByText(/still running/).elements()).toHaveLength(0);
  });

  it("keeps a failed press's line when the host's read finds nothing still running", async () => {
    setup(team);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    host.leaves.push("ended");
    await stopAll();
    await expect.element(page.getByText(/^That didn.t go through\./)).toBeVisible();
    await expect.element(page.getByText("All agents are stopped.")).toBeVisible();
    await snap("failed-nothing-left");
    expect(page.getByText(/still running/).elements()).toHaveLength(0);
  });

  it("still shows a refused Try again while the row names what still runs", async () => {
    setup(team);
    host.paused = { reason: null };
    host.running = ["ledger"];
    host.show();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Paused, but this is still running: Ledger. Try again.");
    host.leaves.push("refused");
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(page.getByText(/can.t change this|owner or a co-owner/i)).toBeVisible();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Paused, but this is still running: Ledger. Try again.");
    expect(host.calls).toEqual(["pause:"]);
  });

  it("says it in the reader's language, with the list joined their way", async () => {
    setup(team);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
      { locale: "de" },
    );
    host.leaves.push(["ledger", "scout"]);
    await stopAll();
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Pausiert, aber diese laufen noch: Ledger und Scout. Versuche es erneut.");
    await expect.element(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  });

  it("shows what still runs after a reload or on another device, and clears when it ends", async () => {
    setup(team);
    // Paused from somewhere else, with work still running: nothing pressed here.
    host.paused = { reason: null };
    host.running = ["ledger", "scout"];
    host.show();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinStopSetting />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByRole("status"))
      .toHaveTextContent("Paused, but these are still running: Ledger and Scout. Try again.");
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Resume" })).toBeVisible();
    await snap("after-reload");
    // The host says the last one ended: the row reads all stopped, with Resume alone.
    host.running = null;
    host.show();
    await expect.element(page.getByText("All agents are stopped.")).toBeVisible();
    expect(page.getByRole("button", { name: "Try again" }).elements()).toHaveLength(0);
    expect(host.calls).toEqual([]);
  });
});
