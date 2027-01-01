import { describe, expect, it, vi } from "vite-plus/test";

import {
  acceptAvalonInvite,
  avalonInviteMayRetry,
  avalonInviteOutcome,
  avalonJoinUnanswered,
} from "./avalonInviteAccept";

describe("avalonInviteOutcome", () => {
  it.each([
    [204, "joined", false],
    [400, "spent", false],
    [409, "conflict", false],
    // The host never read the link: wrong origin, wrong body, or an older host without the route.
    [403, "failed", true],
    [404, "failed", true],
    [415, "failed", true],
    [429, "failed", true],
    // A proxy may answer these after the host spent the link, so they promise nothing about it.
    [500, "unreachable", true],
    [502, "unreachable", true],
    [503, "unreachable", true],
    [504, "unreachable", true],
    [null, "unreachable", true],
    // An unfollowed redirect reads as an opaque answer with status 0.
    [0, "failed", true],
  ] as const)("reads %s as %s, offering Try again: %s", (status, outcome, retry) => {
    expect(avalonInviteOutcome(status)).toBe(outcome);
    expect(avalonInviteMayRetry(outcome)).toBe(retry);
  });
});

describe("acceptAvalonInvite", () => {
  it("asks the host once per link, and again only for a new link or Try again after no definite answer", async () => {
    const statuses = [400, 204, 502, 400];
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(null, { status: statuses.shift() ?? 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const asked = () =>
        fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).secret);
      expect(await acceptAvalonInvite("first")).toBe("spent");
      expect(await acceptAvalonInvite("first")).toBe("spent");
      expect(await acceptAvalonInvite("second")).toBe("joined");
      expect(await acceptAvalonInvite("third")).toBe("unreachable");
      // The router runs the page's load twice on open; the second run reuses the failure.
      expect(await acceptAvalonInvite("third")).toBe("unreachable");
      expect(await acceptAvalonInvite("third", { again: true })).toBe("spent");
      expect(await acceptAvalonInvite("third", { again: true })).toBe("spent");
      expect(asked()).toEqual(["first", "second", "third", "third"]);
      expect(fetchMock.mock.calls.map(([, init]) => init?.redirect)).toEqual(
        Array(4).fill("manual"),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends the same proof again until the host gives a definite answer, and never the same for another link", async () => {
    const statuses = [502, 204, 502];
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(null, { status: statuses.shift() ?? 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(avalonJoinUnanswered("org.one.secret")).toBe(false);
      expect(await acceptAvalonInvite("org.one.secret")).toBe("unreachable");
      expect(avalonJoinUnanswered("org.one.secret")).toBe(true);
      expect(await acceptAvalonInvite("org.one.secret", { again: true })).toBe("joined");
      expect(avalonJoinUnanswered("org.one.secret")).toBe(false);
      await acceptAvalonInvite("org.two.secret");
      const [first, second, other] = fetchMock.mock.calls.map(
        ([, init]) => JSON.parse(String(init?.body)).attempt as string,
      );
      expect(first).toMatch(/^[a-f0-9]{64}$/);
      expect(second).toBe(first);
      expect(other).not.toBe(first);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a second link's proof when the first link's answer comes late", async () => {
    let answerFirst = (_: Response) => {};
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(new Promise<Response>((resolve) => (answerFirst = resolve)))
        .mockResolvedValueOnce(new Response(null, { status: 502 })),
    );
    try {
      const first = acceptAvalonInvite("org.slow.secret");
      expect(await acceptAvalonInvite("org.next.secret")).toBe("unreachable");
      answerFirst(new Response(null, { status: 204 }));
      expect(await first).toBe("joined");
      expect(avalonJoinUnanswered("org.next.secret")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["damaged", "org.secret", "org..secret", "org.invite.", "org.invite.secret.more"])(
    "keeps nothing of a damaged link and sends no proof with it: %s",
    async (link) => {
      const setItem = vi.fn();
      vi.stubGlobal("window", { sessionStorage: { getItem: () => null, setItem } });
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response(null, { status: 502 }),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        expect(await acceptAvalonInvite(link)).toBe("unreachable");
        expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
          secret: link,
          label: "Browser",
        });
        expect(setItem).not.toHaveBeenCalled();
        expect(avalonJoinUnanswered(link)).toBe(false);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("sends replace: true only when confirmed and keeps conflict non-retriable", async () => {
    const statuses = [409, 204];
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(null, { status: statuses.shift() ?? 500 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      expect(await acceptAvalonInvite("switch-link")).toBe("conflict");
      // Conflict is non-retriable without replace: true.
      expect(await acceptAvalonInvite("switch-link", { again: true })).toBe("conflict");
      // Confirmed replacement sends replace: true in a fresh request.
      expect(await acceptAvalonInvite("switch-link", { replace: true })).toBe("joined");
      expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
        { secret: "switch-link", label: "Browser" },
        { secret: "switch-link", label: "Browser", replace: true },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
