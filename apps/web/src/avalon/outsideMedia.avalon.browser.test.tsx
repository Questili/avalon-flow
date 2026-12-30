import { buildAvalonFeedRows } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { makeAvalonFixtureMessages } from "@t3tools/client-runtime/avalon/avalonChatFixtures";
import {
  AvalonAgentId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import type { AvalonOutsideMediaItem } from "@t3tools/contracts/avalonOutsideMedia";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import ChatMarkdown from "../components/ChatMarkdown";
import { ToolActivityIconView } from "../components/chat/TimelineToolActivityIcon";
import { TimelineRowCtx } from "../components/chat/timelineRowContext";
import { PullRequestMarkdown } from "../components/pullRequest/PullRequestMarkdown";
import { AvalonMessageRow } from "./AvalonMessageRows";
import { outsideRequests } from "./outsideRequests.testkit";

// Our own server, on another origin, as desktop, app.t3.codes and a second machine reach it.
const REMOTE = "https://remote-env.ambermill-invented.ts.net";
const own = (address: string) => address.startsWith(`${REMOTE}/`);

const media = vi.hoisted(() => ({
  /** What `avalon.media.issueUrl` signs, by outside address (or `host:<name>` for a site icon). */
  signed: new Map<string, { url: string; load: "auto" | "tap" } | "refused">(),
  /** Our server's status for a picture that fails, by own-server path. */
  status: new Map<string, number>(),
  asked: [] as Array<unknown>,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom: Atoms, AsyncResult } = await import("effect/reactivity");
  const { Cause } = await import("effect");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const atoms = new Map<string, Atom.Atom<unknown>>();
  return {
    ...actual,
    avalonClient: {
      ...actual.avalonClient,
      outsideMediaUrl: (target: { readonly input: Record<string, unknown> }) => {
        const key = JSON.stringify(target.input);
        const found = atoms.get(key);
        if (found) return found;
        const atom = Atoms.make(() => {
          media.asked.push(target.input);
          const { input } = target;
          const signed = media.signed.get(
            String(
              input._tag === "favicon" && input.host
                ? `host:${String(input.host)}`
                : (input.url ?? input.address ?? ""),
            ),
          );
          if (signed === undefined || signed === "refused")
            return AsyncResult.failure(
              Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "refused" })),
            );
          // As our server answers: one that waits for a tap is signed only for a tapped ask.
          return signed.load === "tap" && input.tapped !== true
            ? AsyncResult.success({ address: "", load: "tap" })
            : AsyncResult.success({ ...signed, address: "", expiresAt: "" });
        });
        atoms.set(key, atom);
        return atom;
      },
    },
  } as never;
});
vi.mock(import("~/state/session"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: `${REMOTE}/` } }) as never,
}));

const fetchOriginal = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const status = media.status.get(new URL(url, location.href).pathname);
  return status === undefined
    ? fetchOriginal(input, init)
    : Promise.resolve(new Response("", { status }));
};

/** What one test signs and answers, cleared when it ends. */
function ownServer() {
  return {
    [Symbol.dispose]: () => {
      media.signed.clear();
      media.status.clear();
      media.asked.length = 0;
    },
  };
}

const ENVIRONMENT_ID = EnvironmentId.make("env-remote");
const zoya = AvalonPersonId.make("zoya");

/** A small real picture, standing in for bytes our server sent. */
async function picture(color: string, width = 480, height = 270) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#ffffffcc";
  context.font = "bold 36px sans-serif";
  context.fillText("Harbour site, week 3", 24, height - 32);
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
  return URL.createObjectURL(blob);
}

/** A video our server sent: a sound-only file plays in a video element without recording frames. */
const videoClip = () => audioNote();

/** A second of quiet audio, standing in for an audio file our server sent. */
function audioNote() {
  const rate = 8000;
  const bytes = new DataView(new ArrayBuffer(44 + rate));
  const text = (offset: number, value: string) =>
    [...value].forEach((char, index) => bytes.setUint8(offset + index, char.charCodeAt(0)));
  text(0, "RIFF");
  bytes.setUint32(4, 36 + rate, true);
  text(8, "WAVEfmt ");
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, rate, true);
  bytes.setUint32(28, rate, true);
  bytes.setUint16(32, 1, true);
  bytes.setUint16(34, 8, true);
  text(36, "data");
  bytes.setUint32(40, rate, true);
  for (let index = 0; index < rate; index += 1) bytes.setUint8(44 + index, 128);
  return Promise.resolve(URL.createObjectURL(new Blob([bytes.buffer], { type: "audio/wav" })));
}

