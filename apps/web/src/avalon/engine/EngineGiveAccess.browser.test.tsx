import { AVALON_ENGINE_SAMPLES } from "@t3tools/client-runtime/avalon/engine/samples.testkit";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCommand,
  AvalonEnginePageView,
  AvalonEnginePeople,
} from "@t3tools/contracts/avalonEngine";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { useAvalonUndoSpace } from "../avalonUndoToast";
import { StillListRead, type EngineHost } from "./engineHost";
import { EnginePage } from "./EnginePage";
import { EngineQuickAddForm } from "./EngineQuickAddDialog";

const rhea = { id: "person_rhea", name: "Rhea Kapoor" };
const zoya = { id: "person_zoya", name: "Zoya Khan" };
const arjun = { id: "person_arjun", name: "Arjun Patel" };
const agent = { id: "agent_max", name: "Max" };
/** Arjun can open Tasks already; Zoya can't. */
const people: AvalonEnginePeople = {
  space: "tasks",
  name: "Tasks",
  version: 4,
  owners: [rhea],
  usual: "team",
  team: [zoya, arjun],
  roles: ["sales", "team"].map((role) => ({
    role,
    name: role === "team" ? "Team" : "Sales",
    in: [{ space: "tasks", name: "Tasks", version: 4, says: [] }],
    glance: `Sees and changes ${role} tasks.`,
    people: role === "team" ? [{ ...arjun, by: rhea, at: 1 }] : [],
  })),
};

/** The Tasks board with one task open beside it, whose person is changed where they stand. */
const board = AVALON_ENGINE_SAMPLES.taskBoard;
const list = board.blocks.find((one) => one._tag === "list")!;
const row = list.rows.find((one) => one.id === "tasks:4")!;
const record: AvalonEnginePageView = {
  ...board,
  about: { row, can: [{ id: "edit", kind: "tasks", label: "Edit", asks: [], confirm: false }] },
  blocks: [{ _tag: "record", id: "task.record", row, columns: list.columns }],
};

/** A company whose host says who can open Tasks, and takes or refuses what an owner gives. */
function setup(over: { readonly owner?: boolean; readonly people?: AvalonEnginePeople } = {}) {
  const db = {
    people: over.people ?? people,
    refuse: null as string | null,
    reads: 0,
    gives: [] as Array<unknown>,
  };
  const sent: AvalonEngineCommand[] = [];
  const host: EngineHost = {
    target: { environmentId: "env" as EnvironmentId, orgId: AvalonOrgId.make("org") },
    me: rhea.id,
    people: [rhea, zoya, arjun, agent],
    zone: "Asia/Kolkata",
    now: Date.parse("2026-12-22T10:05:00+05:30"),
    currency: "INR",
    country: "IN",
    online: true,
    may: true,
    ListRead: StillListRead,
    act: async (commands) => {
      sent.push(...commands);
      return { _tag: "done", seq: 419, wrote: [{ id: "tasks:9", kind: "tasks", rev: 1 }] };
    },
    saves: 0,
    open: () => undefined,
    letIn: {
      may: over.owner !== false,
      people: async () => {
        db.reads += 1;
        return { ok: true, value: db.people };
      },
      setRoles: async (read, changes) => {
        db.gives.push({ read, changes });
        return db.refuse === null
          ? { ok: true, value: null }
          : { ok: false, problem: db.refuse, changed: true };
      },
    },
  };
  return { sent, host, db };
}
function Page(props: { readonly view: AvalonEnginePageView; readonly host: EngineHost }) {
  useAvalonUndoSpace(props.view.space.space);
  return (
    <ToastProvider>
      <div className="flex h-dvh flex-col bg-background text-foreground">
        <EnginePage
          state={{ _tag: "ready", page: props.view, readAt: null }}
          record={null}
          host={props.host}
          main={false}
        />
      </div>
    </ToastProvider>
  );
}

const form = page.getByRole("dialog", { name: "New task" });
const ask = page.getByRole("alertdialog", { name: "Let Zoya Khan open Tasks?" });
const fill = async (name: string) => {
  await form.getByRole("textbox", { name: /What/ }).fill("Call the printer");
  await form.getByRole("combobox", { name: /Owner/ }).click();
  await page.getByRole("option", { name }).click();
};
const addTask = async (name: string) => {
  await page.getByRole("button", { name: "New task" }).first().click();
  await fill(name);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(form).not.toBeInTheDocument();
};
const given = {
  read: [{ space: "tasks", version: 4 }],
  changes: [{ space: "tasks", role: "team", person: zoya.id, has: true }],
};

