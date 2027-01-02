import { lazyRouteComponent } from "@tanstack/react-router";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ComponentType } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the socket is the only fake layer; the app opens its own.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const openScheduled = (component: ComponentType) =>
  openApp("/avalon/env-ambermill/org-ambermill/scheduled", (router) => {
    router.routesById["/_chat/avalon/$environmentId/$orgId/scheduled"].options.component =
      component as never;
  });
const failed = page.getByText(/^This page couldn’t open\./);
const sidebar = page.getByRole("button", { name: "Toggle main sidebar" });
const tryAgain = page.getByRole("button", { name: "Try again" });

it("keeps the app around one page that breaks while drawing, and Try again draws it", async () => {
  let breaks = true;
  using _environment = installFakeEnvironment([]);
  await using app = await openScheduled(() => {
    if (breaks) throw new TypeError("undefined is not a function");
    return <p>Invented schedule</p>;
  });
  await expect.element(failed).toBeVisible();
  await expect.element(page.getByRole("heading", { name: /couldn’t open/ })).toBeVisible();
  await expect.element(sidebar).toBeVisible();
  expect(page.getByText("undefined is not a function").elements()).toHaveLength(0);

  await app.router.navigate({ to: "/avalon" });
  await expect.element(failed).not.toBeInTheDocument();
  app.router.history.back();
  await expect.element(failed).toBeVisible();

  breaks = false;
  await tryAgain.click();
  await expect.element(page.getByText("Invented schedule")).toBeVisible();
  expect(document.activeElement?.id).toBe("avalon-main");
});

it("keeps what other pages hold when Try again gets no answer, as offline", async () => {
  using _environment = installFakeEnvironment([]);
  const answer = { agents: [] };
  using _answer = answerRpc("avalon.levels.get", () => Effect.succeed(answer));
  await using _app = await openScheduled(() => {
    throw new TypeError("undefined is not a function");
  });
  await expect.element(failed).toBeVisible();
  const other = avalonClient.levels({
    environmentId: ENVIRONMENT_ID,
    input: {
      orgId: AvalonOrgId.make("org-ambermill"),
      agentId: AvalonAgentId.make("agent-finance"),
    },
  });
  await executeAtomQuery(appAtomRegistry, other);

  using _silence = answerRpc("avalon.levels.get", () => Effect.never);
  await tryAgain.click();
  expect(Option.isSome(AsyncResult.value(appAtomRegistry.get(other)))).toBe(true);
});

/** Opens a page whose code never arrives; `answers` is what asking for the app gets. */
async function openMissingCode(answers: () => Promise<Response>) {
  const environment = installFakeEnvironment([]);
  const fetch = globalThis.fetch;
  const probe = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) =>
      String(input).endsWith("/favicon-16x16.png") ? answers() : fetch(input, init),
    );
  // As a build fetches a page's code: Vite tells the page before the import fails.
  const app = await openScheduled(
    lazyRouteComponent(async () => {
      const payload = new TypeError("Failed to fetch dynamically imported module: /invented.js");
      window.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload }));
      throw payload;
    }) as never,
  );
  return {
    async [Symbol.asyncDispose]() {
      await app[Symbol.asyncDispose]();
      probe.mockRestore();
      environment[Symbol.dispose]();
      window.sessionStorage.clear();
    },
  };
}
const noRoute = () => Promise.reject(new TypeError("No route"));
const reloadApp = page.getByRole("button", { name: "Reload app" });
const checkConnection = page.getByText(/^Check your connection to the server/);

// Any other reload in these fails the file: the runner reports its page was reloaded.
it("says so in the page's place when its code doesn't arrive, and never reloads without the app", async () => {
  await using _app = await openMissingCode(noRoute);
  await expect.element(failed).toBeVisible();
  await expect.element(sidebar).toBeVisible();
  expect(page.getByText("invented.js").elements()).toHaveLength(0);
  await tryAgain.dblClick();
  await expect.element(checkConnection).toBeVisible();
  await tryAgain.click();
  await expect.element(checkConnection).toBeVisible();
  await expect.element(failed).toBeVisible();
});

it("lets Reload app insist, only after the app gave no answer", async () => {
  await using _app = await openMissingCode(noRoute);
  // The browser says so before it reloads, and takes no for an answer.
  const reloads = vi.fn((event: Event) => event.preventDefault());
  using cleanup = new DisposableStack();
  window.navigation.addEventListener("navigate", reloads);
  cleanup.defer(() => window.navigation.removeEventListener("navigate", reloads));

  await reloadApp.click();
  await expect.element(checkConnection).toBeVisible();
  expect(reloads).not.toHaveBeenCalled();
  await reloadApp.click();
  await vi.waitFor(() => expect(reloads).toHaveBeenCalledOnce());
  expect(reloads.mock.calls[0]?.[0]).toMatchObject({ navigationType: "reload" });
});

it("shows a press as busy, and keeps what the person types elsewhere when the app answers", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  let answer: () => Promise<Response> = noRoute;
  await using _app = await openMissingCode(() => answer());
  await expect.element(failed).toBeVisible();
  const late = Promise.withResolvers<Response>();
  answer = () => late.promise;
  await tryAgain.click();
  await expect.element(tryAgain).toHaveAttribute("aria-busy", "true");
  await expect.element(reloadApp).toHaveAttribute("aria-disabled", "true");

  await userEvent.keyboard("{Control>}k{/Control}");
  const words = page.getByRole("dialog").getByRole("combobox");
  await words.fill("Invented words");
  late.resolve(new Response(null, { headers: { "content-type": "image/png" } }));
  await vi.waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  await expect.element(words).toHaveValue("Invented words");
});