function agentReply(
  body: string,
  outsideMedia: ReadonlyArray<AvalonOutsideMediaItem>,
): AvalonMessage {
  return {
    ...makeAvalonFixtureMessages(1)[0]!,
    messageId: AvalonMessageId.make("avalon-outside-1"),
    seq: 1,
    author: {
      _tag: "agent",
      agentId: AvalonAgentId.make("lead"),
      memberId: AvalonMemberId.make("member-lead"),
      ownerPersonId: zoya,
      threadId: ThreadId.make("thread-lead"),
    },
    kind: "text",
    status: "posted",
    body,
    outsideMedia,
  };
}

async function drawn(message: AvalonMessage) {
  const [row] = buildAvalonFeedRows([message], { personId: zoya, agentNames: new Map() }).filter(
    (one) => one.type === "message",
  );
  if (row?.type !== "message") throw new Error("no message row");
  return render(
    <div className="mx-auto w-full max-w-3xl p-4">
      <AvalonMessageRow
        row={row}
        head={null}
        direct
        widget={undefined}
        environmentId={ENVIRONMENT_ID}
        orgId="ambermill"
        viewerPersonId={zoya}
        heldFor={null}
        reactions={[]}
        onReact={null}
        previewKey="outside"
        connected
      />
    </div>,
  );
}

const item = (
  address: string,
  url: string,
  load: "auto" | "tap",
  kind: "media" | "favicon" = "media",
): AvalonOutsideMediaItem => ({
  address,
  // A held address comes with no url: only a tap asks our server for one.
  ...(load === "auto" ? { url } : {}),
  load,
  kind,
  ...(kind === "favicon" ? { host: new URL(address).hostname } : {}),
});

// Set VITE_AVALON_OUTSIDE_PICTURES=1 to save the states as pictures next to this file.
async function snap(name: string) {
  if (!import.meta.env.VITE_AVALON_OUTSIDE_PICTURES) return;
  for (const theme of ["light", "dark"] as const) {
    document.documentElement.classList.toggle("dark", theme === "dark");
    for (const width of [1100, 390]) {
      await page.viewport(width, 900);
      await page.screenshot({
        path: `__screenshots__/outside-media/${name}-${theme}-${width}.png`,
      });
    }
  }
  document.documentElement.classList.remove("dark");
  await page.viewport(1100, 900);
}

