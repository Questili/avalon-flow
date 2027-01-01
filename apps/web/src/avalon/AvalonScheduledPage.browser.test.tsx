import { RegistryProvider, useAtomInitialValues } from "@effect/atom-react";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonRefreshes } from "@t3tools/contracts/avalonRefresh";
import { AvalonScheduledId, type AvalonScheduledRow } from "@t3tools/contracts/avalonScheduled";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  list: null as unknown,
  detail: null as unknown,
  calls: [] as Array<{ readonly name: string; readonly input: unknown }>,
  answer: (_name: string, _input: unknown): unknown => undefined,
  /** The host's refresh revisions, as `avalon.refreshes.subscribe` would send them. */
  revisions: null as unknown,
}));

vi.mock(import("./useAvalonScheduled"), async () => {
  const Effect = await import("effect/Effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Schema = await import("effect/Schema");
  const { AvalonChatError: Refusal } = await import("@t3tools/contracts/avalonChat");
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
  const { avalonRefreshTriggers } = await import("@t3tools/client-runtime/avalon/avalonRefresh");
  const { AvalonOrgId: Org } = await import("@t3tools/contracts/avalonChat");
  const { EnvironmentId: Env } = await import("@t3tools/contracts/baseSchemas");
  const revisions = Atom.make(AsyncResult.initial()).pipe(Atom.keepAlive);
  state.revisions = revisions;
  const moved = avalonRefreshTriggers(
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
    avalonScheduled: {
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
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { avalonRouteHostAtom } from "./useAvalonHost";
import { AvalonScheduledPage } from "./AvalonScheduledPage";

const can = { pause: true, resume: false, delete: true, runNow: true, edit: true };
const row = (id: string, patch: Partial<AvalonScheduledRow> = {}): AvalonScheduledRow => ({
  id: AvalonScheduledId.make(id),
  owner: { personId: AvalonPersonId.make("p-maya"), name: "Maya Rossi" },
  title: "Money on Mondays",
  agentRuns: true,
  completed: false,
  agent: { agentId: AvalonAgentId.make("a-fin"), name: "Finance" },
  destination: { chatId: AvalonChatId.make("c-1"), name: "Release group" },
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

const hostSays = (revision: AvalonRefreshes) =>
  appAtomRegistry.set(
    state.revisions as Atom.Writable<AsyncResult.AsyncResult<AvalonRefreshes, unknown>>,
    AsyncResult.success(revision),
  );

function setup(input: { readonly list: unknown; readonly detail?: unknown }) {
  state.list = input.list;
  state.detail = input.detail ?? null;
  state.calls = [];
  state.answer = () => undefined;
}

const environmentId = EnvironmentId.make("env-1");
const orgId = AvalonOrgId.make("org-1");
type Selection = { readonly scope?: "mine" | "everyone"; readonly item?: string };

function Scheduled(props: Selection) {
  const [item, setItem] = useState(
    props.item === undefined ? null : AvalonScheduledId.make(props.item),
  );
  return (
    <ToastProvider>
      <AvalonScheduledPage
        environmentId={environmentId}
        orgId={orgId}
        scope={props.scope ?? "mine"}
        itemId={item}
        onScope={() => {}}
        onOpen={setItem}
      />
    </ToastProvider>
  );
}

function MainScheduled() {
  const personId = AvalonPersonId.make("p-maya");
  useAtomInitialValues([
    Atom.initialValue(avalonRouteHostAtom(environmentId), {
      _tag: "host",
      environmentId,
      connected: true,
      probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId, personId }] } },
    }),
    Atom.initialValue(
      avalonClient.profiles({ environmentId, input: { orgId } }),
      AsyncResult.success({
        ownerPersonId: personId,
        profiles: [
          {
            personId,
            displayName: "Maya Rossi",
            handle: "maya",
            pictureId: null,
            roleTags: [],
            skills: "",
            timeZone: null,
            workHours: null,
            chatOpensIn: "main" as const,
          },
        ],
      }),
    ),
  ]);
  return <Scheduled scope="everyone" />;
}

const scheduledPage = (props: Selection = {}) => (
  <AppAtomRegistryProvider>
    <Scheduled {...props} />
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
            pause: { by: { personId: AvalonPersonId.make("p-ana"), name: "Ana" }, note: null },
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
    const words = "Only an owner can see everyone's scheduled items.";
    setup({ list: new AvalonChatError({ reason: "not_allowed", message: words }) });
    await using _screen = await render(scheduledPage({ scope: "everyone" }));
    await expect.element(page.getByText(words)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Mine" })).toBeVisible();
  });
});

describe("Scheduled, an item", () => {
  it("opens in the main view, keeps Delete behind confirmation and returns to Everyone's", async () => {
    await page.viewport(1280, 800);
    const item = row("s-1");
    setup({
      list: { items: [item], canListEveryone: true, allowance },
      detail: { item, words: "Sum up the week.", runs: [] },
    });
    await using screen = await render(
      <RegistryProvider>
        <MainScheduled />
      </RegistryProvider>,
    );
    const entry = screen.getByRole("button", { name: /Money on Mondays/ });
    await userEvent.click(entry);
    await expect.element(screen.getByText("Sum up the week.")).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(entry).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Back to Scheduled" }));
    await expect.element(entry).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Everyone's" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(state.calls).toEqual([]);
  });

  it("keeps an unsaved edit when a side sheet becomes the main view on a narrow screen", async () => {
    await page.viewport(1280, 800);
    const item = row("s-1");
    setup({
      list: { items: [item], canListEveryone: false, allowance },
      detail: { item, words: "Sum up the week.", runs: [] },
    });
    await using screen = await render(scheduledPage({ item: "s-1" }));
    await userEvent.click(page.getByRole("dialog").getByRole("button", { name: "Edit" }));
    const title = page.getByRole("textbox", { name: "Title" });
    await title.fill("Monday numbers");
    await page.viewport(390, 844);
    await expect.element(screen.getByText("No runs yet.")).toBeVisible();
    await expect.element(title).toHaveValue("Monday numbers");
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    await expect.element(screen.getByText("Saved")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Back to Scheduled" }));
    await expect.element(screen.getByRole("button", { name: /Money on Mondays/ })).toBeVisible();
  });

  it("shows only the actions its can allows, pauses on one tap and deletes after asking", async () => {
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
    await page.viewport(1280, 800);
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
        by: { personId: AvalonPersonId.make("p-maya"), name: "Maya Rossi" },
        note: null,
      },
      can: { ...item.can, pause: false },
    };
    state.answer = (name) => {
      if (name === "pause") state.detail = { ...(state.detail as object), item: paused };
      return undefined;
    };
    await userEvent.click(sheet.getByRole("button", { name: "Pause" }));
    await expect.element(page.getByText("Paused", { exact: true })).toBeVisible();
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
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
      { name: "pause", input: { orgId: "org-1", id: "s-1" } },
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
    await page.viewport(1280, 800);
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
      pause: { by: { personId: AvalonPersonId.make("p-rhea"), name: "Rhea Kapoor" }, note: null },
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
    await page.viewport(1280, 800);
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
      name === "runNow"
        ? new AvalonChatError({ reason: "not_allowed", message: words })
        : undefined;
    await page.viewport(1280, 800);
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
    await page.viewport(1280, 800);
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
    hostSays({ scheduled: 6, pins: 1, boot: "run-a" });
    await expect.element(page.getByText("No runs yet.")).toBeVisible();
    hostSays({ scheduled: 7, pins: 1, boot: "run-a" });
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
      agent: { agentId: AvalonAgentId.make("a-office"), name: "Office" },
      destination: { chatId: AvalonChatId.make("c-office"), name: "Office" },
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
    await page.viewport(1280, 800);
    await using _item = await render(scheduledPage({ item: "deferral:def-call:due" }));
    const sheet = page.getByRole("dialog");
    await expect.element(sheet.getByText("Call the shop about the order.")).toBeVisible();
    await expect.element(sheet.getByText("Posted")).toBeVisible();
    await expect.element(sheet.getByRole("button", { name: "Delete" })).toBeVisible();
    for (const name of ["Pause", "Resume", "Run now", "Edit"])
      await expect.element(sheet.getByRole("button", { name })).not.toBeInTheDocument();
  });
});
