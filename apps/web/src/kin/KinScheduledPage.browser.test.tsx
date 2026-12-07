import {
  EnvironmentId,
  KinAgentId,
  KinChatError,
  KinChatId,
  KinOrgId,
  KinPersonId,
  KinScheduledId,
  type KinScheduledRow,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  list: null as unknown,
  detail: null as unknown,
  calls: [] as Array<{ readonly name: string; readonly input: unknown }>,
  answer: (_name: string, _input: unknown): unknown => undefined,
  /** The host's refresh revisions, as `kin.refreshes.subscribe` would send them. */
  revisions: null as unknown,
}));

vi.mock(import("./useKinScheduled"), async () => {
  const Effect = await import("effect/Effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Schema = await import("effect/Schema");
  const { KinChatError: Refusal } = await import("@t3tools/contracts");
  const isRefusal = Schema.is(Refusal);
  const command = (name: string) => ({
    label: name,
    run: (_registry: unknown, target: { readonly input: unknown }) =>
      Effect.suspend(() => {
        state.calls.push({ name, input: target.input });
        const answer = state.answer(name, target.input);
        return isRefusal(answer) ? Effect.fail(answer) : Effect.succeed(answer);
      }),
    permissionAtom: () => Atom.make(true),
  });
  const Cause = await import("effect/Cause");
  const { kinRefreshTriggers } = await import("@t3tools/client-runtime/kin/kinRefresh");
  const { EnvironmentId: Env, KinOrgId: Org } = await import("@t3tools/contracts");
  const revisions = Atom.make(AsyncResult.initial()).pipe(Atom.keepAlive);
  state.revisions = revisions;
  const moved = kinRefreshTriggers(
    () => revisions as never,
    () => Atom.make(1),
  )("scheduled")({ environmentId: Env.make("env-1"), input: { orgId: Org.make("org-1") } });
  // Like the real reads: they read again when the host moves the `scheduled` topic.
  const read = (value: () => unknown) =>
    Atom.make((get) => {
      get(moved);
      const answer = value();
      return isRefusal(answer)
        ? AsyncResult.failure(Cause.fail(answer))
        : AsyncResult.success(answer);
    });
  const list = read(() => state.list);
  const detail = read(() => state.detail);
  return {
    kinScheduled: {
      listRead: command("listRead"),
      list: () => list,
      get: () => detail,
      ...Object.fromEntries(
        ["pause", "resume", "delete", "runNow", "edit"].map((name) => [name, command(name)]),
      ),
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AsyncResult, type Atom } from "effect/reactivity";
import type { KinRefreshes } from "@t3tools/contracts";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { KinScheduledPage } from "./KinScheduledPage";

const can = { pause: true, resume: false, delete: true, runNow: true, edit: true };
const row = (id: string, patch: Partial<KinScheduledRow> = {}): KinScheduledRow => ({
  id: KinScheduledId.make(id),
  owner: { personId: KinPersonId.make("p-maya"), name: "Maya Rossi" },
  title: "Money on Mondays",
  agentRuns: true,
  completed: false,
  agent: { agentId: KinAgentId.make("a-fin"), name: "Finance" },
  destination: { chatId: KinChatId.make("c-1"), name: "Release group" },
  createdAt: "2026-12-01T09:00:00.000Z",
  schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
  timeZone: "Europe/London",
  nextAt: "2099-12-07T09:00:00.000Z",
  waitsUntil: null,
  pause: null,
  lastRun: null,
  can,
  ...patch,
});
const allowance = { usedToday: 3, cap: 20, resetsAt: "2099-12-08T00:00:00.000Z" };

const hostSays = (revision: KinRefreshes) =>
  appAtomRegistry.set(
    state.revisions as Atom.Writable<AsyncResult.AsyncResult<KinRefreshes, unknown>>,
    AsyncResult.success(revision),
  );

function setup(input: { readonly list: unknown; readonly detail?: unknown }) {
  state.list = input.list;
  state.detail = input.detail ?? null;
  state.calls = [];
  state.answer = () => undefined;
}

const scheduledPage = (
  props: { readonly scope?: "mine" | "everyone"; readonly item?: string } = {},
) => (
  <AppAtomRegistryProvider>
    <ToastProvider>
      <KinScheduledPage
        environmentId={EnvironmentId.make("env-1")}
        orgId={KinOrgId.make("org-1")}
        scope={props.scope ?? "mine"}
        itemId={props.item === undefined ? null : KinScheduledId.make(props.item)}
        onScope={() => {}}
        onOpen={() => {}}
      />
    </ToastProvider>
  </AppAtomRegistryProvider>
);

describe("Scheduled, list", () => {
  it("shows the company's active check-in in Scheduled", async () => {
    const item = row("native:checkin-studio", { title: "Studio check-in", runState: "running" });
    setup({ list: { items: [item], canListEveryone: true, allowance } });
    await using _screen = await render(scheduledPage());
    const checkIn = page.getByRole("button", { name: /Studio check-in/ });
    await expect.element(checkIn.getByText("Working")).toBeVisible();
  });

  it("shows a pause before the last run's failure, the allowance, and Everyone's for owners", async () => {
    setup({
      list: {
        items: [
          row("s-1", {
            title: "Release roundup",
            pause: { by: { personId: KinPersonId.make("p-ana"), name: "Ana" }, note: null },
            lastRun: { at: "2026-12-04T09:00:00.000Z", outcome: "could_not_run", reason: "x" },
          }),
          row("s-2", { title: "Call the landlord", agentRuns: false, agent: null }),
        ],
        canListEveryone: true,
        allowance,
      },
    });
    await using _screen = await render(scheduledPage());
    await expect.element(page.getByText("Paused by Ana")).toBeVisible();
    await expect.element(page.getByText("Couldn't run")).not.toBeInTheDocument();
    await expect.element(page.getByText("Just reminds · Release group")).toBeVisible();
    await expect.element(page.getByText(/^3 of 20 agent runs used today, resets in/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Everyone's" })).toBeVisible();
  });

  it("says how items get made when there are none, with no New button", async () => {
    setup({ list: { items: [], canListEveryone: false, allowance } });
    await using _screen = await render(scheduledPage());
    await expect.element(page.getByText("Nothing scheduled yet")).toBeVisible();
    await expect.element(page.getByText(/Ask an agent in a chat to remind you/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Everyone's" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "New" })).not.toBeInTheDocument();
  });

  it("gives a member asking for Everyone's the host's refusal and the way back to Mine", async () => {
    const words = "Only the owner or a co-owner can see everyone's scheduled items.";
    setup({ list: new KinChatError({ reason: "not_allowed", message: words }) });
    await using _screen = await render(scheduledPage({ scope: "everyone" }));
    await expect.element(page.getByText(words)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Mine" })).toBeVisible();
  });
});

describe("Scheduled, an item", () => {
  it("shows only the actions its can allows, pauses with a note and deletes after asking", async () => {
    const lastRun = {
      at: "2026-12-04T09:00:00.000Z",
      outcome: "could_not_run",
      reason: "The agent couldn't finish this run.",
    } as const;
    const item = row("s-1", { can: { ...can, edit: false }, lastRun });
    setup({
      list: { items: [item], canListEveryone: false, allowance },
      detail: {
        item,
        words: "Sum up what came in and what went out last week.",
        runs: [lastRun],
      },
    });
    await using _screen = await render(scheduledPage({ item: "s-1" }));
    const sheet = page.getByRole("dialog");
    await expect
      .element(sheet.getByText("Sum up what came in and what went out last week."))
      .toBeVisible();
    await expect
      .element(sheet.getByText("Couldn't run: The agent couldn't finish this run."))
      .toBeVisible();
    await expect.element(sheet.getByText(lastRun.reason, { exact: true })).not.toBeInTheDocument();
    await expect.element(sheet.getByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    await expect.element(sheet.getByRole("button", { name: "Resume" })).not.toBeInTheDocument();

    const paused = {
      ...item,
      pause: {
        by: { personId: KinPersonId.make("p-maya"), name: "Maya Rossi" },
        note: "Away in Jan",
      },
      can: { ...item.can, pause: false },
    };
    state.answer = (name) => {
      if (name === "pause") state.detail = { ...(state.detail as object), item: paused };
      return undefined;
    };
    await userEvent.click(sheet.getByRole("button", { name: "Pause" }));
    await userEvent.fill(page.getByRole("textbox", { name: "Note (optional)" }), " Away in Jan ");
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Pause" }));
    await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
    // Resumed elsewhere: the host says Scheduled moved, and "Paused" is no longer true.
    hostSays({ scheduled: 1, boot: "run-b" });
    state.detail = { ...(state.detail as object), item };
    hostSays({ scheduled: 2, boot: "run-b" });
    await expect.element(page.getByText("Paused", { exact: true })).not.toBeInTheDocument();

    await userEvent.click(sheet.getByRole("button", { name: "Delete" }));
    await expect.element(page.getByText("Delete it?")).toBeVisible();
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Delete" }));
    await expect.element(page.getByText("Deleted")).toBeVisible();
    expect(state.calls).toEqual([
      { name: "pause", input: { orgId: "org-1", id: "s-1", note: "Away in Jan" } },
      { name: "delete", input: { orgId: "org-1", id: "s-1" } },
    ]);
  });

  it("reads a quiet run and a hand-off as results, and offers Resume after an automatic pause", async () => {
    const item = row("s-1", {
      pause: { by: null, note: "Paused after 3 failed runs" },
      lastRun: { at: "2026-12-04T09:00:00.000Z", outcome: "handed_off" },
      can: { ...can, pause: false, resume: true },
    });
    setup({
      list: { items: [item], canListEveryone: false, allowance },
      detail: {
        item,
        words: "w",
        runs: [
          { at: "2026-12-04T09:00:00.000Z", outcome: "handed_off" },
          { at: "2026-12-03T09:00:00.000Z", outcome: "nothing_new" },
        ],
      },
    });
    await using _screen = await render(scheduledPage({ item: "s-1" }));
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Paused after 3 failed runs")).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Resume" })).toBeVisible();
    for (const text of ["Handed to agent", "Nothing new to report"]) {
      await expect.element(sheet.getByText(text)).toBeVisible();
      await expect.element(sheet.getByText(text)).not.toHaveClass(/text-destructive/);
    }
    await expect.element(sheet.getByText(/^Couldn't run/)).not.toBeInTheDocument();
  });

  it("offers a co-owner Resume on a company item the owner paused, and resumes it", async () => {
    const item = row("s-1", {
      pause: { by: { personId: KinPersonId.make("p-rhea"), name: "Rhea Kapoor" }, note: null },
      nextAt: null,
      can: { pause: false, resume: true, delete: true, runNow: false, edit: false },
    });
    setup({
      list: { items: [item], canListEveryone: true, allowance },
      detail: { item, words: "w", runs: [] },
    });
    state.answer = (name) => {
      if (name === "resume") state.detail = { item: row("s-1"), words: "w", runs: [] };
      return undefined;
    };
    await using _screen = await render(scheduledPage({ scope: "everyone", item: "s-1" }));
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Paused by Rhea Kapoor")).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Run now" })).not.toBeInTheDocument();
    await userEvent.click(sheet.getByRole("button", { name: "Resume" }));
    await expect.element(sheet.getByText("Resumed")).toBeVisible();
    expect(state.calls.map(({ name }) => name)).toEqual(["resume"]);
  });

  it("says the host's refusal in the sheet and keeps the item open", async () => {
    const item = row("s-1");
    setup({
      list: { items: [item], canListEveryone: false, allowance },
      detail: { item, words: "w", runs: [] },
    });
    const words = "Only the person who set it can run it now.";
    state.answer = (name) =>
      name === "runNow" ? new KinChatError({ reason: "not_allowed", message: words }) : undefined;
    await using _screen = await render(scheduledPage({ item: "s-1" }));
    await userEvent.click(page.getByRole("button", { name: "Run now" }));
    await expect.element(page.getByRole("alert").getByText(words)).toBeVisible();
    await expect.element(page.getByText("No runs yet.")).toBeVisible();
  });

  it("shows a run's result while the item stays open, when the host says Scheduled moved", async () => {
    const item = row("s-1");
    setup({
      list: { items: [item], canListEveryone: false, allowance },
      detail: { item, words: "w", runs: [] },
    });
    hostSays({ scheduled: 4, boot: "run-a" });
    await using _screen = await render(scheduledPage({ item: "s-1" }));
    await userEvent.click(page.getByRole("button", { name: "Run now" }));
    await expect.element(page.getByText("No runs yet.")).toBeVisible();
    await expect.element(page.getByText("It runs in a moment")).toBeVisible();
    state.detail = { item: { ...item, runState: "starting" }, words: "w", runs: [] };
    hostSays({ scheduled: 5, boot: "run-a" });
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Starting")).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Run now" })).toBeDisabled();
    state.detail = { item: { ...item, runState: "running" }, words: "w", runs: [] };
    hostSays({ scheduled: 6, boot: "run-a" });
    await expect.element(sheet.getByText("Working")).toBeVisible();
    const ran = { at: "2026-12-06T09:00:00.000Z", outcome: "nothing_new" as const };
    state.detail = { item: { ...item, lastRun: ran }, words: "w", runs: [ran] };
    // Another topic moving reads nothing again.
    hostSays({ scheduled: 6, watches: 1, boot: "run-a" });
    await expect.element(page.getByText("No runs yet.")).toBeVisible();
    hostSays({ scheduled: 7, watches: 1, boot: "run-a" });
    await expect.element(sheet.getByText("Nothing new to report")).toBeVisible();
    await expect.element(sheet.getByText("No runs yet.")).not.toBeInTheDocument();
    await expect.element(sheet.getByText("It runs in a moment")).not.toBeInTheDocument();
  });
});

describe("Scheduled, finished", () => {
  it("puts a fired reminder under Finished with its outcome, and offers only Delete", async () => {
    const posted = { at: "2026-12-05T17:55:00.000Z", outcome: "posted" as const };
    const finished = row("deferral:def-call:due", {
      title: "Call the shop",
      agentRuns: false,
      completed: true,
      agent: { agentId: KinAgentId.make("a-office"), name: "Office" },
      destination: { chatId: KinChatId.make("c-office"), name: "Office" },
      schedule: { type: "once", runAt: "2026-12-05T17:55:00.000Z" },
      timeZone: "Asia/Kolkata",
      nextAt: null,
      lastRun: posted,
      can: { pause: false, resume: false, delete: true, runNow: false, edit: false },
    });
    setup({
      list: { items: [row("s-1"), finished], canListEveryone: false, allowance },
      detail: { item: finished, words: "Call the shop about the order.", runs: [posted] },
    });
    {
      await using _list = await render(scheduledPage());
      const section = page.getByRole("region", { name: "Finished" });
      await expect.element(section.getByText("Call the shop")).toBeVisible();
      await expect.element(section.getByText("Money on Mondays")).not.toBeInTheDocument();
    }
    await using _item = await render(scheduledPage({ item: "deferral:def-call:due" }));
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Call the shop about the order.")).toBeVisible();
    await expect.element(sheet.getByText("Posted")).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Delete" })).toBeVisible();
    for (const name of ["Pause", "Resume", "Run now", "Edit"])
      await expect.element(sheet.getByRole("button", { name })).not.toBeInTheDocument();
  });
});
