import "~/index.css";

import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KIN_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { KIN_SETTLE_MS } from "@t3tools/client-runtime/kin/react/kinSettled";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import {
  KIN_VISUAL_OPEN,
  kinVisualContentSecurityPolicy,
  kinVisualOuterDocument,
  kinVisualPageDocument,
} from "@t3tools/shared/kinVisual";
import { expect, it, vi } from "vite-plus/test";
import { commands, page } from "vite-plus/test/browser";

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    /** Defined in kinBrowserCommands.ts: answers these exact addresses as a server would. */
    routeAnswers: (
      answers: ReadonlyArray<{
        readonly url: string;
        readonly headers: Readonly<Record<string, string>>;
        readonly body: string;
      }>,
    ) => Promise<void>;
    /** Resolves once the newest frame at this address has loaded, its pictures included. */
    frameLoaded: (url: string) => Promise<void>;
    /** How many times an address answered by routeAnswers was asked for. */
    routedHits: (url: string) => Promise<number>;
  }
}

const host = vi.hoisted(() => ({
  allowed: [] as string[],
  sealed: true,
  tapped: [] as string[],
  stillWaits: false,
  url: "about:blank",
  viewerTap: "viewer-own-tap",
}));

vi.mock("../assets/longLivedAssetUrls", () => ({
  useLongLivedAssetUrl: () => ({ _tag: "Success", url: host.url }),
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
          // The viewer's own tap, as the server signs it; none when it refused to sign one.
          return AsyncResult.success({
            attachmentId: input.attachmentId,
            waits: true,
            ...(host.stillWaits ? {} : { tap: host.viewerTap }),
          });
        }
        host.allowed.push(input.host!);
        return AsyncResult.success({});
      },
  };
});

// How often the company's chart rule has moved, as every member hears it.
const ruleMoves = vi.hoisted(() => ({ atom: null as unknown }));
vi.mock("./kinClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./kinClient")>();
  const { Atom } = await import("effect/reactivity");
  const { AsyncResult } = await import("effect/reactivity");
  const owner = Atom.make(true);
  ruleMoves.atom = Atom.make(0).pipe(Atom.keepAlive);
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
      visualRuleMoves: () => ruleMoves.atom,
    },
  };
});

import { act, fakeTimers, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { getThemeSnapshot, setAppearanceMode } from "../hooks/useTheme";
import { KinVisual } from "./KinVisual";
import { CardFrame } from "./KinCards";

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
/** Taps Load outside content once it has armed, as a person's tap would only then count. */
const tapLoad = async (screen: { readonly container: HTMLElement }) => {
  await expect.poll(() => loadOutside(screen)?.disabled).toBe(false);
  await act(() => loadOutside(screen)!.click());
};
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
  await tapLoad(view.screen);
  expect(host.tapped).toEqual(["outside-waits"]);
  expect(view.screen.container.querySelector("iframe")).not.toBe(first);
  // The frame now asks for the page with this viewer's own tap on its address.
  expect(view.screen.container.querySelector("iframe")!.getAttribute("src")).toContain(
    "tap=viewer-own-tap",
  );
  // Tapped before the page said how tall it is: the spent notice stays, and no box height is
  // guessed, until the page loaded again reports its own.
  await expect.poll(() => loadOutside(view.screen)?.disabled).toBe(true);
  expect(view.frameHeight()).toBe("");
  await view.post({ type: "height", height: 260 });
  expect(loadOutside(view.screen)).toBeUndefined();
  expect(view.frameHeight()).toBe("260px");
});

it("keeps the tap offered and says so when the server kept the page waiting", async () => {
  const view = await visual([{ attachmentId: "outside-still", height: 200 }], false);
  await using _screen = view.screen;
  host.stillWaits = true;
  await view.post({ type: "waits" });
  await tapLoad(view.screen);
  await expect
    .poll(() => view.screen.container.textContent)
    .toContain(KIN_OUTSIDE_MEDIA_COPY.page.failed);
  expect(loadOutside(view.screen)).toBeDefined();
});

const PAGE = "https://visual.kin.test/sales-by-region";
const PIN = "https://tiles.example.com/pin.svg";
// An invented chart the page draws itself, and one invented picture from outside.
const SALES_PAGE = `<!doctype html><html><body style="margin:0;font:13px system-ui;color:var(--foreground)">
<svg width="320" height="168" viewBox="0 0 320 168" role="img" aria-label="Sales by region">
${[
  ["North", 92],
  ["South", 64],
  ["East", 118],
  ["West", 41],
]
  .map(
    ([name, value], index) =>
      `<rect x="${20 + index * 75}" y="${146 - Number(value)}" width="44" height="${value}" fill="var(--chart-${index + 1})"/><text x="${42 + index * 75}" y="162" text-anchor="middle" fill="currentColor">${name}</text><text x="${42 + index * 75}" y="${140 - Number(value)}" text-anchor="middle" fill="currentColor">${value}k</text>`,
  )
  .join("")}
</svg>
<p style="display:flex;align-items:center;gap:8px;margin:8px 0 0"><img src="${PIN}" width="32" height="32" alt="Map pin">Offices from tiles.example.com</p>
</body></html>`;
const PIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M16 2a10 10 0 0 0-10 10c0 8 10 18 10 18s10-10 10-18A10 10 0 0 0 16 2z" fill="#e5484d"/><circle cx="16" cy="12" r="4" fill="#fff"/></svg>`;