it("asks an owner to let in whoever a new task went to, and gives only on their tap", async () => {
  await page.viewport(1280, 800);
  const { sent, host, db } = setup();
  await using _screen = await render(<Page view={board} host={host} />);

  await addTask(zoya.name);
  await expect.element(ask).toBeVisible();
  expect(sent).toMatchObject([{ do: "add", kind: "tasks", with: { owner: zoya.id } }]);
  expect(db.reads).toBe(1);
  await expect.element(ask.getByText(/The task is saved, but Zoya Khan can't open/)).toBeVisible();
  await expect.element(ask.getByText("Sees and changes team tasks.")).toBeVisible();
  await ask.getByRole("button", { name: "Not now" }).click();
  await expect.element(ask).not.toBeInTheDocument();
  expect(db.gives).toEqual([]);

  // The role has changed since it was read: said where it was asked, and the next try is about now.
  await addTask(zoya.name);
  db.refuse = "Tasks has changed since you read this.";
  db.people = {
    ...people,
    roles: people.roles.map((one) => ({ ...one, in: [{ ...one.in[0]!, version: 5 }] })),
  };
  await ask.getByRole("button", { name: "Give access" }).click();
  await expect
    .element(ask.getByRole("alert"))
    .toHaveTextContent("Tasks has changed since you read this.");
  expect(db.gives).toEqual([given]);
  expect(db.reads).toBe(3);
  db.refuse = null;
  await ask.getByRole("button", { name: "Give access" }).click();
  await expect.element(ask).not.toBeInTheDocument();
  expect(db.gives).toEqual([given, { ...given, read: [{ space: "tasks", version: 5 }] }]);
  await expect.element(page.getByText("Zoya Khan can now open Tasks")).toBeVisible();
});

it("asks when a task's person is changed where it stands, and when one is quick-added", async () => {
  await page.viewport(1280, 800);
  const { sent, host, db } = setup();
  {
    await using screen = await render(<Page view={record} host={host} />);
    await screen.getByRole("combobox", { name: /Owner/ }).click();
    await page.getByRole("option", { name: zoya.name }).click();
    await expect.element(ask).toBeVisible();
    expect(sent).toMatchObject([{ do: "edit", id: "tasks:4", with: { owner: zoya.id } }]);
    await ask.getByRole("button", { name: "Give access" }).click();
    await expect.poll(() => db.gives).toEqual([given]);
  }
  const onClose = vi.fn();
  const doable = list.can.find((one) => one.id === "add")!;
  await using _screen = await render(
    <ToastProvider>
      <EngineQuickAddForm
        option={{
          space: "tasks",
          spaceName: "Tasks",
          kind: "tasks",
          one: "Task",
          many: "Tasks",
          doable,
          prefilled: [],
          sameSpace: false,
        }}
        about={undefined}
        host={host}
        onClose={onClose}
      />
    </ToastProvider>,
  );
  await fill(zoya.name);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect.element(ask).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  await ask.getByRole("button", { name: "Not now" }).click();
  expect(onClose).toHaveBeenCalledOnce();
  expect(db.gives).toEqual([given]);
});

it("waits for a form that stays for another, then asks about each person it gave a task to", async () => {
  await page.viewport(1280, 800);
  const { host, db } = setup({
    people: { ...people, roles: people.roles.map((one) => ({ ...one, people: [] })) },
  });
  await using _screen = await render(<Page view={board} host={host} />);
  await page.getByRole("button", { name: "New task" }).first().click();
  for (const [at, one] of [zoya, arjun].entries()) {
    await fill(one.name);
    await form.getByRole("button", { name: /another/ }).click();
    await expect.poll(() => db.reads).toBe(at + 1);
    await expect.element(form.getByRole("textbox", { name: /What/ })).toHaveValue("");
  }
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  await form.getByRole("button", { name: "Cancel" }).click();
  await ask.getByRole("button", { name: "Not now" }).click();
  const next = page.getByRole("alertdialog", { name: "Let Arjun Patel open Tasks?" });
  await next.getByRole("button", { name: "Give access" }).click();
  await expect.element(next).not.toBeInTheDocument();
  expect(db.gives).toEqual([{ ...given, changes: [{ ...given.changes[0], person: arjun.id }] }]);
});

it("asks nothing for someone who can open Tasks, an agent or themselves, and never asks a teammate", async () => {
  await page.viewport(1280, 800);
  const { sent, host, db } = setup();
  {
    await using _screen = await render(<Page view={board} host={host} />);
    for (const one of [arjun, agent, rhea]) await addTask(one.name);
    await expect.poll(() => db.reads).toBe(2);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  }
  const teammate = setup({ owner: false });
  await using _screen = await render(<Page view={board} host={teammate.host} />);
  await addTask(zoya.name);
  await expect.element(page.getByText("Added", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(sent).toHaveLength(3);
  expect([teammate.sent.length, teammate.db.reads, teammate.db.gives.length]).toEqual([1, 0, 0]);
});
