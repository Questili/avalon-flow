import "~/index.css";

import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KIN_SETTLE_MS } from "@t3tools/client-runtime/kin/react/kinSettled";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const host = vi.hoisted(() => ({ allowed: [] as string[] }));

vi.mock("../assets/longLivedAssetUrls", () => ({
  useLongLivedAssetUrl: () => ({ _tag: "Success", url: "about:blank" }),
}));
vi.mock("../assets/assetUrls", () => ({ useAssetUrlRefresh: () => async () => null }));

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      () =>
      async ({ input }: { readonly input: { readonly host: string } }) => {
        host.allowed.push(input.host);
        return AsyncResult.success({});
      },
  };
});

vi.mock("./kinClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./kinClient")>();
  const { Atom } = await import("effect/reactivity");
  const owner = Atom.make(true);
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      visualHostAllow: { ...real.kinClient.visualHostAllow, permissionAtom: () => owner },
    },
  };
});

import { act, fakeTimers, render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinVisual } from "./KinVisual";

async function visual() {
  const screen = await render(
    <AppAtomRegistryProvider>
      <KinVisual
        environmentId={EnvironmentId.make("env-1")}
        orgId={KinOrgId.make("org-1")}
        visual={{ attachmentId: "visual-host-ask", title: "Sales by region", height: 400 }}
      />
    </AppAtomRegistryProvider>,
  );
  await expect.poll(() => screen.container.querySelector("iframe")).not.toBeNull();
  host.allowed = [];
  const frame = () => screen.container.querySelector("iframe")!;
  // What the page posts up, forged here as a hostile page can forge it.
  const post = (data: Record<string, unknown>) =>
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kinVisual: true, ...data },
          source: frame().contentWindow,
        }),
      ),
    );
  const allow = () =>
    [...screen.container.querySelectorAll("button")].find(
      (each) => each.textContent === KIN_CARD_COPY.visualAllowAll,
    )!;
  return {
    screen,
    // Installed once the frame is up: the visual's own load runs on real time.
    timers: () => fakeTimers(),
    post,
    allow,
    frameHeight: () => frame().parentElement!.style.height,
    tap: () => act(() => allow().click()),
    wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
  };
}

it("takes no tap on Allow in the first moment after the page raises the ask", async () => {
  const view = await visual();
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "blocked", host: "tiles.example.com" });
  expect(view.allow().disabled).toBe(true);
  await view.tap();
  await view.wait(KIN_SETTLE_MS - 1);
  await view.tap();
  expect(host.allowed).toEqual([]);
  await view.wait(1);
  expect(view.allow().disabled).toBe(false);
  await view.tap();
  expect(host.allowed).toEqual(["tiles.example.com"]);
});

it("keeps the frame's height while the ask shows, so the page can't slide Allow under a tap", async () => {
  const view = await visual();
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "height", height: 600 });
  expect(view.frameHeight()).toBe("600px");
  await view.post({ type: "blocked", host: "tiles.example.com" });
  await view.wait(KIN_SETTLE_MS);
  await view.post({ type: "height", height: 80 });
  expect(view.frameHeight()).toBe("600px");
  expect(view.allow().disabled).toBe(false);
  await view.tap();
  expect(host.allowed).toEqual(["tiles.example.com"]);
});

it("a second ask after the first is answered waits again before a tap counts", async () => {
  const view = await visual();
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "blocked", host: "tiles.example.com" });
  await view.wait(KIN_SETTLE_MS);
  await view.tap();
  expect(host.allowed).toEqual(["tiles.example.com"]);
  expect(view.screen.container.textContent).not.toContain("tiles.example.com");
  await view.post({ type: "blocked", host: "cdn.example.net" });
  expect(view.screen.container.textContent).toContain("cdn.example.net");
  expect(view.allow().disabled).toBe(true);
  await view.tap();
  expect(host.allowed).toEqual(["tiles.example.com"]);
});