/**
 * The page as the server answers it: at its plain address it waits (nothing from outside), and
 * only at the address carrying this viewer's own tap does it load from outside.
 */
const servePage = () => {
  const answer = (tapped: boolean) => {
    const tap = `tap=${host.viewerTap}`;
    const outside = tapped ? KIN_VISUAL_OPEN : [];
    return [
      {
        url: tapped ? `${PAGE}?${tap}` : PAGE,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": kinVisualContentSecurityPolicy("outer"),
        },
        body: kinVisualOuterDocument(!tapped),
      },
      {
        url: `${PAGE}?frame=1${tapped ? `&${tap}` : ""}`,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": kinVisualContentSecurityPolicy("page", outside),
        },
        body: kinVisualPageDocument(SALES_PAGE, outside),
      },
    ];
  };
  return commands.routeAnswers([
    ...answer(false),
    ...answer(true),
    {
      url: PIN,
      headers: { "content-type": "image/svg+xml", "access-control-allow-origin": "*" },
      body: PIN_SVG,
    },
  ]);
};

async function realPage(attachmentId: string) {
  host.url = PAGE;
  host.sealed = false;
  host.tapped = [];
  host.stillWaits = false;
  await servePage();
  const screen = await render(
    <AppAtomRegistryProvider>
      <div className="mx-auto w-full max-w-2xl bg-background p-4 text-foreground">
        <CardFrame label="Sales by region">
          <KinVisual
            environmentId={EnvironmentId.make("env-1")}
            orgId={KinOrgId.make("org-1")}
            visual={{ attachmentId, title: "Sales by region", height: 360 }}
          />
        </CardFrame>
      </div>
    </AppAtomRegistryProvider>,
  );
  const frame = () => screen.container.querySelector("iframe")!;
  const box = () => frame().parentElement!;
  return { screen, frame, box };
}

it("a waiting page's box holds only its notice, then takes the page's height in one step and loads the outside picture", async () => {
  const view = await realPage("real-sales");
  await using _screen = view.screen;
  try {
    await expect.poll(() => loadOutside(view.screen), { timeout: 10_000 }).toBeDefined();
    // Only the notice: no empty frame above it, and nothing from outside was asked for.
    const notice = loadOutside(view.screen)!.parentElement!;
    expect(view.box().contains(notice)).toBe(true);
    expect(view.box().style.height).toBe("");
    expect(view.box().getBoundingClientRect().height).toBeLessThan(80);
    expect(await commands.routedHits(PIN)).toBe(0);
    // Nor was the page itself asked for: none of its script runs before the tap.
    expect(await commands.routedHits(`${PAGE}?frame=1`)).toBe(0);
    // The frame holds only the outer document, which says the page waits.
    await expect.poll(() => view.frame().getAttribute("src")).toContain(PAGE);
    const heights: Array<number> = [];
    const watched = view.box();
    const watch = new ResizeObserver(() => heights.push(watched.getBoundingClientRect().height));
    watch.observe(watched);
    await expect.poll(() => heights.length).toBe(1);
    const noticeHeight = Math.round(heights[0]!);
    await tapLoad(view.screen);
    await expect.poll(() => commands.routedHits(PIN), { timeout: 10_000 }).toBe(1);
    await expect.poll(() => watched.style.height).not.toBe("");
    const drawn = Math.round(watched.getBoundingClientRect().height);
    // The page's own height, well past the notice's, reached in one step: no default box between.
    expect(drawn).toBeGreaterThan(150);
    await expect.poll(() => heights.map(Math.round).at(-1)).toBe(drawn);
    expect(heights.map(Math.round).filter((one, at, all) => one !== all[at - 1])).toEqual([
      noticeHeight,
      drawn,
    ]);
    watch.disconnect();
  } finally {
    host.url = "about:blank";
  }
});