describe("outside media in a chat message loads from our own server", () => {
  it("a picture loads inline at once, from our server's address and never the outside one", async () => {
    using _ownServer = ownServer();
    const ownUrl = await picture("#3b6e8f");
    await using _screen = await drawn(
      agentReply("Here is the site photo.\n\n![Site photo](https://cdn.example/site.png?v=3)", [
        item("https://cdn.example/site.png?v=3", ownUrl, "auto"),
      ]),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('img[alt="Site photo"]')?.getAttribute("src")).toBe(ownUrl),
    );
    expect(page.getByRole("button", { name: /Load/ }).elements()).toHaveLength(0);
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
    await snap("inline-picture");
  });

  it("one an agent wrote after reading outside content waits, says why, and loads from our server on a tap", async () => {
    using _ownServer = ownServer();
    const ownUrl = await picture("#8f3b5c");
    await using _screen = await drawn(
      agentReply("Chart from the mail:\n\n![chart](https://cdn.example/read.png?d=invoice-4471)", [
        item("https://cdn.example/read.png?d=invoice-4471", ownUrl, "tap"),
      ]),
    );
    await expect
      .element(
        page.getByText(
          "An agent wrote this address after reading outside content, so it waits for you.",
        ),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Image: chart" }))
      .toHaveAttribute("href", "https://cdn.example/read.png?d=invoice-4471");
    expect(document.querySelector('img[alt="chart"]')).toBeNull();
    expect(media.asked).toEqual([]);
    await snap("tap-card");
    media.signed.set("https://cdn.example/read.png?d=invoice-4471", { url: ownUrl, load: "tap" });
    await userEvent.click(page.getByRole("button", { name: "Load picture" }));
    expect(media.asked).toContainEqual(
      expect.objectContaining({
        address: "https://cdn.example/read.png?d=invoice-4471",
        tapped: true,
      }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('img[alt="chart"]')?.getAttribute("src")).toBe(ownUrl),
    );
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("one our server refuses shows its link and the plain reason, not a broken picture", async () => {
    using _ownServer = ownServer();
    media.status.set("/api/avalon/outside-media/refused/media", 403);
    await using _screen = await drawn(
      agentReply("![Logo](https://cdn.example/logo.png)", [
        item("https://cdn.example/logo.png", "/api/avalon/outside-media/refused/media", "auto"),
      ]),
    );
    await expect
      .element(page.getByText("Avalon Flow only loads outside media from public https addresses."))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Image: Logo" }))
      .toHaveAttribute("href", "https://cdn.example/logo.png");
    expect(document.querySelector('img[alt="Logo"]')).toBeNull();
    await snap("failed-picture");
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("an http address is refused before anything is asked, and says so", async () => {
    using _ownServer = ownServer();
    await using _screen = await drawn(
      agentReply("![Old](http://cdn.example/old.png)", [
        item("http://cdn.example/old.png", "/api/avalon/outside-media/http/media", "auto"),
      ]),
    );
    await expect
      .element(page.getByText("Avalon Flow only loads outside media from public https addresses."))
      .toBeVisible();
    expect(media.asked).toEqual([]);
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("a video and an audio file get players with controls, loading from our server, never playing by themselves", async () => {
    using _ownServer = ownServer();
    const [clip, note] = await Promise.all([videoClip(), audioNote()]);
    await using _screen = await drawn(
      agentReply(
        "Walkthrough:\n\n![Walkthrough](https://cdn.example/walk.webm)\n\n![Voice note](https://cdn.example/note.wav)",
        [
          item("https://cdn.example/walk.webm", clip, "auto"),
          item("https://cdn.example/note.wav", note, "auto"),
        ],
      ),
    );
    await vi.waitFor(() => expect(document.querySelector("video")?.getAttribute("src")).toBe(clip));
    const video = document.querySelector("video")!;
    expect(video.controls).toBe(true);
    expect(video.autoplay).toBe(false);
    await vi.waitFor(() => expect(document.querySelector("audio")?.getAttribute("src")).toBe(note));
    expect(document.querySelector("audio")!.autoplay).toBe(false);
    await vi.waitFor(() => expect(video.readyState).toBeGreaterThan(0));
    expect(video.paused).toBe(true);
    await snap("video-and-audio");
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("a video our server can't fetch falls back to its link and the reason", async () => {
    using _ownServer = ownServer();
    media.status.set("/api/avalon/outside-media/slow/media", 504);
    await using _screen = await drawn(
      agentReply("![Walkthrough](https://cdn.example/walk.mp4)", [
        item("https://cdn.example/walk.mp4", "/api/avalon/outside-media/slow/media", "auto"),
      ]),
    );
    await expect.element(page.getByText("The site took too long to answer.")).toBeVisible();
    expect(document.querySelector("video")).toBeNull();
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("an expired address is asked for again once, without showing a reason meanwhile", async () => {
    using _ownServer = ownServer();
    const fresh = await picture("#3b8f5a");
    media.status.set("/api/avalon/outside-media/expired/media", 404);
    media.signed.set("https://cdn.example/renewed.png", { url: fresh, load: "auto" });
    await using _screen = await drawn(
      agentReply("![Renewed](https://cdn.example/renewed.png)", [
        item("https://cdn.example/renewed.png", "/api/avalon/outside-media/expired/media", "auto"),
      ]),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('img[alt="Renewed"]')?.getAttribute("src")).toBe(fresh),
    );
    expect(document.body.textContent).not.toContain("This is no longer available to you here.");
    expect(media.asked).toContainEqual(
      expect.objectContaining({ _tag: "message", address: "https://cdn.example/renewed.png" }),
    );
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("a clicked link to an outside picture opens in the viewer from our server's address", async () => {
    using _ownServer = ownServer();
    const full = await picture("#5c3b8f", 960, 540);
    await using screen = await drawn(
      agentReply(
        "The [full plan](https://cdn.example/full-plan.png), [elsewhere](https://cdn.example/unlisted.png) and [held](https://cdn.example/held.png).",
        [
          item("https://cdn.example/full-plan.png", full, "auto"),
          // An older server sends a held address with a url: it stays a link all the same.
          { address: "https://cdn.example/held.png", url: full, load: "tap", kind: "media" },
        ],
      ),
    );
    const listed = screen.getByRole("link", { name: "full plan · cdn.example" });
    await expect.element(listed).toHaveAttribute("data-own-media-src", full);
    await expect
      .element(screen.getByRole("link", { name: "elsewhere · cdn.example" }))
      .not.toHaveAttribute("data-own-media-src");
    await expect
      .element(screen.getByRole("link", { name: "held · cdn.example" }))
      .not.toHaveAttribute("data-own-media-src");
    await userEvent.click(listed);
    await vi.waitFor(() =>
      expect(
        [...document.querySelectorAll('[role="dialog"] img')].map((one) => one.getAttribute("src")),
      ).toContain(full),
    );
    await snap("viewer-from-own-server");
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("a link's site icon loads from our server when listed, and stays the plain glyph when held", async () => {
    using _ownServer = ownServer();
    await using screen = await drawn(
      agentReply(
        "See [the docs](https://docs.ambermill-invented.com/start) and [this](https://leak.ambermill-invented.net/x).",
        [
          item(
            "https://docs.ambermill-invented.com/favicon.ico",
            "/api/avalon/outside-media/f1/favicon",
            "auto",
            "favicon",
          ),
          item(
            "https://leak.ambermill-invented.net/favicon.ico",
            "/api/avalon/outside-media/f2/favicon",
            "tap",
            "favicon",
          ),
        ],
      ),
    );
    await expect.element(page.getByRole("link", { name: "the docs" })).toBeVisible();
    await vi.waitFor(() =>
      expect(
        [...screen.container.querySelectorAll("a img")].map((one) => one.getAttribute("src")),
      ).toEqual([`${REMOTE}/api/avalon/outside-media/f1/favicon`]),
    );
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });
});

describe("outside media anywhere but a message is its link, and nothing is fetched", () => {
  const NOT_HERE =
    "Outside pictures, video and audio load only in chat messages; here it's a link.";

  it("a coding thread's picture is its link with a plain line; nothing is asked or loaded", async () => {
    using _ownServer = ownServer();
    await using screen = await render(
      <ChatMarkdown
        text="![Diagram](https://cdn.example/diagram.png)"
        cwd="/tmp/project"
        environmentId={ENVIRONMENT_ID}
      />,
    );
    await expect.element(screen.getByText(NOT_HERE)).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Image: Diagram" }))
      .toHaveAttribute("href", "https://cdn.example/diagram.png");
    expect(document.querySelector('img[alt="Diagram"]')).toBeNull();
    expect(media.asked).toEqual([]);
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
    await snap("coding-thread-link");
  });

  it("a pull request's outside video is its link; nothing is asked or loaded", async () => {
    using _ownServer = ownServer();
    const text = [
      "https://attacker.example/v.mp4?d=1",
      "[clip](https://attacker.example/clip.mp4?d=2)",
      '<video src="https://attacker.example/tag.mp4?d=3"></video>',
    ].join("\n\n");
    await using screen = await render(
      <PullRequestMarkdown text={text} cwd="/tmp/project" environmentId={ENVIRONMENT_ID} />,
    );
    await expect.element(screen.getByRole("link", { name: "clip" })).toBeVisible();
    expect(document.querySelector("video")).toBeNull();
    expect(media.asked).toEqual([]);
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });

  it("a tool's outside logo is the plain tool glyph; nothing is asked or loaded", async () => {
    using _ownServer = ownServer();
    await using screen = await render(
      <TimelineRowCtx
        value={{ resolvedTheme: "light", activeThreadEnvironmentId: ENVIRONMENT_ID } as never}
      >
        <ToolActivityIconView
          icon={
            { _tag: "themed-logo", logoUrl: "https://cdn.ambermill-invented.com/logo.png" } as never
          }
          fallbackName="bot"
          className="size-4"
          muted={false}
        />
      </TimelineRowCtx>,
    );
    await expect.poll(() => screen.container.childElementCount).toBeGreaterThan(0);
    expect(
      [...screen.container.querySelectorAll("img")].map((one) => one.getAttribute("src") ?? ""),
    ).not.toContainEqual(expect.stringContaining("ambermill-invented.com"));
    expect(media.asked).toEqual([]);
    expect(outsideRequests().filter((address) => !own(address))).toEqual([]);
  });
});
