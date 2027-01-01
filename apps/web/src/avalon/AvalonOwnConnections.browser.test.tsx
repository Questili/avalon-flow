import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import * as Redacted from "effect/Redacted";

// The host: this person's own connections, and what was asked of them and of a teammate's.
const host = vi.hoisted(() => ({
  mine: [] as Array<{ connectionId: string; label: string; keyed: boolean }>,
  added: [] as Array<Record<string, unknown>>,
  keys: [] as Array<string>,
  removed: [] as Array<string>,
  removedTheirs: [] as Array<string>,
  // Every command gets no answer, as with the connection lost.
  lost: false,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const allowed = Atom.make(true);
  const view = Atom.make(() =>
    AsyncResult.success({
      orgId: "org-1",
      mailbox: null,
      mailboxes: [],
      services: [],
      signInAddress: "https://avalon.invented/oauth/return",
      keyConnections: host.mine.map((one) => ({
        ...one,
        preset: "posthog",
        host: "us.posthog.example",
        state: "active",
      })),
      keyServices: [
        {
          service: "posthog",
          label: "PostHog",
          available: true,
          setup: null,
          connect: "key",
          fields: ["key"],
          needsSetup: false,
        },
        {
          service: "custom",
          label: "Another service",
          available: true,
          setup: null,
          connect: "key",
          fields: ["url", "name", "key"],
          needsSetup: false,
        },
      ],
    }),
  );
  const people = Atom.make(() =>
    AsyncResult.success({ people: [{ personId: "zoya", displayName: "Zoya" }] }),
  );
  const command = <I,>(label: string, run: (input: I) => unknown) => ({
    label,
    permissionAtom: () => allowed,
    run: commandRun(async (_registry: never, { input }: { readonly input: I }) =>
      host.lost
        ? AsyncResult.failure(Cause.fail(new Error("Connection lost")))
        : AsyncResult.success(run(input)),
    ),
  });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      myMailbox: () => view,
      people: () => people,
      myConnectionAdd: command("test:add", (input: Record<string, unknown>) => {
        host.added.push(input);
        const keyed = input["key"] !== undefined;
        host.mine.push({
          connectionId: keyed ? "conn-own" : "conn-notes",
          label: keyed ? "PostHog" : String(input["label"]),
          keyed,
        });
        return null;
      }),
      myConnectionSetKey: command("test:key", (input: { key: Redacted.Redacted<string> }) => {
        host.keys.push(Redacted.value(input.key));
        return null;
      }),
      myMailboxRemove: command("test:remove", (input: { connectionId: string }) => {
        host.removed.push(input.connectionId);
        host.mine = host.mine.filter((one) => one.connectionId !== input.connectionId);
        return null;
      }),
      connectionRemove: command("test:removeTheirs", (input: { connectionId: string }) => {
        host.removedTheirs.push(input.connectionId);
        return null;
      }),
    } as never,
  };
});
vi.mock(import("./useAvalonMe"), () => ({ useAvalonMe: () => "rhea" }) as never);

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonOwnConnections, AvalonTeammatesConnections } from "./AvalonOwnConnections";
import { useAvalonSettingsSubpage } from "./avalonSettingsAddress";
import { AvalonOwnSubpage } from "./settings/AvalonOwnSubpage";

const target = { environmentId: "env-1" as never, orgId: "org-1" as never };

/** The list, and one connection's own page at its address, as Connections draws them. */
function Own() {
  const subpage = useAvalonSettingsSubpage();
  return (
    <AvalonOwnSubpage
      target={target}
      id={subpage.open}
      onBack={() => subpage.leave()}
      otherwise={<AvalonOwnConnections {...target} onOpen={(id) => subpage.enter(id)} />}
    />
  );
}
const own = () =>
  render(
    <AppAtomRegistryProvider>
      <Own />
    </AppAtomRegistryProvider>,
    { router: "/avalon?settings=connections" },
  );
const reset = () => {
  host.mine = [];
  host.added = [];
  host.keys = [];
  host.removed = [];
  host.removedTheirs = [];
  host.lost = false;
};

