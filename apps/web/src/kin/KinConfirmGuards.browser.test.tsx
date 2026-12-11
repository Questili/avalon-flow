import type { EnvironmentId, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinClientContact } from "./KinClientTouches";
import { KinTaskLinkRemove } from "./KinTaskRecord";

const { host } = vi.hoisted(() => ({
  host: { sent: [] as Array<{ readonly label: string; readonly input: unknown }> },
}));

vi.mock(import("../state/use-atom-command"), async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: ((command: { readonly label: string }) =>
      async ({ input }: { readonly input: unknown }) => {
        host.sent.push({ label: command.label, input });
        return AsyncResult.success({});
      }) as never,
  };
});

describe("web destructive KinConfirm guards", () => {
  it("confirms before removing a logged client contact", async () => {
    host.sent = [];
    const onChanged = vi.fn();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <div className="p-6">
          <KinClientContact
            environmentId={"env_1" as EnvironmentId}
            orgId={"org_1" as KinOrgId}
            clientKey={"client-1" as KinRecordKey}
            touches={[
              {
                id: "touch_1",
                title: "Call with Maya",
                when: "Today",
                note: "Reviewed Q4 scope and delivery dates",
                removable: true,
              },
            ]}
            lastContact="Today"
            canChange
            onChanged={onChanged}
          />
        </div>
      </AppAtomRegistryProvider>,
    );

    await page.getByRole("button", { name: /Last contact/i }).click();
    await page.getByRole("button", { name: "Remove: Call with Maya, Today" }).click();

    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText("Remove this logged contact?")).toBeVisible();
    await expect.element(page.getByText("Call with Maya, Today")).toBeVisible();
    expect(host.sent).toEqual([]);

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(host.sent).toEqual([]);

    await page.getByRole("button", { name: "Remove: Call with Maya, Today" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();

    await vi.waitFor(() =>
      expect(host.sent).toEqual([
        { label: "kin:work:touch:remove", input: { orgId: "org_1", touchId: "touch_1" } },
      ]),
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("confirms before removing a task link", async () => {
    host.sent = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <div className="flex items-center gap-2 p-6">
          <a href="https://example.com/spec" className="text-sm underline">
            Design spec
          </a>
          <KinTaskLinkRemove
            environmentId={"env_1" as EnvironmentId}
            orgId={"org_1" as KinOrgId}
            itemKey={"task-1" as KinRecordKey}
            url="https://example.com/spec"
            label="Design spec"
          />
        </div>
      </AppAtomRegistryProvider>,
    );

    await page.getByRole("button", { name: "Remove the link Design spec" }).click();

    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText("Remove this link?")).toBeVisible();
    await expect.element(page.getByRole("alertdialog").getByText("Design spec")).toBeVisible();
    expect(host.sent).toEqual([]);

    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(host.sent).toEqual([]);

    await page.getByRole("button", { name: "Remove the link Design spec" }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).click();

    await vi.waitFor(() =>
      expect(host.sent).toEqual([
        {
          label: "kin:work:linkRemove",
          input: { orgId: "org_1", key: "task-1", url: "https://example.com/spec" },
        },
      ]),
    );
  });
});
