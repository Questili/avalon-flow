import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonRecordOpen } from "./AvalonRecordOpen";

it("keeps a record's link while the app isn't connected yet, and doesn't fall back to home", async () => {
  const link = "/avalon/env-ambermill/org-ambermill/record/W-12";
  const root = createRootRoute({ component: Outlet });
  const at = (path: string, component: () => React.ReactNode) =>
    createRoute({ getParentRoute: () => root, path, component } as never);
  const router = createRouter({
    routeTree: root.addChildren([
      at("/avalon/$environmentId/$orgId/record/$record", () => (
        <AvalonRecordOpen
          environmentId={EnvironmentId.make("env-ambermill")}
          orgId={AvalonOrgId.make("org-ambermill")}
          record="W-12"
        />
      )),
      at("/avalon/$environmentId/$orgId", () => <p>Home</p>),
    ]),
    history: createMemoryHistory({ initialEntries: [link] }),
  });
  await using screen = await render(
    <AppAtomRegistryProvider>
      <RouterProvider router={router as never} />
    </AppAtomRegistryProvider>,
    { router: false },
  );
  // The words come only once it has waited a moment, so it asked by then and got no answer.
  await expect.element(screen.getByText("Loading…")).toBeVisible();
  expect(router.state.location.pathname).toBe(link);
  expect(screen.getByText("Home", { exact: true }).elements()).toHaveLength(0);
});
