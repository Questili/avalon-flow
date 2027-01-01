import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordId, AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { ToastProvider } from "../components/ui/toast";
import { AvalonConfirm } from "./AvalonConfirm";
import { useAvalonDocOpening } from "./AvalonWiderDialog";

const { host } = vi.hoisted(() => ({
  host: {
    sent: [] as Array<{ readonly label: string; readonly input: unknown }>,
    answer: (_input: Record<string, unknown>): unknown => ({}),
  },
}));

vi.mock(import("./useAvalonDocs"), async (importOriginal) => {
  const { AsyncResult } = await import("effect/reactivity");
  const { makeAvalonDocsHooks } =
    await import("@t3tools/client-runtime/avalon/react/avalonDocsHooks");
  const { avalonHookApp } = await import("./avalonHookApp");
  const { avalonFiles } = await import("./useAvalonFiles");
  return {
    ...(await importOriginal()),
    ...makeAvalonDocsHooks(
      {
        ...avalonHookApp,
        avalonHostConnected: () => true,
        useAtomCommand: ((command: { readonly label: string }) =>
          async ({ input }: { readonly input: Record<string, unknown> }) => {
            host.sent.push({ label: command.label, input });
            return AsyncResult.success(host.answer(input));
          }) as never,
      },
      {
        useAvalonOpenChat: (() => {}) as never,
        useAvalonPagedList: (() => {}) as never,
        files: avalonFiles,
      },
    ),
  };
});

function docFixture(patch: Partial<AvalonDocDetail> = {}): AvalonDocDetail {
  const by = { _tag: "person", personId: AvalonPersonId.make("p_1") } as const;
  const version: AvalonDocDetail["version"] = {
    version: 2,
    at: "2026-12-10T10:00:00.000Z",
    kind: "edited",
    title: "Plain note",
    summary: "Edited note",
    baseVersion: 1,
    restoredFrom: null,
    operations: [],
    chars: 9,
    provenance: {
      by,
      via: "owner",
      wakeupId: null,
      chatId: null,
      answered: null,
      audience: null,
    },
  };
  return {
    recordId: AvalonRecordId.make("rec_1"),
    key: AvalonRecordKey.make("D-12"),
    title: "Plain note",
    owner: by,
    kind: "notes",
    sensitive: false,
    archived: false,
    bodyKind: "markdown",
    latest: version,
    version,
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-10T10:00:00.000Z",
    rev: 1,
    body: "Body text",
    outline: [],
    links: [],
    seq: 1,
    editable: true,
    ...patch,
  };
}

describe("a doc opened from its page", () => {
  it("asks who would see it as Files does, sends that plan, and offers Undo", async () => {
    const plan = "fp-1";
    host.answer = (input) =>
      "batchId" in input
        ? { _tag: "changed", batchId: "fb-2", items: [] }
        : "plan" in input || input.sensitive === true
          ? { ...docFixture(), ...(input.sensitive === true ? {} : { batchId: "fb-1" }) }
          : {
              ...docFixture({ sensitive: true }),
              wider: {
                _tag: "wider",
                gains: [{ name: "Tara" }],
                priced: true,
                historyKept: true,
                planId: plan,
              },
            };
    const env = EnvironmentId.make("env_1");
    const orgId = AvalonOrgId.make("org_1");
    const key = AvalonRecordKey.make("D-12");
    function Harness(props: { readonly sensitive: boolean }) {
      const opening = useAvalonDocOpening({ environmentId: env, orgId }, docFixture());
      return (
        <div className="p-6">
          <button type="button" onClick={() => opening.change({ sensitive: props.sensitive })}>
            Change
          </button>
          {opening.dialog}
        </div>
      );
    }
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <Harness sensitive />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    const change = page.getByRole("button", { name: "Change", exact: true });
    // Closing it asks nothing.
    await change.click();
    await expect.poll(() => host.sent).toHaveLength(1);
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();

    await screen.rerender(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <Harness sensitive={false} />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    await change.click();
    const dialog = page.getByRole("alertdialog");
    await expect
      .element(
        dialog.getByText(
          "Tara would be able to open it there. It has prices, so only people with Money can. Earlier versions stay private.",
        ),
      )
      .toBeVisible();
    await dialog.getByRole("button", { name: "Let them see it" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect
      .poll(() => host.sent)
      .toEqual([
        { label: "avalon:docs:label", input: { orgId, key, asks: true, sensitive: true } },
        { label: "avalon:docs:label", input: { orgId, key, asks: true, sensitive: false } },
        { label: "avalon:docs:label", input: { orgId, key, asks: true, plan, sensitive: false } },
        { label: "avalon:files:undo", input: { orgId, batchId: "fb-1" } },
      ]);
  });
});

describe("a question that opens where its button was", () => {
  it("isn't answered by the second press of a double press", async () => {
    const onConfirm = vi.fn();
    await using _screen = await render(
      <AvalonConfirm
        ask={{ title: "Feb 5 hasn't come yet.", detail: "Use this day anyway?", action: "Issue" }}
        settles
        onConfirm={onConfirm}
        onClose={() => {}}
      />,
    );
    const yes = page.getByRole("alertdialog").getByRole("button", { name: "Issue" });
    await expect.element(yes).toBeVisible();
    const press = (at: number) => {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 });
      Object.defineProperty(click, "timeStamp", { value: at });
      yes.element().dispatchEvent(click);
    };
    // As early as it gets: before the question was there.
    press(1);
    expect(onConfirm).not.toHaveBeenCalled();
    // Long after it opened.
    press(1e12);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