describe("Your own connections", () => {
  it("adds one with a key, replaces its key and removes it", async () => {
    reset();
    await using _screen = await own();
    await expect
      .element(page.getByText("Connect a service of your own", { exact: false }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Add a connection" }));
    await userEvent.click(page.getByRole("combobox", { name: "Service" }));
    await userEvent.click(page.getByRole("option", { name: "PostHog", exact: true }));
    const connect = page.getByRole("button", { name: "Connect" });
    // A named service signs in with its key.
    await expect.element(connect).toBeDisabled();
    await userEvent.type(page.getByLabelText("Key"), "phx_INVENTED_zoyas_key");
    await userEvent.click(connect);
    expect(host.added).toHaveLength(1);
    expect(host.added[0]).toMatchObject({ orgId: "org-1", service: "posthog" });
    expect(Redacted.value(host.added[0]!.key as Redacted.Redacted<string>)).toBe(
      "phx_INVENTED_zoyas_key",
    );
    await expect.element(page.getByText("Yours, on us.posthog.example")).toBeVisible();
    expect(document.body.textContent).not.toContain("phx_INVENTED_zoyas_key");

    expect(page.getByRole("switch").elements()).toHaveLength(0);
    // The list only opens it: its key and Remove are on its own page.
    expect(page.getByRole("button", { name: "Remove" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /PostHog/ }));

    await userEvent.click(page.getByRole("button", { name: "Replace key" }));
    await userEvent.type(page.getByLabelText("Key"), "phx_INVENTED_new_key");
    await userEvent.click(page.getByRole("button", { name: "Replace key" }).last());
    expect(host.keys).toEqual(["phx_INVENTED_new_key"]);

    host.lost = true;
    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await userEvent.click(page.getByRole("button", { name: "Remove" }).last());
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(
        "Couldn't remove this connection. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
      );
    host.lost = false;
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText("Remove PostHog?")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove" }).last());
    expect(host.removed).toEqual(["conn-own"]);
    await expect.element(page.getByRole("button", { name: "Add a connection" })).toBeVisible();
  });

  it("adds a server of one's own that needs no key, which has no key to replace", async () => {
    reset();
    await using _screen = await own();
    await userEvent.click(page.getByRole("button", { name: "Add a connection" }));
    await userEvent.click(page.getByRole("combobox", { name: "Service" }));
    await userEvent.click(page.getByRole("option", { name: "Another service", exact: true }));
    await userEvent.type(page.getByLabelText("Service address"), "https://mcp.notes.example/mcp");
    await userEvent.type(page.getByLabelText("Name"), "Notes (Zoya)");
    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    expect(host.added).toHaveLength(1);
    expect(host.added[0]).toMatchObject({ service: "custom", auth: "none" });
    expect(host.added[0]!["key"]).toBeUndefined();
    await expect.element(page.getByText("Notes (Zoya)")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /Notes \(Zoya\)/ }));
    await expect.element(page.getByRole("button", { name: "Remove" })).toBeVisible();
    expect(page.getByRole("button", { name: "Replace key" }).elements()).toHaveLength(0);
  });

  it("shows the owner whose a teammate's is, to remove, never to switch off or re-key", async () => {
    reset();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTeammatesConnections
          {...target}
          connections={[
            {
              personId: "zoya" as never,
              connectionId: "conn-zoya" as never,
              label: "ShipBob",
              preset: null,
              host: "mcp.shipbob.example",
              keyed: true,
              state: "active",
            },
            {
              personId: "rhea" as never,
              connectionId: "conn-rhea" as never,
              label: "Rhea's own",
              preset: null,
              host: "mcp.example",
              keyed: true,
              state: "active",
            },
          ]}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Zoya's own, on mcp.shipbob.example")).toBeVisible();
    // The viewer's own aren't repeated here, and nothing here reaches a key.
    expect(document.body.textContent).not.toContain("Rhea's own");
    expect(page.getByRole("button", { name: "Replace key" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Switch off" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "More for ShipBob" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Remove" }));
    await userEvent.click(page.getByRole("button", { name: "Remove" }).last());
    expect(host.removedTheirs).toEqual(["conn-zoya"]);
  });
});
