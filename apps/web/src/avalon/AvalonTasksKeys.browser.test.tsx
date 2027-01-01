import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonTasksKey } from "@t3tools/contracts/avalonTasksKey";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonTasksKeysSection } from "./AvalonTasksKeys";

const host = vi.hoisted(() => ({
  keys: [] as AvalonTasksKey[],
  show: () => {},
  sent: [] as unknown[],
  // What the host answers with, whatever the form sent.
  answers: undefined as AvalonTasksKey["reach"],
  // Each time the page says a key arrived: what the host answers, null for a dropped connection, or
  // "silent" while the answer is still on its way.
  arrivals: [] as Array<boolean | null | "silent">,
  // How long a new key waits to be said to have arrived, by this device's clock.
  unseenMs: 600_000,
  received: [] as unknown[],
}));

vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AVALON_TASKS_KEY_PATH } = await import("@t3tools/contracts/avalonTasksKey");
  const { AvalonPersonId: PersonId } = await import("@t3tools/contracts/avalonChat");
  const { AuthSessionId: SessionId } = await import("@t3tools/contracts/baseSchemas");
  const { appAtomRegistry: registry } = await import("../rpc/atomRegistry");
  const keys = A.make(R.success({ keys: host.keys })).pipe(A.keepAlive);
  const allowed = A.make(true);
  const show = () => registry.set(keys, R.success({ keys: [...host.keys] }));
  host.show = show;
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      tasksKeys: () => keys,
      tasksKeyIssue: {
        permissionAtom: () => allowed,
        run: async ({
          input,
        }: {
          readonly input: { readonly label: string; readonly reach?: AvalonTasksKey["reach"] };
        }) => {
          host.sent.push(input.reach);
          const key: AvalonTasksKey = {
            sessionId: SessionId.make(`key-${host.keys.length + 1}`),
            personId: PersonId.make("meera"),
            label: input.label,
            createdAt: "2026-11-15T09:00:00.000Z",
            expiresAt: "2026-12-15T09:00:00.000Z",
            lastUsedAt: null,
            ...(host.answers === undefined ? {} : { reach: host.answers }),
          };
          host.keys.push(key);
          show();
          return R.success({
            key,
            secret: "sekret-123",
            path: AVALON_TASKS_KEY_PATH,
            unseenUntil: new Date(Date.now() + host.unseenMs).toISOString(),
          });
        },
      },
      received: {
        run: async ({ input }: { readonly input: { readonly what: unknown } }) => {
          host.received.push(input.what);
          const works = host.arrivals.length === 0 ? true : host.arrivals.shift()!;
          if (works === "silent") return new Promise<never>(() => {});
          return works === null
            ? R.failure(Cause.fail("The connection dropped."))
            : R.success({ works });
        },
      },
      tasksKeyRevoke: {
        permissionAtom: () => allowed,
        run: async ({ input }: { readonly input: { readonly sessionId: string } }) => {
          host.keys.splice(
            host.keys.findIndex((key) => key.sessionId === input.sessionId),
            1,
          );
          show();
          return R.success({ revoked: true });
        },
      },
    },
  };
});

vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: (command: { run: (input: unknown) => Promise<unknown> }) => command.run,
}));

vi.mock("../state/session", async (importOriginal) => {
  const { some } = await import("effect/Option");
  return {
    ...(await importOriginal<typeof import("../state/session")>()),
    usePreparedConnection: () => some({ httpBaseUrl: "https://avalon.ambermill.example/" }),
  };
});

function setup(keys: AvalonTasksKey[] = []) {
  host.sent.length = 0;
  host.answers = undefined;
  host.arrivals.length = 0;
  host.unseenMs = 600_000;
  host.received.length = 0;
  host.keys.length = 0;
  host.keys.push(...keys);
  host.show();
}

