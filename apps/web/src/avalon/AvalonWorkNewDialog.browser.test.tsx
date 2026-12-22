import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  type AvalonWorkCreateInput,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// What `avalon.work.create` was sent, and what the host's client search was asked.
const host = vi.hoisted(() => ({ created: [] as Array<unknown>, searched: [] as Array<string> }));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const command = (answer: (input: unknown) => unknown) => ({
    label: "test",
    permissionAtom: () => allowed,
    run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) =>
      answer(input),
    ),
  });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      workCreate: command((input) => {
        host.created.push(input);
        return AsyncResult.success({ key: "W-1" });
      }),
      workAssign: command(() => AsyncResult.success({})),
      // The host's clients by name, past the first page the form holds.
      workClients: command((input) => {
        const text = (input as { readonly text: string }).text;
        host.searched.push(text);
        const parties = [
          ...clients.map((client) => ({ key: client.key, name: client.title })),
          { key: "C-120", name: "Zephyr Kitchens" },
        ].filter((party) => party.name.toLowerCase().includes(text.toLowerCase()));
        return AsyncResult.success({ parties, total: parties.length, nextCursor: null, seq: 1 });
      }),
    } as never,
  };
});

import {
  AVALON_WORK_NO_DRAFT,
  AVALON_WORK_TITLE_TOO_LONG,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_FORM_DISCARD } from "@t3tools/client-runtime/avalon/avalonWorkForms";

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonWorkNewDialog } from "./AvalonWorkNewDialog";

// Ambermill, invented: owner Rhea, and enough clients that finding one is typing, not scrolling.
const rhea = AvalonPersonId.make("ambermill-rhea");
const clients = [
  "Orbit Dental",
  "Northgate Bakery",
  "Lumen Grove Clinics",
  "Cedar Labs",
  "Kestrel Freight",
  "Harbour Optics",
  "Saffron Kitchens",
  "Juniper Legal",
  "Marigold Schools",
  "Tidewater Marine",
].map((title, index) => ({ key: AvalonRecordKey.make(`C-${index + 1}`), title }));

function setup() {
  host.created = [];
  host.searched = [];
}

function NewTask(
  props: {
    readonly onAdded?: () => void;
    readonly onClose?: () => void;
  } = {},
) {
  return (
    <AppAtomRegistryProvider>
      <AvalonWorkNewDialog
        environmentId={EnvironmentId.make("env-1")}
        orgId={AvalonOrgId.make("ambermill")}
        directory={
          {
            orgs: null,
            people: null,
            joined: null,
            invited: [],
            names: { people: new Map([[rhea, "Rhea"]]), agents: new Map(), me: rhea, zone: "UTC" },
          } as never
        }
        choices={{ clients, projects: [], doneProjects: [], projectClients: new Map() }}
        start={AVALON_WORK_NO_DRAFT}
        onAdded={props.onAdded ?? (() => {})}
        onClose={props.onClose ?? (() => {})}
      />
    </AppAtomRegistryProvider>
  );
}

