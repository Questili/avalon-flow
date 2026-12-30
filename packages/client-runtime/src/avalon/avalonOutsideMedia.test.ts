import { AvalonChatId, AvalonMessageId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonOutsideMediaItem } from "@t3tools/contracts/avalonOutsideMedia";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonLinkHostsShown,
  avalonMessageOutsideMedia,
  avalonOutsideFaviconPlan,
  avalonOutsideMediaAsk,
  avalonOutsideMediaPlan,
  avalonOutsideMediaProblem,
} from "./avalonOutsideMedia.ts";

const ids = {
  orgId: AvalonOrgId.make("org-ambermill"),
  chatId: AvalonChatId.make("chat-1"),
  messageId: AvalonMessageId.make("message-1"),
};
const items: ReadonlyArray<AvalonOutsideMediaItem> = [
  {
    address: "https://cdn.example/photo.png",
    url: "/api/avalon/outside-media/t1/media",
    load: "auto",
    kind: "media",
  },
  {
    address: "https://cdn.example/read.png?d=composed",
    load: "tap",
    kind: "media",
  },
  {
    address: "https://docs.example.org/favicon.ico",
    url: "/api/avalon/outside-media/t3/favicon",
    load: "auto",
    kind: "favicon",
    host: "docs.example.org",
  },
  {
    address: "https://leak.example.net/favicon.ico",
    load: "tap",
    kind: "favicon",
    host: "leak.example.net",
  },
];
const message = avalonMessageOutsideMedia({ ...ids, outsideMedia: items });

describe("where an outside picture loads from", () => {
  it("a message's own decision: now, or after a tap, always from our server", () => {
    expect(avalonOutsideMediaPlan(message, "https://cdn.example/photo.png#top")).toEqual({
      _tag: "listed",
      url: "/api/avalon/outside-media/t1/media",
    });
    const tap = avalonOutsideMediaPlan(message, "https://cdn.example/read.png?d=composed");
    const input = {
      _tag: "message",
      ...ids,
      address: "https://cdn.example/read.png?d=composed",
      mediaKind: "media",
    };
    expect(tap).toEqual({ _tag: "tap", input });
    // Nothing is asked until the tap, and then the ask says it was tapped.
    expect(avalonOutsideMediaAsk(tap, false)).toBeNull();
    expect(avalonOutsideMediaAsk(tap, true)).toEqual({ ...input, tapped: true });
  });

  it("an address the message doesn't list yet is asked for on that message", () => {
    expect(avalonOutsideMediaPlan(message, "//cdn.example/late.mp4")).toEqual({
      _tag: "ask",
      input: {
        _tag: "message",
        ...ids,
        address: "https://cdn.example/late.mp4",
        mediaKind: "media",
      },
    });
  });

  it("outside a message nothing is fetched; a reply still being written waits", () => {
    expect(avalonOutsideMediaPlan({ _tag: "none" }, "https://cdn.example/b.png")).toEqual({
      _tag: "refused",
      problem: "notHere",
    });
    expect(avalonOutsideMediaPlan({ _tag: "unsent" }, "https://cdn.example/b.png")).toEqual({
      _tag: "hold",
    });
  });

  it("an http or other-port address is refused before anything is asked", () => {
    for (const address of ["http://cdn.example/a.png", "https://cdn.example:8443/a.png"]) {
      expect(avalonOutsideMediaPlan(message, address)).toEqual({
        _tag: "refused",
        problem: "notPublic",
      });
    }
  });
});

describe("a site icon", () => {
  it("on a message shows only when listed to load now; it never waits for a tap", () => {
    expect(avalonOutsideFaviconPlan(message, "DOCS.example.org.")).toEqual({
      _tag: "listed",
      url: "/api/avalon/outside-media/t3/favicon",
    });
    expect(avalonOutsideFaviconPlan(message, "leak.example.net")).toBeNull();
    expect(avalonOutsideFaviconPlan(message, "unlisted.example.com")).toBeNull();
  });

  it("anywhere but a message is the plain link glyph: no host is ever asked for", () => {
    expect(avalonOutsideFaviconPlan({ _tag: "none" }, "docs.example.org")).toBeNull();
    expect(avalonOutsideFaviconPlan({ _tag: "unsent" }, "docs.example.org")).toBeNull();
  });
});

describe("a link's real host", () => {
  it("shows after its text unless the server trusts the site to load by itself", () => {
    const body = [
      "[Guide](https://docs.example.org/start) and [Pay your invoice](https://leak.example.net/pay?id=7)",
      "[pay.example.com](<https://unlisted.example.com/x>), [leak.example.net](https://leak.example.net)",
      "[Ref][r] `[Code](https://leak.example.net)` ![pic](https://leak.example.net/a.png)",
      "",
      "[r]: https://leak.example.net/ref",
    ].join("\n");
    expect(avalonLinkHostsShown(body, message)).toBe(
      [
        "[Guide](https://docs.example.org/start) and [Pay your invoice · leak.example.net](https://leak.example.net/pay?id=7)",
        "[pay.example.com · unlisted.example.com](<https://unlisted.example.com/x>), [leak.example.net](https://leak.example.net)",
        "[Ref · leak.example.net][r] `[Code](https://leak.example.net)` ![pic](https://leak.example.net/a.png)",
        "",
        "[r]: https://leak.example.net/ref",
      ].join("\n"),
    );
    expect(avalonLinkHostsShown(body, { _tag: "none" })).toBe(body);
  });
});

describe("why our server sent no file", () => {
  it.each([
    [403, "notPublic"],
    [415, "notMedia"],
    [502, "unreachable"],
    [504, "timedOut"],
    [404, "gone"],
    [200, "unplayable"],
    [206, "unplayable"],
    [null, "unreachable"],
  ] as const)("%s reads as %s", (status, problem) => {
    expect(avalonOutsideMediaProblem(status)).toBe(problem);
  });
});
