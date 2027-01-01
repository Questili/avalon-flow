import "../avalonButtonsStood.testkit";
import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonWaitCalls } from "@t3tools/client-runtime/avalon/engine/waitSteps";
import { avalonSpaceWaitRows } from "@t3tools/client-runtime/avalon/engine/waits";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineQuickAddResult } from "@t3tools/contracts/avalonEngineSearch";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { avalonUndoIn } from "../avalonUndoToast";
import { EngineWaits } from "./EngineWaitsSection";

const task = (id: number, over: Partial<AvalonEngineWaitItem> = {}): AvalonEngineWaitItem => ({
  space: "tasks",
  spaceName: "Tasks",
  kind: "tasks",
  kindLabel: "Task",
  recordId: `tasks:${id}`,
  wait: "due",
  title: `Task ${id}`,
  say: "Finish task",
  by: "2026-12-20",
  late: true,
  dueToday: false,
  next: {
    kind: "tasks",
    label: "Mark done",
    tap: { move: "finish", rev: 6, done: "Done", back: ["reopen"] },
  },
  ...over,
});

const setup = async (
  items: ReadonlyArray<AvalonEngineWaitItem>,
  form: AvalonEngineQuickAddResult = { options: [] },
) => {
  // Wide enough that the notice doesn't lie over the rows.
  await page.viewport(1280, 800);
  const sent: Array<{
    readonly commands: ReadonlyArray<AvalonEngineCommand>;
    readonly undoes: number | undefined;
    readonly answer: (said: AvalonEngineAnswer) => void;
  }> = [];
  const asked: Array<ReadonlyArray<string>> = [];
  const calls: AvalonWaitCalls = {
    may: true,
    act: (commands, _uploads, undoes) =>
      new Promise((answer) => sent.push({ commands, undoes, answer })),
    form: async (...input) => {
      asked.push(input);
      return { ok: true, value: form };
    },
  };
  const screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <EngineWaits
          me="person_rhea"
          calls={calls}
          online
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          rows={avalonSpaceWaitRows(items, new Set(), {})}
          batches={[]}
          nowMs={Date.parse("2026-12-22T10:00:00Z")}
          onUnfold={() => {}}
        />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  return { screen, sent, asked };
};
const saved = (
  seq: number,
  id: string,
  kind = "tasks",
  more: { readonly final?: true } = {},
): AvalonEngineAnswer => ({
  _tag: "done",
  seq,
  wrote: [{ id, kind, rev: seq, ...more }],
});

it("finishes a task from its row once, keeps the keyboard in the list, and Undo brings it back", async () => {
  const home = await setup([
    task(1),
    task(2),
    task(3, { title: "Only to look at", next: undefined }),
  ]);
  await using screen = home.screen;
  const { sent } = home;
  const done = (id: number) => screen.getByRole("button", { name: `Mark done: Task ${id}` });
  await expect.element(screen.getByRole("link", { name: /Only to look at/ })).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(2);

  await userEvent.dblClick(done(1));
  await expect.element(done(1)).toBeDisabled();
  expect(sent.map((one) => one.commands)).toEqual([
    [{ do: "move", id: "tasks:1", by: "finish", rev: 6 }],
  ]);
  sent[0]!.answer(saved(7, "tasks:1"));
  await expect.element(page.getByText("Done: Task 1")).toBeVisible();
  await expect.element(done(1)).not.toBeInTheDocument();
  await expect.element(done(2)).toHaveFocus();
  // Pressing never opened the record.
  expect(screen.router?.state.location.pathname).toBe("/");

  await page.getByRole("button", { name: "Undo" }).click();
  expect(sent[1]).toMatchObject({
    undoes: 7,
    commands: [{ do: "move", id: "tasks:1", by: "reopen", rev: 7 }],
  });
  sent[1]!.answer(saved(8, "tasks:1"));
  await expect.element(page.getByText("Put back")).toBeVisible();
  await expect.element(done(1)).toBeEnabled();

  // Refused, because someone changed it meanwhile: said, and the row stays.
  await done(2).click();
  sent[2]!.answer({ _tag: "refused", say: "Rhea finished it.", step: 0, fix: [] });
  await expect.element(page.getByText("Rhea finished it.")).toBeVisible();
  await expect.element(done(2)).toBeEnabled();
});

