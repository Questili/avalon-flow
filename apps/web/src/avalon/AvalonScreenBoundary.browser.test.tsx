import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { installFakeEnvironment } from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";

it("keeps the app around one page that breaks while drawing, and Try again draws it", async () => {
  let breaks = true;
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/avalon/env-ambermill/org-ambermill/scheduled", (router) => {
    router.routesById["/_chat/avalon/$environmentId/$orgId/scheduled"].options.component = () => {
      if (breaks) throw new TypeError("undefined is not a function");
      return <p>Invented schedule</p>;
    };
  });
  await expect.element(page.getByText(/This page couldn’t open\./)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Toggle main sidebar" })).toBeVisible();
  expect(page.getByText("undefined is not a function").elements()).toHaveLength(0);

  await app.router.navigate({ to: "/avalon" });
  await expect.element(page.getByText(/This page couldn’t open\./)).not.toBeInTheDocument();
  app.router.history.back();
  await expect.element(page.getByText(/This page couldn’t open\./)).toBeVisible();

  breaks = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.element(page.getByText("Invented schedule")).toBeVisible();
});
