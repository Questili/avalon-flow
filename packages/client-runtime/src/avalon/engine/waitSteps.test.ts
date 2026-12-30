import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import type { AvalonEngineAnswer } from "./act.ts";
import { type AvalonWaitsHeld, makeAvalonWaitSteps } from "./waitSteps.ts";

const wait: AvalonEngineWaitItem = {
  space: "tasks",
  spaceName: "Tasks",
  kind: "tasks",
  kindLabel: "Task",
  recordId: "tasks:1",
  wait: "due",
  title: "Send the quote",
  late: true,
  dueToday: false,
  next: {
    kind: "tasks",
    label: "Mark done",
    tap: { move: "finish", rev: 6, done: "Done", back: ["reopen", "begin"] },
  },
};
const saved = (seq: number): AvalonEngineAnswer => ({
  _tag: "done",
  seq,
  wrote: [{ id: "tasks:1", kind: "tasks", rev: seq }],
});

const setup = () => {
  const sent: Array<{
    readonly commands: ReadonlyArray<AvalonEngineCommand>;
    readonly undoes: number | undefined;
    readonly answer: (said: AvalonEngineAnswer) => void;
  }> = [];
  let held: AvalonWaitsHeld = new Map();
  let lapse = () => {};
  const press = makeAvalonWaitSteps({
    onChange: (now) => (held = now),
    schedule: (run) => {
      lapse = run;
      return () => {
        lapse = () => {};
      };
    },
  });
  const calls: Parameters<typeof press>[2] = {
    act: (commands, _uploads, undoes) =>
      new Promise((answer) => sent.push({ commands, undoes, answer })),
    form: async () => ({ ok: true, value: { options: [] } }),
  };
  return {
    sent,
    calls,
    held: () => held.get("a"),
    lapse: () => lapse(),
    press: (item = wait) => press("a", item, calls),
  };
};

it("sends a second press nowhere, hides what is done, and Undo puts back that same save", async () => {
  const on = setup();
  const first = on.press();
  expect(on.held()).toBe("busy");
  expect(await on.press()).toBeNull();
  expect(on.sent.map((one) => one.commands)).toEqual([
    [{ do: "move", id: "tasks:1", by: "finish", rev: 6 }],
  ]);
  on.sent[0]!.answer(saved(7));
  const came = await first;
  expect(on.held()).toBe("done");
  expect(came).toMatchObject({ _tag: "done", did: "Done", to: "Send the quote" });
  if (came?._tag !== "done") return;

  // Refused: it stays done, and says why.
  const refused = came.undo(mSource);
  on.sent[1]!.answer({ _tag: "refused", say: "Rhea changed it.", step: 0, fix: [] });
  expect(await refused).toBe("Rhea changed it.");
  expect(on.held()).toBe("done");

  const undone = came.undo(mSource);
  expect(on.sent[2]).toMatchObject({
    undoes: 7,
    commands: [
      { do: "move", id: "tasks:1", by: "reopen", rev: 7 },
      { do: "move", id: "tasks:1", by: "begin" },
    ],
  });
  on.sent[2]!.answer(saved(8));
  expect(await undone).toBeNull();
  expect(on.held()).toBeUndefined();
});

it("gives the row back when it is refused or no answer came, and when Home never lets it go", async () => {
  const on = setup();
  for (const answer of [
    { _tag: "refused", say: "Rhea changed this since you opened it.", step: 0, fix: [] },
    { _tag: "unsent", say: "You're offline.", retry: true },
  ] as const) {
    const pressed = on.press();
    on.sent.at(-1)!.answer(answer);
    expect(await pressed).toEqual({ _tag: "failed", say: answer.say });
    expect(on.held()).toBeUndefined();
  }
  const pressed = on.press();
  on.sent.at(-1)!.answer(saved(9));
  await pressed;
  expect(on.held()).toBe("done");
  on.lapse();
  expect(on.held()).toBeUndefined();
});

it("saves nothing for a step that asks: its form opens, or the record once it is no longer theirs", async () => {
  const on = setup();
  const pays = { ...wait, next: { kind: "money_out", label: "Mark paid" } };
  expect(await on.press(pays)).toEqual({ _tag: "open" });
  expect(on.sent).toEqual([]);
  expect(on.held()).toBeUndefined();
});
