import { AVALON_INVITE_APP_ROUTE } from "@t3tools/contracts/avalonPeople";
import { expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { render } from "../../test/render";
import {
  HostedPairingRouteSurface,
  PairingRouteSurface,
} from "../components/auth/PairingRouteSurface";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

const SPEND_ROUTE = "/api/auth/browser-session";

function visit(address: string) {
  const before = window.location.href;
  window.history.replaceState(window.history.state, "", address);
  return {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", before),
  };
}

const onPhone = () => vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");

/** A host that names its phone app once told to. */
function pairingHost() {
  const app = Promise.withResolvers<Response>();
  const fetch = window.fetch.bind(window);
  const requests = vi
    .spyOn(window, "fetch")
    .mockImplementation((input, init) =>
      input === AVALON_INVITE_APP_ROUTE ? app.promise : fetch(input, init),
    );
  // The sign-in client keeps the first fetch it saw, so its requests are read from the browser.
  performance.clearResourceTimings();
  return {
    app,
    askedForApp: () => requests.mock.calls.some(([input]) => input === AVALON_INVITE_APP_ROUTE),
    spent: () =>
      performance
        .getEntriesByType("resource")
        .some((entry) => new URL(entry.name).pathname === SPEND_ROUTE),
    [Symbol.dispose]() {
      requests.mockRestore();
      app.resolve(new Response(null, { status: 503 }));
    },
  };
}

const pairingPage = () => (
  <PairingRouteSurface
    auth={{
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["browser-session-cookie"],
      sessionCookieName: "t3_session",
    }}
    onAuthenticated={() => undefined}
  />
);

it("on a phone, offers the app and spends the code only on Continue in the browser", async () => {
  using _link = visit("/pair#token=abc");
  using _phone = onPhone();
  using host = pairingHost();
  await using screen = await render(pairingPage());

  // Held while the host hasn't said whether it has an app.
  await expect.element(screen.getByText("One moment.")).toBeVisible();
  expect(host.askedForApp()).toBe(true);
  expect(host.spent()).toBe(false);

  host.app.resolve(Response.json({ appScheme: "kin", companyName: "North Mill" }));
  const open = screen.getByText("Open in the app");
  await expect
    .element(open)
    .toHaveAttribute(
      "href",
      `https://app.avalonflow.app/kin/join#link=${encodeURIComponent(`${window.location.origin}/pair#token=abc`)}`,
    );
  expectAvalonScreenAccessible();
  open.element().addEventListener("click", (event) => event.preventDefault());
  await open.click();
  await expect.element(screen.getByText(/This link still works/)).toBeVisible();
  expect(host.spent()).toBe(false);
  expect(window.location.hash).toBe("#token=abc");

  await screen.getByRole("button", { name: "Continue in the browser" }).click();
  await vi.waitFor(() => expect(host.spent()).toBe(true));
  expect(window.location.hash).toBe("");
});

it.each([404, 503])(
  "on a phone, signs in in the browser when the host says it has no app (%i)",
  async (status) => {
    using _link = visit("/pair#token=abc");
    using _phone = onPhone();
    using host = pairingHost();
    host.app.resolve(new Response(null, { status }));
    await using _screen = await render(pairingPage());
    await vi.waitFor(() => expect(host.spent()).toBe(true));
  },
);

it.each<[string, (app: PromiseWithResolvers<Response>) => void]>([
  ["fails", (app) => app.resolve(new Response(null, { status: 500 }))],
  ["answers with something else", (app) => app.resolve(new Response("<!doctype html>"))],
  ["can't be reached", (app) => app.reject(new TypeError("Failed to fetch"))],
  ["doesn't answer in time", (app) => app.reject(new DOMException("", "TimeoutError"))],
])("on a phone, keeps the code and offers the choice when the host %s", async (_case, answer) => {
  using _link = visit("/pair#token=abc");
  using _phone = onPhone();
  using host = pairingHost();
  await using screen = await render(pairingPage());
  await vi.waitFor(() => expect(host.askedForApp()).toBe(true));
  answer(host.app);

  await expect
    .element(screen.getByText("Open in the app"))
    .toHaveAttribute(
      "href",
      `https://app.avalonflow.app/kin/join#link=${encodeURIComponent(`${window.location.origin}/pair#token=abc`)}`,
    );
  expect(host.spent()).toBe(false);
  expect(window.location.hash).toBe("#token=abc");

  await screen.getByRole("button", { name: "Continue in the browser" }).click();
  await vi.waitFor(() => expect(host.spent()).toBe(true));
});

it("on a computer, signs in at once and never asks about the app", async () => {
  using _link = visit("/pair#token=abc");
  using host = pairingHost();
  await using _screen = await render(pairingPage());
  await vi.waitFor(() => expect(host.spent()).toBe(true));
  expect(host.askedForApp()).toBe(false);
  expect(window.location.hash).toBe("");
});

it("on the hosted page, a phone goes to the app through the workspace's own page, code unspent", async () => {
  using _link = visit("/pair?host=backend.example.com#token=one-time");
  using _phone = onPhone();
  using host = pairingHost();
  await using screen = await render(<HostedPairingRouteSurface />);
  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  await expect
    .element(screen.getByText("Open in the app"))
    // Not app.avalonflow.app/kin/join: iOS keeps a same-domain link in Safari.
    .toHaveAttribute("href", "https://backend.example.com/pair#token=one-time");
  await expect
    .element(screen.getByRole("button", { name: "Continue in the browser" }))
    .toBeVisible();
  expect(host.spent()).toBe(false);
  expect(window.location.hash).toBe("#token=one-time");
});