const payment: AvalonEngineQuickAddResult["options"][number] = {
  space: "spending",
  spaceName: "Spending",
  kind: "money_out",
  one: "Payment made",
  many: "Payments made",
  sameSpace: false,
  prefilled: ["Power"],
  doable: {
    id: "add",
    kind: "money_out",
    label: "Mark paid",
    confirm: false,
    asks: [
      {
        name: "amount",
        label: "Amount",
        need: true,
        type: { _tag: "money" },
        start: { _tag: "money", amounts: [{ minor: 6500, currency: "USD" }] },
      },
    ],
  },
};
const setupPayment = () =>
  setup(
    [
      task(4, {
        recordId: "expenses:4",
        kind: "expenses",
        title: "Power",
        amount: { minor: 6500, currency: "USD" },
        next: { kind: "money_out", label: "Mark paid" },
      }),
    ],
    { options: [payment] },
  );

it("opens the payment's own form, saves nothing before Add, and can take it back", async () => {
  const home = await setupPayment();
  await using screen = home.screen;
  const { sent, asked } = home;
  await screen.getByRole("button", { name: "Mark paid: Power" }).click();
  const form = page.getByRole("dialog");
  await expect.element(form).toBeVisible();
  expect(asked).toEqual([["expenses:4", "money_out"]]);
  await expect.element(form.getByRole("textbox", { name: /Amount/ })).toHaveValue("65");
  expect(sent).toEqual([]);

  await form.getByRole("button", { name: "Add", exact: true }).click();
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.commands).toMatchObject([{ do: "add", kind: "money_out" }]);
  sent[0]!.answer(saved(9, "money_out:1", "money_out"));
  await page.getByRole("button", { name: "Undo" }).click();
  expect(sent[1]).toMatchObject({
    undoes: 9,
    commands: [{ do: "reverse", id: "money_out:1" }],
  });
});

it("offers no Undo for a payment they may not take back, nor the one before it instead", async () => {
  const home = await setupPayment();
  await using screen = home.screen;
  await screen.getByRole("button", { name: "Mark paid: Power" }).click();
  const form = page.getByRole("dialog");
  const undo = page.getByRole("button", { name: "Undo" });
  const another = form.getByRole("button", { name: "Save and add another" });
  await another.click();
  await vi.waitFor(() => expect(home.sent).toHaveLength(1));
  home.sent[0]!.answer(saved(8, "money_out:1", "money_out"));
  await expect.element(form.getByText("Added so far: 1")).toBeVisible();
  await expect.element(undo).toBeVisible();
  await another.click();
  await vi.waitFor(() => expect(home.sent).toHaveLength(2));
  home.sent[1]!.answer(saved(9, "money_out:2", "money_out", { final: true }));
  await expect.element(undo).not.toBeInTheDocument();

  await form.getByRole("button", { name: "Add", exact: true }).click();
  await vi.waitFor(() => expect(home.sent).toHaveLength(3));
  home.sent[2]!.answer(saved(10, "money_out:3", "money_out", { final: true }));
  await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: "Undo" }).elements()).toEqual([]);
});

it("offers no Undo for one company's save once another is on screen", async () => {
  const place = { environmentId: "env-1", orgId: "org-1", personId: "person_rhea" };
  onTestFinished(() => avalonUndoIn(place));
  const undo = page.getByRole("button", { name: "Undo" });
  {
    avalonUndoIn(place);
    const home = await setup([task(1)]);
    await using screen = home.screen;
    await screen.getByRole("button", { name: "Mark done: Task 1" }).click();
    avalonUndoIn({ ...place, orgId: "org-2" });
    home.sent[0]!.answer(saved(7, "tasks:1"));
    await expect.element(page.getByText("Done: Task 1")).toBeVisible();
    expect(undo.elements()).toEqual([]);
  }
  avalonUndoIn(place);
  const home = await setupPayment();
  await using screen = home.screen;
  await screen.getByRole("button", { name: "Mark paid: Power" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await vi.waitFor(() => expect(home.sent).toHaveLength(1));
  avalonUndoIn({ ...place, orgId: "org-2" });
  home.sent[0]!.answer(saved(9, "money_out:1", "money_out"));
  await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
  expect(undo.elements()).toEqual([]);
});
