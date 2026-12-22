import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonMemoryView } from "./AvalonMemoryView";

const { host } = vi.hoisted(() => ({
  host: { sent: [] as Array<{ readonly label: string; readonly input: unknown }> },
}));

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonGate: () => null,
}));

// Every send is recorded and answered yes; the forget answer names the item it forgot.
vi.mock(import("../state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: ((command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly itemId?: string } }) => {
        host.sent.push({ label: command.label, input });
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
  it("forgets an item on one tap, with no second ask", async () => {
    host.sent = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonMemoryView environmentId={"env_1" as EnvironmentId} orgId={"org_1" as AvalonOrgId} />
      </AppAtomRegistryProvider>,
    );
    await page.getByRole("button", { name: "Open memory: Invoices go out on the first" }).click();
    await page.getByRole("button", { name: "Forget", exact: true }).click();
    await vi.waitFor(() =>
      expect(host.sent).toEqual([
        { label: "avalon:memory:forget", input: { orgId: "org_1", itemId: "mem_invented" } },
      ]),
    );
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
  });
});
