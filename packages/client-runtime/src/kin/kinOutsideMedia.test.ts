import { KinChatId, KinMessageId, KinOrgId, type KinOutsideMediaItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinMessageOutsideMedia,
  kinOutsideFaviconPlan,
  kinOutsideIconPlan,
  kinOutsideMediaPlan,
  kinOutsideMediaProblem,
} from "./kinOutsideMedia.ts";

const ids = {
  orgId: KinOrgId.make("org-ambermill"),
  chatId: KinChatId.make("chat-1"),
  messageId: KinMessageId.make("message-1"),
};
const items: ReadonlyArray<KinOutsideMediaItem> = [
  {
    address: "https://cdn.example/photo.png",
    url: "/api/kin/outside-media/t1/media",
    load: "auto",
    kind: "media",
  },
  {
    address: "https://cdn.example/read.png?d=composed",
    url: "/api/kin/outside-media/t2/media",
    load: "tap",
    kind: "media",
  },
  {
    address: "https://docs.example.org/favicon.ico",
    url: "/api/kin/outside-media/t3/favicon",
    load: "auto",
    kind: "favicon",
    host: "docs.example.org",
  },
  {
    address: "https://leak.example.net/favicon.ico",
    url: "/api/kin/outside-media/t4/favicon",
    load: "tap",
    kind: "favicon",
    host: "leak.example.net",
  },
];
const message = kinMessageOutsideMedia({ ...ids, outsideMedia: items });

describe("where an outside picture loads from", () => {
  it("a message's own decision: now, or after a tap, always from our server", () => {
    expect(kinOutsideMediaPlan(message, "https://cdn.example/photo.png#top")).toEqual({
      _tag: "listed",
      url: "/api/kin/outside-media/t1/media",
      load: "auto",
    });
    expect(kinOutsideMediaPlan(message, "https://cdn.example/read.png?d=composed")).toEqual({
      _tag: "listed",
      url: "/api/kin/outside-media/t2/media",
      load: "tap",
    });
  });

  it("an address the message doesn't list yet is asked for on that message", () => {
    expect(kinOutsideMediaPlan(message, "//cdn.example/late.mp4")).toEqual({
      _tag: "ask",
      input: {
        _tag: "message",
        ...ids,
        address: "https://cdn.example/late.mp4",
        mediaKind: "media",
      },
    });
  });

  it("mail and other screens are signed as they show; a reply still being written waits", () => {
    expect(
      kinOutsideMediaPlan({ _tag: "mail", orgId: ids.orgId }, "https://cdn.example/b.png"),
    ).toEqual({
      _tag: "ask",
      input: { _tag: "mail", orgId: ids.orgId, address: "https://cdn.example/b.png" },
    });
    expect(kinOutsideMediaPlan({ _tag: "surface" }, "https://cdn.example/b.png")).toEqual({
      _tag: "ask",
      input: { _tag: "surface", address: "https://cdn.example/b.png" },
    });
    expect(kinOutsideMediaPlan({ _tag: "unsent" }, "https://cdn.example/b.png")).toEqual({
      _tag: "hold",
    });
  });

  it("an http or other-port address is refused before anything is asked", () => {
    for (const address of ["http://cdn.example/a.png", "https://cdn.example:8443/a.png"]) {
      expect(kinOutsideMediaPlan({ _tag: "surface" }, address)).toEqual({
        _tag: "refused",
        problem: "notPublic",
      });
    }
  });
});

describe("a site icon", () => {
  it("on a message shows only when listed to load now; it never waits for a tap", () => {
    expect(kinOutsideFaviconPlan(message, "DOCS.example.org.")).toEqual({
      _tag: "listed",
      url: "/api/kin/outside-media/t3/favicon",
      load: "auto",
    });
    expect(kinOutsideFaviconPlan(message, "leak.example.net")).toBeNull();
    expect(kinOutsideFaviconPlan(message, "unlisted.example.com")).toBeNull();
  });

  it("elsewhere is asked for by host, and a private host asks nothing", () => {
    expect(kinOutsideFaviconPlan({ _tag: "surface" }, "docs.example.org")).toEqual({
      _tag: "ask",
      input: { _tag: "favicon", host: "docs.example.org" },
    });
    expect(kinOutsideFaviconPlan({ _tag: "surface" }, "localhost")).toBeNull();
    expect(kinOutsideIconPlan("https://192.168.1.4/logo.png")).toBeNull();
    expect(kinOutsideIconPlan("https://cdn.ambermill-invented.com/logo.png")).toEqual({
      _tag: "ask",
      input: { _tag: "favicon", url: "https://cdn.ambermill-invented.com/logo.png" },
    });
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
    expect(kinOutsideMediaProblem(status)).toBe(problem);
  });
});