describe("New task on the web", () => {
  it("carries the task into conversation and back without creating it", async () => {
    setup();
    await using _screen = await render(<NewTask />, { router: "/?open=new" });
    const title = page.getByLabelText("What needs doing");
    await userEvent.fill(title, "Review the proof");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(page.getByRole("button", { name: "Talk it through" }));
    const question = page.getByRole("textbox", { name: "What needs doing?" });
    await expect.element(question).toHaveValue("Review the proof");
    await userEvent.fill(question, "Review with Willow");
    await userEvent.click(page.getByRole("button", { name: "Back to task" }));
    await expect.element(title).toHaveValue("Review with Willow");
    expect(host.created).toEqual([]);
  });
  it("keeps a long pasted title whole, counts it, and refuses it on Save", async () => {
    setup();
    await using _screen = await render(<NewTask />);
    const title = page.getByLabelText("What needs doing");
    const long = `Reconcile the Lumen Grove invoices ${"line by line ".repeat(21)}`.trim();
    expect(long.length).toBeGreaterThan(280);
    // One insert, as a paste lands: a cut-off field would keep only its first 280.
    await userEvent.fill(title, long);
    await expect.element(title).toHaveValue(long);
    await expect.element(page.getByText(`${long.length} of 280`)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Add task" }));
    await expect.element(page.getByText(AVALON_WORK_TITLE_TOO_LONG)).toBeVisible();
    expect(host.created).toEqual([]);
  });

  it("finds a client by typing part of its name, and a client alone owes nothing", async () => {
    setup();
    await using _screen = await render(<NewTask />);
    await userEvent.fill(page.getByLabelText("What needs doing"), "Send the revised quote");
    await userEvent.click(page.getByRole("button", { name: /^More/ }));
    await userEvent.click(page.getByRole("combobox", { name: "Client" }));
    await userEvent.keyboard("kestr");
    await expect.element(page.getByRole("option", { name: "Kestrel Freight" })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Orbit Dental" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: "Kestrel Freight" }));
    // K187: neither side is pressed, and the task stays a task.
    await expect
      .element(page.getByRole("button", { name: "We owe it" }))
      .toHaveAttribute("aria-pressed", "false");
    await userEvent.click(page.getByRole("button", { name: "Add task" }));
    await vi.waitFor(() =>
      expect(host.created).toEqual([
        expect.objectContaining({ title: "Send the revised quote", party: "C-5" }),
      ]),
    );
    expect(host.created[0]).not.toHaveProperty("category");
    expect((host.created[0] as AvalonWorkCreateInput).side).toBeUndefined();
  });

  it("finds a client past the first page by asking the host, and the task gets it", async () => {
    setup();
    await using _screen = await render(<NewTask />);
    await userEvent.fill(page.getByLabelText("What needs doing"), "Book the kitchen audit");
    await userEvent.click(page.getByRole("button", { name: /^More/ }));
    const client = page.getByRole("combobox", { name: "Client" });
    await userEvent.click(client);
    await userEvent.fill(client, "zephyr");
    await userEvent.click(page.getByRole("option", { name: "Zephyr Kitchens" }));
    expect(host.searched).toEqual(["zephyr"]);
    await userEvent.click(page.getByRole("button", { name: "Add task" }));
    await vi.waitFor(() =>
      expect(host.created).toEqual([
        expect.objectContaining({ title: "Book the kitchen audit", party: "C-120" }),
      ]),
    );
  });

  it("says plainly when the host knows no client by that name", async () => {
    setup();
    await using _screen = await render(<NewTask />);
    await userEvent.click(page.getByRole("button", { name: /^More/ }));
    await userEvent.click(page.getByRole("combobox", { name: "Client" }));
    await userEvent.keyboard("nobody");
    await expect.element(page.getByText("No client named “nobody”")).toBeVisible();
  });

  it("guards a route change, keeps the draft on request, and releases navigation after saving", async () => {
    setup();
    const leave = () => void screen.router!.navigate({ to: "/avalon" });
    await using screen = await render(<NewTask onAdded={leave} />, { router: "/?open=new" });
    const title = page.getByLabelText("What needs doing");
    await userEvent.fill(title, "Keep me across Back");
    leave();
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
    await expect.element(title).toHaveValue("Keep me across Back");
    expect(screen.router!.state.location.pathname).toBe("/");
    await userEvent.click(page.getByRole("button", { name: "Add task" }));
    await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe("/avalon"));
    expect(host.created).toHaveLength(1);
  });

  it("closes untouched immediately, asks before discarding typed notes, and saves without asking", async () => {
    setup();
    const closed = vi.fn();
    const added = vi.fn();
    {
      await using _screen = await render(<NewTask onClose={closed} onAdded={added} />);
      await userEvent.click(page.getByRole("button", { name: "Cancel" }));
      expect(closed).toHaveBeenCalledTimes(1);
    }

    closed.mockClear();
    await using _screen = await render(<NewTask onClose={closed} onAdded={added} />);
    await userEvent.fill(page.getByLabelText("What needs doing"), "Check supplier invoice");
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
    expect(closed).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.keep }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
    await expect
      .element(page.getByLabelText("What needs doing"))
      .toHaveValue("Check supplier invoice");

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: AVALON_FORM_DISCARD.discard }));
    expect(closed).toHaveBeenCalledTimes(1);

    await userEvent.click(page.getByRole("button", { name: "Add task" }));
    await vi.waitFor(() => expect(added).toHaveBeenCalledTimes(1));
    await expect.element(page.getByText(AVALON_FORM_DISCARD.title)).not.toBeInTheDocument();
  });

  it("assigns multiple people directly from Give it to without opening More, and promotes the next person when removing the first", async () => {
    setup();
    const asha = AvalonPersonId.make("ambermill-asha");
    const dev = AvalonPersonId.make("ambermill-dev");
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkNewDialog
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("ambermill")}
          directory={
            {
              orgs: {
                orgs: [{ orgId: AvalonOrgId.make("ambermill"), agents: [] }],
                me: [{ orgId: AvalonOrgId.make("ambermill"), personId: rhea }],
              },
              people: [
                { personId: rhea, displayName: "Rhea" },
                { personId: asha, displayName: "Asha" },
                { personId: dev, displayName: "Dev" },
              ],
              joined: [rhea, asha, dev],
              invited: [],
              names: {
                people: new Map([
                  [rhea, "Rhea"],
                  [asha, "Asha"],
                  [dev, "Dev"],
                ]),
                agents: new Map(),
                me: rhea,
                zone: "UTC",
              },
            } as never
          }
          choices={{ clients, projects: [], doneProjects: [], projectClients: new Map() }}
          start={AVALON_WORK_NO_DRAFT}
          onAdded={() => {}}
          onClose={() => {}}
        />
      </AppAtomRegistryProvider>,
    );

    // More summary no longer lists "with" since multi-person assignment is top-level.
    await expect
      .element(page.getByRole("button", { name: /^More/ }))
      .not.toHaveAccessibleName(/with/i);

    await userEvent.fill(page.getByLabelText("What needs doing"), "Launch review");
    await userEvent.click(page.getByRole("combobox", { name: "Add person" }));
    await userEvent.click(page.getByRole("option", { name: "Asha" }));
    await userEvent.click(page.getByRole("combobox", { name: "Add person" }));
    await userEvent.click(page.getByRole("option", { name: "Dev" }));

    // Removing the primary holder ("You") promotes Asha to owner while keeping Dev in alsoOn.
    await userEvent.click(page.getByRole("button", { name: "Take You off it" }));
    await userEvent.click(page.getByRole("button", { name: "Add task" }));

    await vi.waitFor(() =>
      expect(host.created).toEqual([
        expect.objectContaining({
          title: "Launch review",
          owner: { _tag: "person", personId: asha },
          alsoOn: [{ _tag: "person", personId: dev }],
        }),
      ]),
    );
  });
});
