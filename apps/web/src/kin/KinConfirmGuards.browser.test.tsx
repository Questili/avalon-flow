import { makeKinDocsHooks } from "@t3tools/client-runtime/kin/react/kinDocsHooks";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type KinDocDetail,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinConfirm } from "./KinConfirm";
import { kinClient } from "./kinClient";
import { kinHookApp } from "./kinHookApp";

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

function docFixture(patch: Partial<KinDocDetail> = {}): KinDocDetail {
  const by = { _tag: "person", personId: KinPersonId.make("p_1") } as const;
  const version: KinDocDetail["version"] = {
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
    recordId: KinRecordId.make("rec_1"),
    key: KinRecordKey.make("D-12"),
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

describe("web destructive KinConfirm guards", () => {
  it("refreshes the open doc after marking it private or not private", async () => {
    const sent: Array<{ readonly label: string; readonly input: unknown }> = [];
    const registry = AtomRegistry.make();
    using refresh = vi.spyOn(registry, "refresh").mockImplementation(() => {});
    const allowed = Atom.make(true);
    const { useKinDocLabelAction } = makeKinDocsHooks(
      {
        ...kinHookApp,
        kinClient: {
          ...kinClient,
          docLabel: { ...kinClient.docLabel, permissionAtom: () => allowed },
        },
        registry,
        kinHostConnected: () => true,
        useAtomCommand: ((command: { readonly label: string }) =>
          async ({ input }: { readonly input: unknown }) => {
            sent.push({ label: command.label, input });
            return AsyncResult.success({});
          }) as never,
      },
      {
        useKinOpenChat: (() => () => {}) as never,
        useKinPagedList: (() => ({})) as never,
        files: {} as never,
      },
    );
    const env = EnvironmentId.make("env_1");
    const orgId = KinOrgId.make("org_1");
    const key = KinRecordKey.make("D-12");

    function DocLabelHarness(props: { readonly doc: KinDocDetail }) {
      const { action, apply } = useKinDocLabelAction({ environmentId: env, orgId }, props.doc);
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
          <KinConfirm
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
      expect(sent).toEqual([{ label: "kin:docs:label", input: { orgId, key, sensitive: true } }]),
    );
    expect(refresh).toHaveBeenCalledWith(
      kinClient.doc({ environmentId: env, input: { orgId, key } }),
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
      expect(sent).toEqual([{ label: "kin:docs:label", input: { orgId, key, sensitive: false } }]),
    );
    expect(refresh).toHaveBeenCalledWith(
      kinClient.doc({ environmentId: env, input: { orgId, key } }),
    );
    expect(refresh).toHaveBeenCalledWith(
      kinClient.doc({ environmentId: env, input: { orgId, key, version: 1 } }),
    );
  });
});
