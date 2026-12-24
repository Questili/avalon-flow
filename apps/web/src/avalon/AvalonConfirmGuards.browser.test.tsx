import { makeAvalonDocsHooks } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonDocDetail,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";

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

describe("web destructive AvalonConfirm guards", () => {
  it("refreshes the open doc after marking it private or not private", async () => {
    const sent: Array<{ readonly label: string; readonly input: unknown }> = [];
    const registry = AtomRegistry.make();
    using refresh = vi.spyOn(registry, "refresh").mockImplementation(() => {});
    const allowed = Atom.make(true);
    const { useAvalonDocLabelAction } = makeAvalonDocsHooks(
      {
        ...avalonHookApp,
        avalonClient: {
          ...avalonClient,
          docLabel: { ...avalonClient.docLabel, permissionAtom: () => allowed },
        },
        registry,
        avalonHostConnected: () => true,
        useAtomCommand: ((command: { readonly label: string }) =>
          async ({ input }: { readonly input: unknown }) => {
            sent.push({ label: command.label, input });
            return AsyncResult.success({});
          }) as never,
      },
      {
        useAvalonOpenChat: (() => () => {}) as never,
        useAvalonPagedList: (() => ({})) as never,
        files: {} as never,
      },
    );
    const env = EnvironmentId.make("env_1");
    const orgId = AvalonOrgId.make("org_1");
    const key = AvalonRecordKey.make("D-12");

    function DocLabelHarness(props: { readonly doc: AvalonDocDetail }) {
      const { action, apply } = useAvalonDocLabelAction({ environmentId: env, orgId }, props.doc);
      const [asking, setAsking] = useState(false);
      return (
        <div className="p-6">
          {action === null ? null : (
            <button
              type="button"
              onClick={() => {
                if (action.sensitive) void apply();
                else setAsking(true);
              }}
            >
              {action.label}
            </button>
          )}
          <AvalonConfirm
            ask={
              asking && action !== null && !action.sensitive
                ? { ...action, action: action.label }
                : null
            }
            onConfirm={() => void apply()}
            onClose={() => setAsking(false)}
          />
        </div>
      );
    }

    await using screen = await render(
      <AppAtomRegistryProvider>
        <DocLabelHarness doc={docFixture()} />
      </AppAtomRegistryProvider>,
    );

    await page.getByRole("button", { name: "Mark as private", exact: true }).click();
    await vi.waitFor(() =>
      expect(sent).toEqual([
        { label: "avalon:docs:label", input: { orgId, key, sensitive: true } },
      ]),
    );
    expect(refresh).toHaveBeenCalledWith(
      avalonClient.doc({ environmentId: env, input: { orgId, key } }),
    );

    refresh.mockClear();
    sent.length = 0;
    const earlier = { ...docFixture().version, version: 1 };
    await screen.rerender(
      <AppAtomRegistryProvider>
        <DocLabelHarness doc={docFixture({ sensitive: true, version: earlier })} />
      </AppAtomRegistryProvider>,
    );

    await page.getByRole("button", { name: "Mark as not private", exact: true }).click();
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Mark as not private" })
      .click();

    await vi.waitFor(() =>
      expect(sent).toEqual([
        { label: "avalon:docs:label", input: { orgId, key, sensitive: false } },
      ]),
    );
    expect(refresh).toHaveBeenCalledWith(
      avalonClient.doc({ environmentId: env, input: { orgId, key } }),
    );
    expect(refresh).toHaveBeenCalledWith(
      avalonClient.doc({ environmentId: env, input: { orgId, key, version: 1 } }),
    );
  });
});
