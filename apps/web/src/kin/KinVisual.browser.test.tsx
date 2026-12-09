import "~/index.css";

import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KIN_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { KIN_SETTLE_MS } from "@t3tools/client-runtime/kin/react/kinSettled";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  allowed: [] as string[],
  sealed: true,
  tapped: [] as string[],
  stillWaits: false,
}));

vi.mock("../assets/longLivedAssetUrls", () => ({
  useLongLivedAssetUrl: () => ({ _tag: "Success", url: "about:blank" }),
}));
vi.mock("../assets/assetUrls", () => ({ useAssetUrlRefresh: () => async () => null }));

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      () =>
      async ({
        input,
      }: {
        readonly input: { readonly host?: string; readonly attachmentId?: string };
      }) => {
        if (input.attachmentId !== undefined) {
          host.tapped.push(input.attachmentId);
          return AsyncResult.success({ attachmentId: input.attachmentId, waits: host.stillWaits });
        }
        host.allowed.push(input.host!);
        return AsyncResult.success({});
      },
  };
});

vi.mock("./kinClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./kinClient")>();
  const { Atom } = await import("effect/reactivity");
  const { AsyncResult } = await import("effect/reactivity");
  const owner = Atom.make(true);
  const seal = (sealed: boolean) =>
    Atom.make(AsyncResult.success({ orgId: "org-1", hosts: [], sealed }));
  const sealed = seal(true);
  const open = seal(false);
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      visualHosts: () => (host.sealed ? sealed : open),
      visualHostAllow: { ...real.kinClient.visualHostAllow, permissionAtom: () => owner },
    },
  };
});

import { act, fakeTimers, render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinVisual } from "./KinVisual";

interface Shown {
  readonly attachmentId: string;
  readonly height: number;
}

const ONE: ReadonlyArray<Shown> = [{ attachmentId: "visual-host-ask", height: 400 }];

function visuals(shown: ReadonlyArray<Shown>) {
  return (
    <AppAtomRegistryProvider>
      {shown.map(({ attachmentId, height }) => (
        <KinVisual
          key={attachmentId}
          environmentId={EnvironmentId.make("env-1")}
          orgId={KinOrgId.make("org-1")}
          visual={{ attachmentId, title: "Sales by region", height }}
        />
      ))}
    </AppAtomRegistryProvider>
  );
}

async function visual(shown: ReadonlyArray<Shown> = ONE, sealed = true) {
  host.sealed = sealed;
  const screen = await render(visuals(shown));
  await expect.poll(() => screen.container.querySelectorAll("iframe").length).toBe(shown.length);
  host.allowed = [];
  host.tapped = [];
  host.stillWaits = false;
  const frame = (index: number) => screen.container.querySelectorAll("iframe")[index]!;
  // What a page posts up, forged here as a hostile page can forge it.
  const post = (data: Record<string, unknown>, index = 0) =>
    act(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { kinVisual: true, ...data },
          source: frame(index).contentWindow,
        }),
      ),
    );
  const allow = () =>
    [...screen.container.querySelectorAll("button")].find(
      (each) => each.textContent === KIN_CARD_COPY.visualAllowAll,
    )!;
  return {
    screen,
    // Installed once the frames are up: the visuals' own load runs on real time.
    timers: () => fakeTimers(),
    post,
    allow,
    frameHeight: (index = 0) => frame(index).parentElement!.style.height,
    show: (next: ReadonlyArray<Shown>) => screen.rerender(visuals(next)),
    tap: () => act(() => allow().click()),
    wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
  };
}

// Each test its own ids: the app remembers a visual's measured height across mounts.
const two = (test: string): ReadonlyArray<Shown> => [
  { attachmentId: `${test}-upper`, height: 700 },
  { attachmentId: `${test}-lower`, height: 80 },
];

it("loads what an open visual asks for with no ask at all: nothing to allow, nothing to tap", async () => {
  const view = await visual(ONE, false);
  await using _screen = view.screen;
  await view.post({ type: "blocked", host: "tiles.example.com" });
  expect(view.screen.container.textContent).not.toContain("tiles.example.com");
  expect(view.allow()).toBeUndefined();
});

it("lets every other visual size itself while a sealed visual's ask waits unanswered", async () => {
  const view = await visual(two("unfrozen"));
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "height", height: 700 }, 0);
  await view.post({ type: "blocked", host: "evil.example" }, 1);
  await view.wait(KIN_SETTLE_MS);
  expect(view.allow().disabled).toBe(false);
  await view.post({ type: "height", height: 300 }, 0);
  expect(view.frameHeight(0)).toBe("300px");
  // That visual sits above the ask and moved it, so the ask waits again before a tap counts.
  expect(view.allow().disabled).toBe(true);
  await view.wait(KIN_SETTLE_MS);
  expect(view.allow().disabled).toBe(false);
});

