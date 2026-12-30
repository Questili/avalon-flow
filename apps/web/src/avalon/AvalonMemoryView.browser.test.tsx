import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonMemoryView } from "./AvalonMemoryView";

const { host } = vi.hoisted(() => ({
  host: { denied: false, sent: [] as Array<{ readonly label: string; readonly input: unknown }> },
}));

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonGate: () => null,
}));

// Every send is recorded; the forget answer names the item it forgot.
vi.mock(import("../state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  return {
    useAtomCommand: ((command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly itemId?: string } }) => {
        host.sent.push({ label: command.label, input });
        if (host.denied && command.label === "avalon:memory:read")
          return AsyncResult.failure(
            Cause.fail(
              new AvalonChatError({
                reason: "invalid_state",
                message: "This item may contain a secret.",
              }),
            ),
          );
        if (command.label === "avalon:memory:read")
          return AsyncResult.success({
            items: [
              {
                itemId: "mem_invented",
                version: "words-1",
                fullText: "The final sentence after the preview.",
              },
            ],
          });
        return AsyncResult.success({ itemId: input.itemId });
      }) as never,
  };
});

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const item = {
    itemId: "mem_invented",
    kind: "claim",
    title: "Invoices go out on the first",
    visibility: "only_owner",
    from: null,
    version: "words-1",
  };
  const remembered = A.make(() => R.success({ items: [item] })).pipe(A.keepAlive);
  const forgotten = A.make(() => R.success({ items: [] })).pipe(A.keepAlive);
  const people = A.make(() => R.success({ people: [] }));
  const leads = A.make(() => R.success({ leads: [] }));
  const allowed = A.make(() => true);
  const client = real.avalonClient;
  return {
    ...real,
    avalonClient: {
      ...client,
      memory: ((target: { readonly input: { readonly forgotten?: boolean } }) =>
        target.input.forgotten === true ? forgotten : remembered) as never,
      people: (() => people) as never,
      leads: (() => leads) as never,
      memorySetTeamMemory: { ...client.memorySetTeamMemory, permissionAtom: () => allowed },
    },
  };
});

describe("Settings → Memory", () => {
  it("shows the host refusal and only allows sharing after a successful retry", async () => {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMemoryView environmentId={"env_1" as EnvironmentId} orgId={"org_1" as AvalonOrgId} />
      </AppAtomRegistryProvider>,
    );
    host.denied = true;
    try {
      await page.getByRole("button", { name: "Open memory: Invoices go out on the first" }).click();
      await expect.element(page.getByText("This item may contain a secret.")).toBeVisible();
      expect(page.getByRole("button", { name: "Select for sharing" }).elements()).toHaveLength(0);
      await expect
        .element(page.getByRole("button", { name: "Let the team know", exact: true }))
        .toBeDisabled();
    } finally {
      host.denied = false;
    }
    await page.getByRole("button", { name: "Retry full text" }).click();
    await expect.element(page.getByRole("button", { name: "Select for sharing" })).toBeVisible();
  });
  it("forgets an item on one tap, with no second ask", async () => {
    host.sent = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMemoryView environmentId={"env_1" as EnvironmentId} orgId={"org_1" as AvalonOrgId} />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: "Open memory: Invoices go out on the first" }).click();
    await expect.element(page.getByText("The final sentence after the preview.")).toBeVisible();
    await page.getByRole("button", { name: "Forget", exact: true }).click();
    await vi.waitFor(() =>
      expect(host.sent).toEqual([
        {
          label: "avalon:memory:read",
          input: { orgId: "org_1", inspect: { itemId: "mem_invented", version: "words-1" } },
        },
        { label: "avalon:memory:forget", input: { orgId: "org_1", itemId: "mem_invented" } },
      ]),
    );
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
  });
});
