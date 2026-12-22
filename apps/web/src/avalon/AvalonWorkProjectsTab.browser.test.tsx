import {
  EnvironmentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonProjectRow,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({ projects: [] as Array<unknown>, reads: [] as Array<unknown[]> }));

vi.mock(import("./useAvalonWork"), async (importOriginal) => {
  const { AVALON_PROJECTS_DEFAULT_FILTER } =
    await import("@t3tools/client-runtime/avalon/avalonWorkClients");
  return {
    ...(await importOriginal()),
    useAvalonProjectsList: ((...args: unknown[]) => {
      state.reads.push(args);
      return {
        state: {
          filter: AVALON_PROJECTS_DEFAULT_FILTER,
          records: state.projects,
          total: state.projects.length,
          more: false,
          seq: 1,
          loading: false,
          failed: null,
          refreshing: false,
          loadingMore: false,
          moreFailed: false,
          stale: false,
        },
        list: { setFilter: () => {}, refresh: () => {}, loadMore: async () => {} },
      };
    }) as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonWorkProjectsTab } from "./AvalonWorkClients";

const meera = AvalonPersonId.make("meera");
const project = (key: string, name: string, party: readonly [string, string] | null) =>
  ({
    recordId: AvalonRecordId.make(`r-${key}`),
    key: AvalonRecordKey.make(key),
    name,
    party:
      party === null
        ? null
        : {
            recordId: AvalonRecordId.make(`r-${party[0]}`),
            key: AvalonRecordKey.make(party[0]),
            title: party[1],
          },
    owner: { _tag: "person", personId: meera },
    state: "open",
    targetAt: null,
    targetAllDay: true,
    open: 6,
    late: 0,
    health: "on_track",
    sensitive: false,
    sensitiveInherited: false,
    rev: 1,
  }) satisfies AvalonProjectRow;

function setup(projects: ReadonlyArray<AvalonProjectRow>) {
  state.projects = [...projects];
  state.reads = [];
}

const directory = {
  names: { people: new Map([[meera, "Meera"]]), agents: new Map(), me: null, zone: null },
} as never;

describe("the Projects tab", () => {
  it("lists projects under their client, then those not for a client, and a row opens its project", async () => {
    setup([
      project("P-1", "Shopfront refresh", ["C-1", "Pinecrest"]),
      project("P-2", "Stock audit", ["C-2", "Ambermill Foods"]),
      {
        ...project("P-3", "Office move", null),
        health: "at_risk",
        risk: { kind: "late", key: "W-1" },
      },
    ]);
    const onOpenProject = vi.fn();
    const onOpenTask = vi.fn();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkProjectsTab
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          live={{ seq: 1, lists: {}, unnamed: 0, unlisted: 0 } as never}
          stale={false}
          directory={
            {
              names: {
                people: new Map([[meera, "Meera"]]),
                agents: new Map(),
                me: null,
                zone: null,
              },
            } as never
          }
          onOpenClient={() => {}}
          onOpenProject={onOpenProject}
          onOpenTask={onOpenTask}
          onAdd={null}
        />
      </AppAtomRegistryProvider>,
    );
    const headings = page.getByRole("heading", { level: 2 });
    await expect.element(headings.nth(2)).toHaveTextContent("Not for a client");
    expect(headings.elements().map((heading) => heading.textContent)).toEqual([
      "Ambermill Foods",
      "Pinecrest",
      "Not for a client",
    ]);
    await expect.element(page.getByText("Meera · 6 open").first()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Task W-1 is late" }));
    expect(onOpenTask).toHaveBeenCalledWith("W-1");
    expect(onOpenProject).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: /^Office move/ }));
    expect(onOpenProject).toHaveBeenCalledWith("P-3");
  });

  it("keeps a long heading inside the list", async () => {
    const long = `Invented ${"Hospitality ".repeat(12)}Limited`;
    setup([project("P-1", "Launch site", ["C-1", long])]);
    await page.viewport(390, 800);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkProjectsTab
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          live={{ seq: 1, lists: {}, unnamed: 0, unlisted: 0 } as never}
          stale={false}
          directory={directory}
          onOpenClient={() => {}}
          onOpenProject={() => {}}
          onOpenTask={() => {}}
          onAdd={null}
        />
      </AppAtomRegistryProvider>,
    );
    const heading = page.getByRole("button", { name: long });
    await expect.element(heading).toBeVisible();
    expect(heading.element().getBoundingClientRect().right).toBeLessThanOrEqual(390);
  });

  it("reads a project-only member's projects without Clients, opening no client and telling no contact", async () => {
    setup([
      {
        ...project("P-1", "Shopfront refresh", ["C-1", "Pinecrest"]),
        health: "at_risk",
        risk: { kind: "contact", key: "C-1", lastContactAt: null },
      },
    ]);
    const onOpenClient = vi.fn();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonWorkProjectsTab
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          live={{ seq: 1, lists: {}, unnamed: 0, unlisted: 0 } as never}
          stale={false}
          directory={directory}
          party={{ key: AvalonRecordKey.make("C-1"), title: "Pinecrest" }}
          projectOnly
          onOpenClient={onOpenClient}
          onOpenProject={() => {}}
          onOpenTask={() => {}}
          onAdd={null}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("heading", { level: 2 })).toHaveTextContent("Pinecrest");
    expect(state.reads.at(-1)?.slice(4)).toEqual([null, true]);
    expect(page.getByRole("button", { name: "Pinecrest" }).elements()).toHaveLength(0);
    expect(page.getByText("No personal contact logged.").elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: /^Shopfront refresh/ }));
    expect(onOpenClient).not.toHaveBeenCalled();
  });
});
