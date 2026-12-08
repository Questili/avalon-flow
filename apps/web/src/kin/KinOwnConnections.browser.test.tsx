import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import * as Redacted from "effect/Redacted";

// The host: this person's own key connections, and what was asked of them and of a teammate's.
const host = vi.hoisted(() => ({
  mine: [] as Array<{ connectionId: string; label: string; on: boolean }>,
  added: [] as Array<Record<string, unknown>>,
  keys: [] as Array<string>,
  switched: [] as Array<boolean>,
  removed: [] as Array<string>,
  offTheirs: [] as Array<string>,
  removedTheirs: [] as Array<string>,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const view = Atom.make(() =>
    AsyncResult.success({
      orgId: "org-1",
      mailbox: null,
      mailboxes: [],
      services: [],
      signInAddress: "https://kin.invented/oauth/return",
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
      AsyncResult.success(run(input)),
    ),
  });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      myMailbox: () => view,
      people: () => people,
      myConnectionAdd: command("test:add", (input: Record<string, unknown>) => {
        host.added.push(input);
        host.mine.push({ connectionId: "conn-own", label: "PostHog", on: true });
        return null;
      }),
      myConnectionSetKey: command("test:key", (input: { key: Redacted.Redacted<string> }) => {
        host.keys.push(Redacted.value(input.key));
        return null;
      }),
      myConnectionSwitch: command("test:switch", (input: { on: boolean }) => {
        host.switched.push(input.on);
        host.mine = host.mine.map((one) => ({ ...one, on: input.on }));
        return null;
      }),
      myMailboxRemove: command("test:remove", (input: { connectionId: string }) => {
        host.removed.push(input.connectionId);
        host.mine = [];
        return null;
      }),
      connectionSwitchOffTheirs: command("test:off", (input: { connectionId: string }) => {
        host.offTheirs.push(input.connectionId);
        return null;
      }),
      connectionRemove: command("test:removeTheirs", (input: { connectionId: string }) => {
        host.removedTheirs.push(input.connectionId);
        return null;
      }),
    } as never,
  };
});
vi.mock(import("./useKinMe"), () => ({ useKinMe: () => "rhea" }) as never);

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinOwnConnections, KinTeammatesConnections } from "./KinOwnConnections";

const target = { environmentId: "env-1" as never, orgId: "org-1" as never };
const reset = () => {
  host.mine = [];
  host.added = [];
  host.keys = [];
  host.switched = [];
  host.removed = [];
  host.offTheirs = [];
  host.removedTheirs = [];
};

describe("Your own connections", () => {
  it("adds one with a key, switches it, replaces its key and removes it", async () => {
    reset();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinOwnConnections {...target} />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByText("Connect a service with a key of your own", { exact: false }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Add a connection" }));
    const connect = page.getByRole("button", { name: "Connect" });
    // A connection of one's own always has a key: nothing goes without one.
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

    await userEvent.click(page.getByRole("switch", { name: "Use PostHog" }));
    expect(host.switched).toEqual([false]);
    await expect.element(page.getByText("Off", { exact: true })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Replace key" }));
    await userEvent.type(page.getByLabelText("Key"), "phx_INVENTED_new_key");
    await userEvent.click(page.getByRole("button", { name: "Replace key" }).last());
    expect(host.keys).toEqual(["phx_INVENTED_new_key"]);

    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText("Remove PostHog?")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove" }).last());
    expect(host.removed).toEqual(["conn-own"]);
  });

  it("shows the owner whose a teammate's is, to switch off or remove, never to re-key", async () => {
    reset();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinTeammatesConnections
          {...target}
          connections={[
            {
              personId: "zoya" as never,
              connectionId: "conn-zoya" as never,
              label: "ShipBob",
              preset: null,
              host: "mcp.shipbob.example",
              on: true,
              state: "active",
            },
            {
              personId: "rhea" as never,
              connectionId: "conn-rhea" as never,
              label: "Rhea's own",
              preset: null,
              host: "mcp.example",
              on: true,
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
    await userEvent.click(page.getByRole("button", { name: "Switch off" }));
    expect(host.offTheirs).toEqual(["conn-zoya"]);
    await userEvent.click(page.getByRole("button", { name: "Remove" }));
    await userEvent.click(page.getByRole("button", { name: "Remove" }).last());
    expect(host.removedTheirs).toEqual(["conn-zoya"]);
  });

  it("keeps every control inside its card at phone width", async () => {
    await page.viewport(390, 844);
    reset();
    host.mine = [{ connectionId: "conn-own", label: "Courier portal (Tidewater)", on: true }];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <div className="w-[358px]">
          <KinOwnConnections {...target} />
        </div>
      </AppAtomRegistryProvider>,
    );
    const remove = page.getByRole("button", { name: "Remove" });
    await expect.element(remove).toBeVisible();
    const card = remove.element().closest("[data-slot=kin-settings-row]")!;
    expect(remove.element().getBoundingClientRect().right).toBeLessThanOrEqual(
      card.getBoundingClientRect().right,
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      document.documentElement.clientWidth,
    );
  });
});