describe("MCP keys on your own profile", () => {
  it("makes a key, shows it once with the address, then lists and removes it", async () => {
    setup();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTasksKeysSection
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          personId={AvalonPersonId.make("meera")}
          holder={null}
        />
      </AppAtomRegistryProvider>,
    );
    // Folded until asked for: most people never use one.
    await expect.element(page.getByText("No keys yet.")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Show" }));
    await expect.element(page.getByText("No keys yet.")).toBeVisible();
    await expect.element(page.getByLabelText("Address", { exact: true })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "How to set it up" }));
    const guide = page.getByRole("dialog");
    await expect
      .element(guide.getByLabelText("Address", { exact: true }))
      .toHaveValue("https://avalon.ambermill.example/avalon/you/mcp");
    await expect
      .element(guide.getByText("Each line has YOUR_KEY where your key goes.", { exact: false }))
      .toBeVisible();
    for (const agent of [
      "Claude Code",
      "Antigravity (agy)",
      "Codex",
      "OpenCode",
      "Cursor",
      "Another MCP client",
    ]) {
      await expect.element(guide.getByLabelText(agent, { exact: true })).toBeVisible();
    }
    await expect
      .element(guide.getByLabelText("Claude Code", { exact: true }))
      .toHaveValue(
        'claude mcp add --transport http --scope user avalon-flow https://avalon.ambermill.example/avalon/you/mcp --header "Authorization: Bearer YOUR_KEY"',
      );

    await userEvent.click(page.getByRole("button", { name: "Make a coding agent key" }));
    await userEvent.type(page.getByLabelText("What is it for?"), "Work laptop");
    await userEvent.click(page.getByRole("button", { name: "Make key" }));

    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Key made: Work laptop")).toBeVisible();
    await expect.element(dialog.getByLabelText("Key", { exact: true })).toHaveValue("sekret-123");
    await expect
      .element(dialog.getByLabelText("Address", { exact: true }))
      .toHaveValue("https://avalon.ambermill.example/avalon/you/mcp");
    await expect
      .element(dialog.getByLabelText("Claude Code", { exact: true }))
      .toHaveValue(
        'claude mcp add --transport http --scope user avalon-flow https://avalon.ambermill.example/avalon/you/mcp --header "Authorization: Bearer sekret-123"',
      );

    // Nothing else shows the key again, so no way out takes it unasked.
    const question = page.getByRole("alertdialog");
    for (const leave of [
      () => userEvent.keyboard("{Escape}"),
      () => userEvent.click(dialog.getByRole("button", { name: "Done" })),
    ]) {
      await leave();
      await expect.element(question.getByText("Have you copied this key?")).toBeVisible();
      await userEvent.click(question.getByRole("button", { name: "Keep open" }));
      await expect.element(question).not.toBeInTheDocument();
      await expect.element(dialog.getByLabelText("Key", { exact: true })).toHaveValue("sekret-123");
    }
    expect(host.received).toEqual([{ _tag: "key", sessionId: "key-1" }]);

    await userEvent.click(dialog.getByRole("button", { name: "Done" }));
    await userEvent.click(question.getByRole("button", { name: "Close anyway" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText("sekret-123")).not.toBeInTheDocument();
    await expect.element(page.getByText("Work laptop")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Remove Work laptop" }));
    await expect.element(page.getByText('Remove "Work laptop"?')).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Remove key" }));
    await expect.element(page.getByText("No keys yet.")).toBeVisible();
    expect(host.keys).toEqual([]);
  });

  it("sends the chosen reach and shows the reach the host answered with", async () => {
    setup([
      {
        sessionId: AuthSessionId.make("key-old"),
        personId: AvalonPersonId.make("meera"),
        label: "Old desktop",
        createdAt: "2026-11-15T09:00:00.000Z",
        expiresAt: "2026-12-15T09:00:00.000Z",
        lastUsedAt: null,
      },
    ]);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTasksKeysSection
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          personId={AvalonPersonId.make("meera")}
          holder={null}
        />
      </AppAtomRegistryProvider>,
    );
    // An older host's key has no reach: it could always do everything.
    await expect
      .element(page.getByText("Everything you can do · Made", { exact: false }))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Make a key" }));
    const reach = page.getByRole("radiogroup", { name: "What can it do?" });
    await expect.element(reach.getByRole("radio", { name: /Spaces only/ })).toBeChecked();
    await userEvent.type(page.getByLabelText("What is it for?"), "Build box");
    await userEvent.keyboard("{Tab}{ArrowDown}");
    await expect.element(reach.getByRole("radio", { name: /Everything you can do/ })).toBeChecked();
    // The host has the last word: it sets the reach shown on the made panel.
    host.answers = "spaces";
    await userEvent.click(page.getByRole("button", { name: "Make key" }));
    expect(host.sent).toEqual(["everything"]);
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Spaces only", { exact: true })).toBeVisible();
    await expect
      .element(
        dialog.getByText("read and change records in the Spaces you can open", { exact: false }),
      )
      .toBeVisible();
    await expect
      .element(
        dialog.getByText("Records and fields hidden from you stay hidden everywhere", {
          exact: false,
        }),
      )
      .toBeVisible();
    // Once copied there is nothing to lose: it closes at once.
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await userEvent.click(dialog.getByRole("button", { name: "Copy Key" }));
    await userEvent.click(dialog.getByRole("button", { name: "Done" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    await expect.element(page.getByText("Spaces only · Made", { exact: false })).toBeVisible();
    copied.mockRestore();
  });

  it("says a key doesn't work yet while the connection is down, and tells the host once it is back", async () => {
    setup();
    host.arrivals.push(null, true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTasksKeysSection
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          personId={AvalonPersonId.make("meera")}
          holder={null}
        />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "Show" }));
    await userEvent.click(page.getByRole("button", { name: "Make a key" }));
    await userEvent.type(page.getByLabelText("What is it for?"), "Work laptop");
    await userEvent.click(page.getByRole("button", { name: "Make key" }));
    const warning = page.getByText("The connection dropped.", { exact: false });
    await expect.element(warning).toBeVisible();
    await expect.element(page.getByLabelText("Key", { exact: true })).toHaveValue("sekret-123");
    await expect.poll(() => host.received.length, { timeout: 5_000 }).toBe(2);
    await expect.element(warning).not.toBeInTheDocument();
  });

  const makeKey = async () => {
    await userEvent.click(page.getByRole("button", { name: "Show" }));
    await userEvent.click(page.getByRole("button", { name: "Make a key" }));
    await userEvent.type(page.getByLabelText("What is it for?"), "Work laptop");
    await userEvent.click(page.getByRole("button", { name: "Make key" }));
    await expect.element(page.getByLabelText("Key", { exact: true })).toHaveValue("sekret-123");
  };
  const mine = (
    <AppAtomRegistryProvider>
      <AvalonTasksKeysSection
        environmentId={EnvironmentId.make("env-1")}
        orgId={AvalonOrgId.make("org-1")}
        personId={AvalonPersonId.make("meera")}
        holder={null}
      />
    </AppAtomRegistryProvider>
  );

  it("asks before closing a copied key the host hasn't answered about yet", async () => {
    setup();
    host.arrivals.push("silent");
    await using _screen = await render(mine);
    await makeKey();
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await userEvent.click(page.getByRole("button", { name: "Copy Key" }));
    await userEvent.click(page.getByRole("button", { name: "Done" }));
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText("Close before this is ready to use?")).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Keep open" }));
    await expect.element(page.getByLabelText("Key", { exact: true })).toHaveValue("sekret-123");
    copied.mockRestore();
  });

  it("keeps asking the host past the wait, and says a key doesn't work only when the host does", async () => {
    setup();
    // Over already, as on a device whose clock is fast or once the connection was away that long.
    host.unseenMs = -1_000;
    host.arrivals.push(null, true);
    await using _screen = await render(mine);
    await makeKey();
    const dropped = page.getByText("The connection dropped.", { exact: false });
    const gone = page.getByText("so this doesn't work", { exact: false });
    await expect.element(dropped).toBeVisible();
    await expect.poll(() => host.received.length, { timeout: 5_000 }).toBe(2);
    await expect.element(dropped).not.toBeInTheDocument();
    expect(gone.query()).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Done" }));
    await userEvent.click(page.getByRole("button", { name: "Close anyway" }));

    host.arrivals.push(false);
    await userEvent.click(page.getByRole("button", { name: "Make a key" }));
    await userEvent.type(page.getByLabelText("What is it for?"), "Build box");
    await userEvent.click(page.getByRole("button", { name: "Make key" }));
    await expect.element(gone).toBeVisible();
  });

  it("shows a teammate's keys without an address or setup lines, and nothing when they have none", async () => {
    setup([
      {
        sessionId: AuthSessionId.make("key-dev"),
        personId: AvalonPersonId.make("dev"),
        label: "Dev's laptop",
        createdAt: "2026-11-15T09:00:00.000Z",
        expiresAt: "2026-12-15T09:00:00.000Z",
        lastUsedAt: null,
      },
    ]);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonTasksKeysSection
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          personId={AvalonPersonId.make("dev")}
          holder="Dev"
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("Dev's laptop")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Remove Dev's laptop" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "How to set it up" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Make a key" })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Remove Dev's laptop" }));
    await userEvent.click(page.getByRole("button", { name: "Remove key" }));
    await expect.element(page.getByText("Coding agent keys")).not.toBeInTheDocument();
  });
});
