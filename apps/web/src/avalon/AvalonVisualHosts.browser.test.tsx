import "~/index.css";

import {
  AVALON_VISUAL_HOSTS,
  AVALON_VISUAL_SEAL,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const seal = vi.hoisted(() => ({ calls: [] as boolean[], fail: false }));

vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const { sealedAtom } = await import("./avalonVisualSeal.testkit");
  // As the server answers: the switch's state is what the last read said, never the tap itself.
  const hosts = Atom.make((get) =>
    AsyncResult.success({
      orgId: AvalonOrgId.make("org-1"),
      hosts: ["tiles.example.com"],
      sealed: get(sealedAtom),
    }),
  );
  return { ...real, avalonClient: { ...real.avalonClient, visualHosts: () => hosts } };
});

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  const { sealedAtom } = await import("./avalonVisualSeal.testkit");
  return {
    useAtomCommand:
      () =>
      async ({ input }: { readonly input: { readonly sealed?: boolean } }) => {
        if (input.sealed === undefined) return AsyncResult.success({});
        seal.calls.push(input.sealed);
        if (seal.fail)
          return AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "unavailable", message: "Busy." })),
          );
        appAtomRegistry.set(sealedAtom, input.sealed);
        return AsyncResult.success({});
      },
  };
});

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonVisualHosts } from "./AvalonVisualHosts";

const SHOTS = import.meta.env.VITE_AVALON_SHOTS as string | undefined;

async function settings() {
  const screen = await render(
    <AppAtomRegistryProvider>
      <div className="mx-auto max-w-2xl bg-background p-4 text-foreground">
        <AvalonVisualHosts
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
        />
      </div>
    </AppAtomRegistryProvider>,
  );
  const fold = screen.container.querySelector<HTMLButtonElement>("button");
  if (fold && !screen.container.querySelector('[role="switch"]')) fold.click();
  await expect.poll(() => screen.container.querySelector('[role="switch"]')).not.toBeNull();
  const toggle = () => screen.container.querySelector<HTMLElement>('[role="switch"]')!;
  return {
    screen,
    toggle,
    flip: async () => {
      toggle().click();
      await expect.poll(() => seal.calls.length).toBeGreaterThan(0);
    },
    text: () => screen.container.textContent ?? "",
  };
}

it("starts open, seals in one flip with the allowed websites shown, and opens again in one flip", async () => {
  seal.calls = [];
  seal.fail = false;
  const view = await settings();
  await using _screen = view.screen;
  expect(view.toggle().getAttribute("aria-checked")).toBe("false");
  expect(view.text()).toContain(AVALON_VISUAL_SEAL.open);
  expect(view.text()).not.toContain(AVALON_VISUAL_HOSTS.title);

  await view.flip();
  expect(seal.calls).toEqual([true]);
  await expect.poll(() => view.toggle().getAttribute("aria-checked")).toBe("true");
  expect(view.text()).toContain(AVALON_VISUAL_SEAL.sealed);
  expect(view.text()).toContain(AVALON_VISUAL_HOSTS.title);
  expect(view.text()).toContain("tiles.example.com");

  seal.calls = [];
  await view.flip();
  expect(seal.calls).toEqual([false]);
  await expect.poll(() => view.toggle().getAttribute("aria-checked")).toBe("false");
  expect(view.text()).toContain(AVALON_VISUAL_SEAL.open);
  expect(view.text()).not.toContain(AVALON_VISUAL_HOSTS.title);
});

it("says so when the change doesn't go through, and leaves the switch as the server has it", async () => {
  seal.calls = [];
  seal.fail = true;
  const view = await settings();
  await using _screen = view.screen;
  await view.flip();
  await expect.poll(() => view.text()).toContain(AVALON_VISUAL_SEAL.failed);
  expect(view.toggle().getAttribute("aria-checked")).toBe("false");
  seal.fail = false;
});

it.runIf(SHOTS !== undefined)(
  "draws the switch both ways, light and dark, wide and narrow",
  async () => {
    seal.calls = [];
    seal.fail = false;
    const view = await settings();
    await using _screen = view.screen;
    // Pictures of where the switch rests, not of it moving there.
    const still = document.createElement("style");
    still.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.append(still);
    for (const width of [1024, 390]) {
      await page.viewport(width, 520);
      for (const dark of [false, true]) {
        document.documentElement.classList.toggle("dark", dark);
        for (const sealed of [false, true]) {
          if (view.toggle().getAttribute("aria-checked") !== String(sealed)) await view.flip();
          await expect.poll(() => view.toggle().getAttribute("aria-checked")).toBe(String(sealed));
          await page.screenshot({
            path: `${SHOTS}/settings-${sealed ? "sealed" : "open"}-${dark ? "dark" : "light"}-${width}.png`,
            element: view.screen.container,
          });
        }
      }
    }
    document.documentElement.classList.remove("dark");
    still.remove();
  },
);
