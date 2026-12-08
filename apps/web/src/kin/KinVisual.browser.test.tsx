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

async function visual(shown: ReadonlyArray<Shown> = ONE) {
  const screen = await render(visuals(shown));
  await expect.poll(() => screen.container.querySelectorAll("iframe").length).toBe(shown.length);
  host.allowed = [];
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

it("keeps every visual still while one asks, so a visual above can't slide the armed Allow", async () => {
  const view = await visual(two("still"));
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "height", height: 700 }, 0);
  await view.post({ type: "blocked", host: "evil.example" }, 1);
  await view.wait(KIN_SETTLE_MS);
  expect(view.allow().disabled).toBe(false);
  await view.post({ type: "height", height: 80 }, 0);
  expect(view.frameHeight(0)).toBe("700px");
  expect(view.allow().disabled).toBe(false);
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

it("lets the other visuals move again once an open ask is gone", async () => {
  const shown = two("released");
  const view = await visual(shown);
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "height", height: 700 }, 0);
  await view.post({ type: "blocked", host: "evil.example" }, 1);
  await view.post({ type: "height", height: 300 }, 0);
  expect(view.frameHeight(0)).toBe("700px");
  await view.show([shown[0]!]);
  expect(view.frameHeight(0)).toBe("300px");
  await view.post({ type: "height", height: 200 }, 0);
  expect(view.frameHeight(0)).toBe("200px");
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
