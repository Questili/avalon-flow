import { AvalonPersonId, type AvalonWidget } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { render } from "../../test/render";
import { AvalonCardGroup } from "./AvalonCardGroup";

vi.mock(import("../connection/catalog"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: { catalogValueAtom: Atom.make({ isReady: false, entries: new Map() }) },
  } as never;
});
vi.mock(import("../state/server"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make([
    { models: [{ slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }] },
  ]);
  const real = await importOriginal();
  return {
    ...real,
    serverEnvironment: { ...real.serverEnvironment, providersValueAtom: () => providers },
  } as never;
});
vi.mock(import("./useAvalonClock"), () => ({
  useNowMinuteMs: () => Date.parse("2026-11-20T09:10:00.000Z"),
}));

const ENV = EnvironmentId.make("env-1");
const RHEA = AvalonPersonId.make("rhea");

const card = (widgetId: string, type: string, state: unknown): AvalonWidget =>
  ({
    orgId: "org-1",
    chatId: "cos-rhea",
    widgetId,
    messageId: `m-${widgetId}`,
    widgetClass: "native",
    type,
    revision: 1,
    state,
    source: null,
    feed: null,
    awaiting: [],
    pinnedAt: null,
    closedAt: null,
    updatedAt: "2026-11-20T09:00:00.000Z",
  }) as unknown as AvalonWidget;

const QUESTION =
  "Start both invoice drafts for Northwind now (the March one first, then April, each checked against the ledger and sent to Meera for review before anything goes out to the client)?";

const question = card("choice:q1", "choice", {
  question: QUESTION,
  detail: "Meera reviews both before they go.",
  options: [
    { optionId: "both", label: "Start both", kind: "yes" },
    { optionId: "later", label: "Later", kind: "no" },
  ],
  answer: {
    optionId: "both",
    personId: "rhea",
    via: "tap",
    emoji: null,
    answeredAt: "2026-11-20T09:01:00.000Z",
  },
});

const task = (id: string, status: string, model: string | null) =>
  card(`task:${id}`, "task", {
    taskId: id,
    environmentId: "env-1",
    threadId: `thread-${id}`,
    remoteEnvironmentId: null,
    title: `Draft the ${id} invoice`,
    model,
    status,
    pullRequests: [],
    lastError: null,
    updatedAt: "2026-11-20T09:00:00.000Z",
  });

describe("grouped cards", () => {
  it("shows progress and a link to its record without offering controls to a read-only viewer", async () => {
    const active = card("task:march", "task", {
      ...(task("march", "working", null).state as object),
      workKey: "tasks:12",
      workRecordId: "tasks:12",
      progress: "Checking the March totals against the ledger.",
    });
    await using screen = await render(
      <AvalonCardGroup
        question={undefined}
        tasks={[active]}
        readOnly
        environmentId={ENV}
        viewerPersonId={RHEA}
      />,
    );
    await expect
      .element(screen.getByRole("link", { name: "Open its record" }))
      .toHaveAttribute("href", "/avalon/env-1/org-1/record/tasks%3A12");
    await expect
      .element(screen.getByText("Checking the March totals against the ledger."))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Steer" })).not.toBeInTheDocument();
  });
  it("draws the question, its answer and one row per task that opens that task's thread", async () => {
    await using screen = await render(
      <AvalonCardGroup
        question={question}
        tasks={[task("march", "working", "claude-sonnet-5-5"), task("april", "done", "gpt-x-raw")]}
        environmentId={ENV}
        viewerPersonId={RHEA}
      />,
    );
    await expect.element(screen.getByText("Starting both.")).toBeVisible();
    const march = screen.getByRole("link", { name: "Draft the march invoice" });
    await expect.element(march).toHaveAttribute("href", "/env-1/thread-march");
    await expect
      .element(screen.getByRole("link", { name: "Draft the april invoice" }))
      .toHaveAttribute("href", "/env-1/thread-april");
    await expect.element(screen.getByText("Working")).toBeVisible();
    await expect.element(screen.getByText("Done")).toBeVisible();
    // Settings' name for a model it lists; nothing at all for one it doesn't.
    await expect.element(screen.getByText("Claude Sonnet 5.5")).toBeVisible();
    await expect.element(screen.getByText("gpt-x-raw")).not.toBeInTheDocument();
  });

  it("draws tasks alone under one Tasks label, a failed one with what went wrong", async () => {
    const failed = card("task:may", "task", {
      ...(task("may", "failed", null).state as object),
      lastError: "The ledger was locked.",
    });
    await using screen = await render(
      <AvalonCardGroup
        question={undefined}
        tasks={[task("march", "cancelled", null), failed]}
        environmentId={ENV}
        viewerPersonId={RHEA}
      />,
    );
    await expect.element(screen.getByText("Tasks")).toBeVisible();
    await expect.element(screen.getByText("Cancelled")).toBeVisible();
    await expect.element(screen.getByText("Failed")).toBeVisible();
    await expect.element(screen.getByText("The ledger was locked.")).toBeVisible();
  });
});