it.runIf(SHOTS !== undefined)(
  "draws a real page waiting for its tap and loaded, light and dark, narrow and wide",
  async () => {
    const still = document.createElement("style");
    still.textContent = "*,*::before,*::after{transition:none!important}";
    document.head.append(still);
    const mode = getThemeSnapshot().appearanceMode;
    // The test page itself in the app's background, so nothing of it shows around a card or
    // under a full screen's backdrop.
    document.body.classList.add("bg-background");
    document.documentElement.classList.add("bg-background");
    try {
      for (const width of [390, 1100]) {
        await page.viewport(width, 520);
        for (const dark of [false, true]) {
          // The app's own setting, so the page gets the theme the app would send it.
          setAppearanceMode(dark ? "dark" : "light");
          for (const state of ["waiting", "loaded"] as const) {
            const view = await realPage(`shot-${width}-${dark}-${state}`);
            // The whole shot in the app's background, so nothing of the test page shows around it.
            view.screen.container.classList.add("bg-background");
            await expect.poll(() => loadOutside(view.screen), { timeout: 10_000 }).toBeDefined();
            // The notice as a person meets it once it has sat still: armed.
            await expect.poll(() => loadOutside(view.screen)!.disabled).toBe(false);
            if (state === "loaded") {
              const asked = await commands.routedHits(PIN);
              await tapLoad(view.screen);
              await expect
                .poll(() => commands.routedHits(PIN), { timeout: 10_000 })
                .toBe(asked + 1);
              await expect.poll(() => view.box().style.height).not.toBe("");
              await commands.frameLoaded(`${PAGE}?frame=1&tap=${host.viewerTap}`);
            }
            await page.screenshot({
              path: `${SHOTS}/page-${state}-${dark ? "dark" : "light"}-${width}.png`,
              element: view.screen.container,
            });
            if (state === "waiting") {
              // Under the full screen's backdrop, the app's background reaches the viewport's foot.
              view.screen.container.style.minHeight = "100vh";
              // Full screen while it waits: the notice in place of the page.
              await act(() =>
                [...view.screen.container.querySelectorAll("button")]
                  .find((each) => each.getAttribute("aria-label") === "Open full screen")!
                  .click(),
              );
              await vi.waitFor(() => {
                if (document.querySelector('[role="dialog"]') === null)
                  throw new Error("no dialog");
              });
              const inDialog = () =>
                [...document.querySelectorAll('[role="dialog"] button')].find(
                  (each) => each.textContent === KIN_OUTSIDE_MEDIA_COPY.page.load,
                ) as HTMLButtonElement | undefined;
              await expect.poll(() => inDialog()?.disabled).toBe(false);
              await page.screenshot({
                path: `${SHOTS}/page-full-waiting-${dark ? "dark" : "light"}-${width}.png`,
              });
            }
            await view.screen[Symbol.asyncDispose]();
          }
        }
      }
    } finally {
      document.body.classList.remove("bg-background");
      document.documentElement.classList.remove("bg-background");
      setAppearanceMode(mode);
      still.remove();
      host.url = "about:blank";
    }
  },
);

it("takes no tap on Load outside content until the notice has sat still", async () => {
  const view = await visual([{ attachmentId: "outside-armed", height: 200 }], false);
  await using _screen = view.screen;
  using _timers = view.timers();
  await view.post({ type: "waits" });
  expect(loadOutside(view.screen)!.disabled).toBe(true);
  await act(() => loadOutside(view.screen)!.click());
  expect(host.tapped).toEqual([]);
  await view.wait(KIN_SETTLE_MS);
  expect(loadOutside(view.screen)!.disabled).toBe(false);
});

it("shows a waiting page in full screen only as its notice, never the page", async () => {
  const view = await visual([{ attachmentId: "outside-full", height: 200 }], false);
  await using _screen = view.screen;
  await view.post({ type: "waits" });
  await act(() =>
    [...view.screen.container.querySelectorAll("button")]
      .find((each) => each.getAttribute("aria-label") === "Open full screen")!
      .click(),
  );
  const dialog = await vi.waitFor(() => {
    const found = document.querySelector('[role="dialog"]');
    if (found === null) throw new Error("no dialog yet");
    return found;
  });
  expect(dialog.textContent).toContain(KIN_OUTSIDE_MEDIA_COPY.page.waits);
  expect(dialog.querySelector("iframe")).toBeNull();
});

it("loads an open page again when the company's chart rule moves, with nobody reloading", async () => {
  const view = await visual([{ attachmentId: "rule-moves", height: 200 }], false);
  await using _screen = view.screen;
  const before = view.screen.container.querySelector("iframe");
  await act(() => appAtomRegistry.set(ruleMoves.atom as never, 1 as never));
  await expect.poll(() => view.screen.container.querySelector("iframe")).not.toBe(before);
  await act(() => appAtomRegistry.set(ruleMoves.atom as never, 0 as never));
});

it("a tapped page served waiting again offers its tap again, never a stuck notice", async () => {
  const view = await visual([{ attachmentId: "outside-again", height: 200 }], false);
  await using _screen = view.screen;
  await view.post({ type: "waits" });
  await tapLoad(view.screen);
  await expect.poll(() => loadOutside(view.screen)?.disabled).toBe(true);
  // The reload came back waiting (an expired tap, a page the rule now holds back).
  await view.post({ type: "waits" });
  await expect.poll(() => loadOutside(view.screen)?.disabled).toBe(false);
});
