import "~/index.css";
import {
  AvalonChatError,
  type AvalonSpaceChildRowsResult,
  type AvalonSpaceField,
  type AvalonSpaceOpenedRecord,
  type AvalonSpaceRecordBlock,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { avalonClient } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import { RecordBlock } from "./RecordBlock";
import { makeTestKit } from "./space.testkit";

const BLOCK: AvalonSpaceRecordBlock = {
  type: "record",
  id: "release",
  list: "list:releases",
  fields: ["title"],
};
const TITLE: AvalonSpaceField = { name: "title", label: "Release", kind: "text", writes: true };
const NOTE: AvalonSpaceField = { name: "note", label: "Note", kind: "text", writes: true };
const CHECK: AvalonSpaceField = { name: "title", label: "Check", kind: "text", writes: true };
const HOURS: AvalonSpaceField = { name: "hours", label: "Hours", kind: "number", writes: true };
const can = { add: true, edit: true, remove: true };

const check = (key: string, title: string, hours: number, rev = 1): AvalonSpaceRow => ({
  key,
  rev,
  values: { title, hours },
  can: { edit: true, remove: true },
});

function Detail(props: {
  readonly opened: Partial<AvalonSpaceOpenedRecord>;
  readonly edit?: boolean;
}) {
  const m = useMessages();
  const row: AvalonSpaceRow = {
    key: "R-8",
    rev: 7,
    values: { title: "Spring collection", note: null },
    can: { edit: props.edit ?? false, remove: false },
  };
  const view: AvalonSpaceView = {
    space: "launch",
    me: "reader",
    from: "starter",
    rev: 1,
    history: [],
    people: [],
    can: { add: [] },
    body: {
      name: "Launch",
      version: 1,
      pages: [
        { id: "home", blocks: [] },
        { id: "details", param: "key", blocks: [BLOCK] },
      ],
    },
    lists: [{ list: BLOCK.list, rows: [], more: 0, fields: [TITLE, NOTE] }],
    opened: [{ list: BLOCK.list, row, ...props.opened }],
  };
  const kit = makeTestKit(view, m, {
    openKey: "R-8",
    param: "R-8",
    openPage: "details",
    mayChange: true,
  });
  return (
    <div className="mx-auto max-w-2xl p-4">
      <RecordBlock block={BLOCK} kit={kit} />
    </div>
  );
}

/** With `VITE_AVALON_SHOTS`, a picture of the page on a phone and a laptop, for review. */
async function shoot(name: string) {
  const shots = import.meta.env.VITE_AVALON_SHOTS as string | undefined;
  if (!shots) return;
  const [width, height] = [window.innerWidth, window.innerHeight];
  for (const size of [375, 1100]) {
    await page.viewport(size, 800);
    await page.screenshot({ path: `${shots}/${name}-${size}.png` });
  }
  await page.viewport(width, height);
}

const connected = () => {
  vi.spyOn(avalonHookApp, "avalonHostConnected").mockReturnValue(true);
  return { [Symbol.dispose]: () => vi.restoreAllMocks() };
};

describe("RecordExtras", () => {
  it("pages a writable child table and adds, edits and removes rows, reloading a stale row", async () => {
    using _mocks = connected();
    vi.spyOn(avalonClient.spaceChildRows, "permissionAtom").mockReturnValue(Atom.make(true));
    vi.spyOn(avalonClient.spaceChildMutate, "permissionAtom").mockReturnValue(Atom.make(true));
    let id = 0;
    vi.spyOn(avalonHookApp, "newId").mockImplementation(() => "request-" + ++id);
    let host = [
      check("CK-1", "Verify packaging", 4),
      check("CK-2", "Print labels", 1),
      check("CK-3", "Seal boxes", 2),
    ];
    const answer = (rows: ReadonlyArray<AvalonSpaceRow>, nextCursor: string | null) =>
      Effect.succeed<AvalonSpaceChildRowsResult>({
        rows,
        total: host.length,
        nextCursor,
        can,
        editableFields: ["title", "hours"],
      });
    const rows = vi
      .spyOn(avalonClient.spaceChildRows, "run")
      .mockImplementation((_registry, { input }) =>
        input.cursor === "after-2"
          ? answer(host.slice(2), null)
          : input.limit === 50 && host.length > 2 && id === 0
            ? answer(host.slice(0, 2), "after-2")
            : answer(host, null),
      );
    let conflicts = 1;
    let added: string | undefined;
    const mutate = vi
      .spyOn(avalonClient.spaceChildMutate, "run")
      .mockImplementation((_r, { input }) => {
        if (input.op === "add") {
          if (added !== input.clientRequestId) {
            added = input.clientRequestId;
            host = [...host, check("CK-4", String(input.fields.title), Number(input.fields.hours))];
            return Effect.fail(
              new AvalonChatError({ reason: "unavailable", message: "Lost reply." }),
            );
          }
          return Effect.succeed({ key: "CK-4", rev: 1 });
        }
        if (input.op === "edit" && conflicts-- > 0) {
          host = host.map((row) => (row.key === input.childKey ? { ...row, rev: 2 } : row));
          return Effect.fail(new AvalonChatError({ reason: "conflict", message: "Changed." }));
        }
        if (input.op === "edit") {
          host = host.map((row) =>
            row.key === input.childKey
              ? { ...row, rev: row.rev + 1, values: { ...row.values, ...input.fields } }
              : row,
          );
          return Effect.succeed({ key: input.childKey, rev: 3 });
        }
        host = host.filter((row) => row.key !== input.childKey);
        return Effect.succeed({ key: input.childKey, rev: 9 });
      });
    await using screen = await render(
      <Detail
        opened={{
          children: [
            {
              list: "list:checks",
              childId: "checks:release",
              via: "release",
              label: "Quality checks",
              total: 3,
              fields: [CHECK, HOURS],
              rows: [host[0]!],
            },
          ],
        }}
      />,
    );
    const table = screen.getByRole("table");
    await expect.element(table.getByText("Print labels")).toBeVisible();
    expect(rows.mock.calls[0]?.[1].input).toEqual({
      orgId: "org",
      space: "launch",
      parentKey: "R-8",
      childId: "checks:release",
      limit: 50,
    });
    await screen.getByRole("button", { name: "Load more" }).click();
    await expect.element(table.getByText("Seal boxes")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Load more" })).not.toBeInTheDocument();

    await screen.getByRole("button", { name: "Add a row" }).click();
    await screen.getByRole("textbox", { name: "Check" }).fill("Weigh pallets");
    await userEvent.keyboard("{Enter}");
    await screen.getByRole("textbox", { name: "Hours" }).fill("3");
    await userEvent.keyboard("{Enter}");
    await shoot("child-add");
    await screen.getByRole("button", { name: "Add row" }).click();
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await screen.getByRole("button", { name: "Add row" }).click();
    await expect.element(table.getByText("Weigh pallets")).toBeVisible();
    expect(host).toHaveLength(4);
    expect(mutate.mock.calls[1]?.[1].input).toEqual(mutate.mock.calls[0]?.[1].input);
    expect(mutate.mock.calls[0]?.[1].input).toMatchObject({
      op: "add",
      parentKey: "R-8",
      childId: "checks:release",
      fields: { title: "Weigh pallets", hours: "3" },
    });

    await screen.getByRole("button", { name: "Edit row: Print labels" }).click();
    const hours = screen.getByRole("textbox", { name: "Hours" });
    await hours.fill("5");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("This row changed since you opened it. Reload to see the latest.");
    expect(mutate.mock.lastCall?.[1].input).toMatchObject({ op: "edit", childKey: "CK-2", rev: 1 });
    await shoot("child-changed");
    await screen.getByRole("button", { name: "Reload" }).click();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
    await hours.click();
    await userEvent.keyboard("{Enter}");
    await expect.element(table.getByText("5")).toBeVisible();
    expect(mutate.mock.lastCall?.[1].input).toMatchObject({
      op: "edit",
      childKey: "CK-2",
      rev: 2,
      fields: { hours: "5" },
    });
    await screen.getByRole("button", { name: "Done" }).click();

    await screen.getByRole("button", { name: "Remove row: Seal boxes" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect.element(table.getByText("Seal boxes")).not.toBeInTheDocument();
    expect(mutate.mock.lastCall?.[1].input).toMatchObject({ op: "remove", childKey: "CK-3" });
  });

  it("a streamed first page replaces pending pagination and narrows per-row controls", async () => {
    using _mocks = connected();
    vi.spyOn(avalonClient.spaceChildRows, "permissionAtom").mockReturnValue(Atom.make(true));
    vi.spyOn(avalonClient.spaceChildMutate, "permissionAtom").mockReturnValue(Atom.make(true));
    const pending = Promise.withResolvers<AvalonSpaceChildRowsResult>();
    const rows = vi
      .spyOn(avalonClient.spaceChildRows, "run")
      .mockReturnValue(Effect.promise(() => pending.promise));
    const table = {
      list: "list:checks",
      childId: "checks:release",
      via: "release",
      label: "Quality checks",
      fields: [CHECK, HOURS],
      rows: [check("CK-1", "Print labels", 4)],
      total: 2,
      nextCursor: "next",
      can,
      editableFields: ["title"],
    } as const;
    await using screen = await render(<Detail opened={{ children: [table] }} />);
    await expect
      .element(screen.getByRole("button", { name: "Edit row: Print labels" }))
      .toBeVisible();
    expect(rows).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Load more" }).click();
    expect(rows.mock.lastCall?.[1].input.cursor).toBe("next");
    await screen.rerender(
      <Detail
        opened={{
          children: [
            {
              ...table,
              total: 1,
              nextCursor: null,
              rows: [
                { ...check("CK-1", "Reprint labels", 5, 2), can: { edit: false, remove: false } },
              ],
            },
          ],
        }}
      />,
    );
    pending.resolve({ ...table, rows: [check("CK-2", "Removed row", 3)], nextCursor: null });
    await expect.element(screen.getByText("Reprint labels")).toBeVisible();
    await screen.getByRole("button", { name: "Add a row" }).click();
    for (const name of [/Edit row/, /Remove row/, "Load more"])
      await expect.element(screen.getByRole("button", { name })).not.toBeInTheDocument();
    await expect.element(screen.getByText("Removed row")).not.toBeInTheDocument();
    expect(rows).toHaveBeenCalledTimes(1);
  });

  it("keeps a read-only child table plain", async () => {
    using _mocks = connected();
    vi.spyOn(avalonClient.spaceChildRows, "permissionAtom").mockReturnValue(Atom.make(true));
    vi.spyOn(avalonClient.spaceChildMutate, "permissionAtom").mockReturnValue(Atom.make(true));
    vi.spyOn(avalonClient.spaceChildRows, "run").mockReturnValue(
      Effect.succeed({
        rows: [check("CK-1", "Verify packaging", 4)],
        total: 1,
        nextCursor: null,
        can: { add: false, edit: false, remove: false },
        editableFields: [],
      }),
    );
    await using screen = await render(
      <Detail
        opened={{
          children: [
            {
              list: "list:checks",
              childId: "checks:release",
              via: "release",
              label: "Quality checks",
              total: 1,
              fields: [CHECK, HOURS],
              rows: [check("CK-1", "Verify packaging", 4)],
            },
          ],
        }}
      />,
    );
    await expect.element(screen.getByText("Verify packaging")).toBeVisible();
    for (const name of [/Edit row/, /Remove row/, "Add a row", "Load more"])
      await expect.element(screen.getByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.container.querySelector("th:last-child")?.textContent).toBe("Hours");
  });

  it("asks for an action's inputs, then reviews them before confirming", async () => {
    using _mocks = connected();
    vi.spyOn(avalonClient.spaceProposeAction, "permissionAtom").mockReturnValue(Atom.make(true));
    const propose = vi.spyOn(avalonClient.spaceProposeAction, "run").mockReturnValue(
      Effect.succeed({
        _tag: "held",
        opId: "op-ship",
        payloadHash: "seal",
        label: "Ship release",
        patch: {},
      }),
    );
    const confirm = vi
      .spyOn(avalonClient.spaceConfirmAction, "run")
      .mockReturnValue(
        Effect.succeed({ _tag: "done", opId: "op-ship", value: { key: "R-8", rev: 8 } }),
      );
    await using screen = await render(
      <Detail
        edit
        opened={{
          actions: [
            {
              id: "ship",
              label: "Ship release",
              requiresConfirm: true,
              inputs: [{ field: "note", required: true, label: "Release note" }],
            },
          ],
        }}
      />,
    );
    await screen.getByRole("button", { name: "Ship release" }).click();
    const asking = page.getByRole("dialog");
    await asking.getByRole("button", { name: "Continue" }).click();
    await expect
      .element(asking.getByRole("alert"))
      .toHaveTextContent("Fill in every required field first. Release note");
    expect(propose).not.toHaveBeenCalled();
    await shoot("action-inputs");
    await asking.getByRole("textbox", { name: "Release note · Required" }).fill("Ready for spring");
    await userEvent.keyboard("{Enter}");
    await asking.getByRole("button", { name: "Continue" }).click();
    const review = page.getByRole("dialog");
    await expect.element(review.getByText("Review changes")).toBeVisible();
    await expect.element(review.getByText("Ready for spring")).toBeVisible();
    await shoot("action-review");
    await review.getByRole("button", { name: "Confirm" }).click();
    await expect.element(screen.getByText("Saved")).toBeVisible();
    const input = {
      orgId: "org",
      space: "launch",
      list: "list:releases",
      key: "R-8",
      rev: 7,
      actionId: "ship",
      inputs: { note: "Ready for spring" },
    };
    expect(propose.mock.lastCall?.[1].input).toEqual(input);
    expect(confirm.mock.lastCall?.[1].input).toEqual({
      ...input,
      opId: "op-ship",
      expectedPayloadHash: "seal",
    });
  });

  it("opens a custom record's discussion and ticks and adds its steps", async () => {
    using _mocks = connected();
    vi.spyOn(avalonClient, "workLists").mockReturnValue(
      Atom.make(
        AsyncResult.success({
          lists: [{ list: "releases", discussion: true, steps: true }],
        }),
      ) as never,
    );
    vi.spyOn(avalonClient.workDiscuss, "permissionAtom").mockReturnValue(Atom.make(true));
    vi.spyOn(avalonClient.workUpdate, "permissionAtom").mockReturnValue(Atom.make(true));
    const discuss = vi
      .spyOn(avalonClient.workDiscuss, "run")
      .mockReturnValue(
        Effect.succeed({ _tag: "chat", created: true, chat: { chatId: "chat-9" } } as never),
      );
    const tick = vi
      .spyOn(avalonClient.workTickStep, "run")
      .mockReturnValue(Effect.succeed({} as never));
    const update = vi
      .spyOn(avalonClient.workUpdate, "run")
      .mockReturnValueOnce(
        Effect.fail(new AvalonChatError({ reason: "conflict", message: "Changed." })),
      )
      .mockReturnValue(Effect.succeed({} as never));
    await using screen = await render(
      <Detail edit opened={{ checklist: [{ title: "Verify time", done: false }] }} />,
    );
    await screen.getByRole("checkbox", { name: "Tick: Verify time" }).click();
    expect(tick.mock.lastCall?.[1].input).toEqual({
      orgId: "org",
      key: "R-8",
      index: 0,
      title: "Verify time",
      done: true,
    });
    await screen.getByRole("textbox", { name: "Add a step" }).fill("Book courier");
    await userEvent.keyboard("{Enter}");
    const step = screen.getByRole("textbox", { name: "Add a step" });
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(step).toHaveValue("Book courier");
    await step.click();
    await userEvent.keyboard("{Enter}");
    await expect.element(step).toHaveValue("");
    expect(update.mock.lastCall?.[1].input).toEqual({
      orgId: "org",
      key: "R-8",
      rev: 7,
      steps: [
        { title: "Verify time", done: false },
        { title: "Book courier", done: false },
      ],
    });
    await shoot("record-collab");
    // The checklist is drawn as boxes, never again as text in the record's summary.
    expect(screen.container.textContent).not.toContain("○ Verify time");
    await screen.getByRole("button", { name: "Discuss" }).click();
    expect(discuss.mock.lastCall?.[1].input).toEqual({
      orgId: "org",
      key: "R-8",
      registerId: "releases",
    });
    await expect.poll(() => screen.router?.state.location.pathname).toBe("/avalon/env/org/chat-9");
  });
});
