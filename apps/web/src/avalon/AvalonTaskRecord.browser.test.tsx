import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonProjectNote,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  links: [] as Array<{ readonly url: string; readonly name?: string }>,
  notes: [] as Array<string>,
}));

vi.mock(import("~/state/use-atom-command"), async () => {
  const { Cause } = await import("effect");
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: ((command: { readonly label: string }) =>
      async (value: {
        readonly input: {
          readonly body: string;
          readonly url: string;
          readonly name?: string;
        };
      }) => {
        if (command.label === "avalon:work:linkAdd") {
          state.links.push({
            url: value.input.url,
            ...(value.input.name === undefined ? {} : { name: value.input.name }),
          });
          return AsyncResult.success({});
        }
        if (command.label === "avalon:work:projectNote") {
          state.notes.push(value.input.body);
          return AsyncResult.success({ note: null });
        }
        return AsyncResult.failure(Cause.fail("unused"));
      }) as never,
  };
});
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHostAt: (() => ({
    _tag: "host",
    environmentId: "env-1",
    connected: true,
  })) as never,
}));

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonProjectNoteSection } from "./AvalonProjectNote";
import { AvalonTaskActivity } from "./AvalonTaskRecord";
import { AvalonWorkLinks } from "./AvalonWorkItemSheet";

const target = {
  environmentId: EnvironmentId.make("env-1"),
  orgId: AvalonOrgId.make("org-1"),
  itemKey: AvalonRecordKey.make("T-41"),
};
const names = {
  people: new Map([["rhea", "Rhea"]]),
  agents: new Map<string, string>(),
  me: AvalonPersonId.make("rhea"),
  zone: null,
};

function setup() {
  state.links = [];
  state.notes = [];
}

describe("what a coding agent did on a task", () => {
  it("reads as its person's, via the coding agent by its quoted name", async () => {
    setup();
    const zoya = { _tag: "person", personId: AvalonPersonId.make("zoya") } as const;
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTaskActivity
          {...target}
          item={{
            changes: [
              {
                seq: 2,
                at: "2026-11-19T09:00:00.000Z",
                by: zoya,
                via: "owner",
                kind: "updated",
                fields: [{ field: "state", from: "open", to: "doing" }],
                codingAgent: "Invented laptop",
              },
            ],
          }}
          names={{ ...names, people: new Map([...names.people, ["zoya", "Zoya"]]) }}
          now={new Date("2026-11-19T10:00:00.000Z")}
          note={null}
          onOpenProject={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    // Each line is who did it, then what, then via the coding agent and its name, quoted.
    const lines = page.getByRole("listitem");
    await vi.waitFor(() =>
      expect(lines.elements().map((line) => line.textContent)).toEqual([
        expect.stringMatching(/^Zoya started on it, via coding agent “Invented laptop” · /),
      ]),
    );
  });
});

describe("a task's links and its project's note", () => {
  it("adds a link that shows under Linked, and a project note that tops the task's Activity", async () => {
    setup();
    const figma = "https://figma.example/file/invented-screens";
    const linkedItem = (
      links: ReadonlyArray<{ readonly url: string; readonly name?: string }>,
    ) => ({
      key: target.itemKey,
      links: links.map((link) => ({
        kind: "url" as const,
        relation: "relates" as const,
        target: link.url,
        chatId: null,
        label: link.name ?? null,
        createdAt: "2026-11-19T09:00:00.000Z",
      })),
    });
    const linkViews = (links: ReadonlyArray<{ readonly url: string; readonly name?: string }>) =>
      links.map((link) => ({
        key: `url:${link.url}`,
        kind: "link" as const,
        label: link.name ?? link.url,
        detail: null,
        open: { type: "url" as const, href: link.url },
        thread: null,
        removeUrl: link.url,
      }));
    const onOpenProject = vi.fn();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkLinks
          {...target}
          item={linkedItem([])}
          links={[]}
          title="Linked"
          itemKey={target.itemKey}
          addLink
          onOpenKey={() => {}}
        />
      </AppAtomRegistryProvider>,
    );

    await userEvent.click(page.getByRole("button", { name: "Add a link" }));
    const address = page.getByRole("textbox", { name: "Web address" });
    await userEvent.fill(address, "javascript:alert(1)");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("A link needs a web address that starts with https:// or http://.");
    await expect.element(page.getByRole("button", { name: "Add link" })).toBeDisabled();
    await userEvent.fill(address, figma);
    await userEvent.fill(page.getByRole("textbox", { name: "Name (optional)" }), "Screens");
    await userEvent.click(page.getByRole("button", { name: "Add link" }));
    expect(state.links).toEqual([{ url: figma, name: "Screens" }]);

    // The host answers with the link on the task; the sheet reads it again.
    await screen.rerender(
      <AppAtomRegistryProvider>
        <AvalonWorkLinks
          {...target}
          item={linkedItem(state.links)}
          links={linkViews(state.links)}
          title="Linked"
          itemKey={target.itemKey}
          addLink
          onOpenKey={() => {}}
        />
        <AvalonProjectNoteSection
          {...target}
          projectKey={AvalonRecordKey.make("P-4")}
          note={null}
          canEdit
          onChanged={() => {}}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("heading", { name: "Linked" })).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: /Screens/ }))
      .toHaveAttribute("href", figma);
    await expect
      .element(page.getByRole("button", { name: "Remove the link Screens" }))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Edit Note for every task" }));
    await userEvent.fill(
      page.getByRole("textbox", { name: "Note for every task" }),
      "Invented: brand blue is #1a4f8b",
    );
    await userEvent.click(page.getByRole("button", { name: "Save" }));
    expect(state.notes).toEqual(["Invented: brand blue is #1a4f8b"]);

    const note: AvalonProjectNote = {
      body: state.notes[0]!,
      at: "2026-11-19T09:30:00.000Z",
      by: { _tag: "person", personId: AvalonPersonId.make("rhea") },
      project: {
        recordId: AvalonRecordId.make("rec_P-4"),
        key: AvalonRecordKey.make("P-4"),
        title: "Ambermill shop",
      },
    };
    await screen.rerender(
      <AppAtomRegistryProvider>
        <AvalonTaskActivity
          {...target}
          item={{ changes: [], projectNote: note }}
          names={names}
          now={new Date("2026-11-19T10:00:00.000Z")}
          note={null}
          onOpenProject={onOpenProject}
        />
      </AppAtomRegistryProvider>,
    );
    const pinned = page.getByLabelText("From the project");
    await expect.element(pinned.getByText("From the project", { exact: true })).toBeVisible();
    await expect.element(pinned.getByText(/You,/)).toBeVisible();
    await expect.element(pinned.getByText("Invented: brand blue is #1a4f8b")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Ambermill shop" }));
    expect(onOpenProject).toHaveBeenCalledWith("P-4");
  });
});