it("keeps the ask armed when a visual below it moves, since its own row did not", async () => {
  const shown = two("below");
  const view = await visual(shown);
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "blocked", host: "evil.example" }, 0);
  await view.wait(KIN_SETTLE_MS);
  expect(view.allow().disabled).toBe(false);
  await view.post({ type: "height", height: 500 }, 1);
  expect(view.frameHeight(1)).toBe("500px");
  await view.show([shown[0]!]);
  expect(view.allow().disabled).toBe(false);
  await view.tap();
  expect(host.allowed).toEqual(["evil.example"]);
});

it("takes no tap when a visual above moves anyway, until the row has sat still again", async () => {
  const shown = two("forced");
  const view = await visual(shown);
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "blocked", host: "evil.example" }, 1);
  await view.wait(KIN_SETTLE_MS);
  expect(view.allow().disabled).toBe(false);
  // The upper visual never measured itself, so a new card height still reaches its frame.
  await view.show([{ ...shown[0]!, height: 120 }, shown[1]!]);
  expect(view.frameHeight(0)).toBe("120px");
  expect(view.allow().disabled).toBe(true);
  await view.tap();
  expect(host.allowed).toEqual([]);
  await view.wait(KIN_SETTLE_MS);
  await view.tap();
  expect(host.allowed).toEqual(["evil.example"]);
});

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

const SHOTS = import.meta.env.VITE_KIN_SHOTS as string | undefined;
const loadOutside = (screen: { readonly container: HTMLElement }) =>
  [...screen.container.querySelectorAll("button")].find(
    (each) => each.textContent === KIN_OUTSIDE_MEDIA_COPY.page.load,
  );

it("offers one tap when the server says the page waits, and reloads it once the tap is kept", async () => {
  const view = await visual([{ attachmentId: "outside-waits", height: 200 }], false);
  await using _screen = view.screen;
  const first = view.screen.container.querySelector("iframe");
  expect(loadOutside(view.screen)).toBeUndefined();
  await view.post({ type: "waits" });
  expect(view.screen.container.textContent).toContain(KIN_OUTSIDE_MEDIA_COPY.page.waits);
  // A waiting page asks for no host: its tap is the one way it loads from outside.
  await view.post({ type: "blocked", host: "tiles.example.com" });
  expect(view.allow()).toBeUndefined();
  await act(() => loadOutside(view.screen)!.click());
  expect(host.tapped).toEqual(["outside-waits"]);
  await expect.poll(() => loadOutside(view.screen)).toBeUndefined();
  expect(view.screen.container.querySelector("iframe")).not.toBe(first);
});

it("keeps the tap offered and says so when the server kept the page waiting", async () => {
  const view = await visual([{ attachmentId: "outside-still", height: 200 }], false);
  await using _screen = view.screen;
  host.stillWaits = true;
  await view.post({ type: "waits" });
  await act(() => loadOutside(view.screen)!.click());
  await expect
    .poll(() => view.screen.container.textContent)
    .toContain(KIN_OUTSIDE_MEDIA_COPY.page.failed);
  expect(loadOutside(view.screen)).toBeDefined();
});

it.runIf(SHOTS !== undefined)(
  "draws a page waiting for its tap and loaded, light and dark, narrow and wide",
  async () => {
    const still = document.createElement("style");
    still.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.append(still);
    for (const width of [390, 1100]) {
      await page.viewport(width, 520);
      for (const dark of [false, true]) {
        document.documentElement.classList.toggle("dark", dark);
        for (const state of ["waiting", "loaded"] as const) {
          const view = await visual(
            [{ attachmentId: `shot-${width}-${dark}-${state}`, height: 160 }],
            false,
          );
          view.screen.container.className = "mx-auto max-w-2xl bg-background p-4 text-foreground";
          await view.post({ type: "waits" });
          if (state === "loaded") {
            await act(() => loadOutside(view.screen)!.click());
            await expect.poll(() => loadOutside(view.screen)).toBeUndefined();
          }
          await page.screenshot({
            path: `${SHOTS}/page-${state}-${dark ? "dark" : "light"}-${width}.png`,
            element: view.screen.container,
          });
          await view.screen[Symbol.asyncDispose]();
        }
      }
    }
    document.documentElement.classList.remove("dark");
    still.remove();
  },
);
