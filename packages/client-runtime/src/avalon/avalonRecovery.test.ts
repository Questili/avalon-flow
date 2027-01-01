import { AVALON_RECOVERY_REDEEM_ROUTE } from "@t3tools/contracts/avalonPeople";
import { describe, expect, it } from "vite-plus/test";

import {
  continueAvalonRecovery,
  AVALON_RECOVERY_COPY,
  avalonRecoveryPage,
  avalonRecoverySaved,
  avalonRecoverySignInLink,
  makeAvalonRecoveryAttempt,
  readAvalonRecoverySaved,
  redeemAvalonRecoveryCode,
  type AvalonRecoveryAnswer,
} from "./avalonRecovery.ts";
import { avalonRecoveryPairPage } from "./avalonRecoveryAddress.ts";

const answering = (status: number, body?: unknown) => {
  const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { asked, fetchFn };
};

describe("redeemAvalonRecoveryCode", () => {
  it("posts the code to the address typed, unfollowed, and hands back the sign-in", async () => {
    const host = answering(200, { signIn: "pair", credential: "pairing-INVENTED" });
    const answer = await redeemAvalonRecoveryCode(
      "https://team.example/",
      "abcd-efgh",
      host.fetchFn,
    );
    expect(host.asked).toHaveLength(1);
    expect(host.asked[0]!.url).toBe(`https://team.example${AVALON_RECOVERY_REDEEM_ROUTE}`);
    expect(host.asked[0]!.init?.redirect).toBe("manual");
    expect(JSON.parse(String(host.asked[0]!.init?.body))).toEqual({ code: "abcd-efgh" });
    expect(answer).toEqual({
      ok: true,
      origin: "https://team.example",
      result: { signIn: "pair", credential: "pairing-INVENTED" },
    });
  });

  it("says one thing for every refusal, another for the lock, and another for no answer", async () => {
    const said = async (status: number) =>
      redeemAvalonRecoveryCode("https://team.example", "x", answering(status).fetchFn);
    expect(await said(400)).toEqual({ ok: false, problem: AVALON_RECOVERY_COPY.wrong });
    expect(await said(429)).toEqual({ ok: false, problem: AVALON_RECOVERY_COPY.locked });
    // A redirect is not followed, so it is no answer at all.
    expect(await said(302)).toEqual({ ok: false, problem: AVALON_RECOVERY_COPY.unreachable });
    expect(await said(502)).toEqual({ ok: false, problem: AVALON_RECOVERY_COPY.unreachable });
    const offline = (async () => {
      throw new TypeError("offline");
    }) as typeof globalThis.fetch;
    expect(await redeemAvalonRecoveryCode("https://team.example", "x", offline)).toEqual({
      ok: false,
      problem: AVALON_RECOVERY_COPY.unreachable,
    });
  });
});

describe("asking again after a lost answer", () => {
  it("sends the same proof through a reload, and never writes the code down", async () => {
    const kept = new Map<string, string>();
    const storage = () => ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    let made = 0;
    const page = () =>
      makeAvalonRecoveryAttempt((size) => new Uint8Array(size).fill(++made), storage);
    const host = answering(502);
    for (const attempt of [page(), page()])
      for (let press = 0; press < 2; press++)
        await redeemAvalonRecoveryCode("https://team.example", "x-CODE", host.fetchFn, attempt());
    const sent = host.asked.map(({ init }) => JSON.parse(String(init?.body)).attempt);
    expect(sent).toEqual(Array(4).fill("01".repeat(32)));
    expect([...kept.values()].join()).not.toContain("CODE");
    const off = makeAvalonRecoveryAttempt(
      (size) => new Uint8Array(size).fill(7),
      () => {
        throw new Error("storage is off");
      },
    );
    expect([off(), off()]).toEqual(Array(2).fill("07".repeat(32)));
  });
});

describe("what is saved of a recovery code", () => {
  const code = "0A1B-2C3D-4E5F-6G7H-8J9K-0M1N-2P3Q";

  it("holds the address other devices reach, and reads back whole from one field", () => {
    const page = avalonRecoveryPage({
      publicUrl: "https://team.example",
      httpBaseUrl: "http://127.0.0.1:3773",
    });
    const saved = avalonRecoverySaved(code, page);
    expect(saved).toContain(`\n${code}\nhttps://team.example/pair\n`);
    // A single-line field drops the line breaks, or turns them into spaces.
    for (const pasted of [saved, saved.replaceAll("\n", ""), saved.replaceAll("\n", " ")])
      expect(readAvalonRecoverySaved(pasted)).toEqual({ code, address: "https://team.example" });
    expect(readAvalonRecoverySaved(code)).toEqual({ code, address: null });
    expect(readAvalonRecoverySaved("https://team.example/pair")).toBeNull();
  });

  it("says where it works when only the host's own computer can open the address", () => {
    const page = avalonRecoveryPage({
      publicUrl: undefined,
      httpBaseUrl: "http://127.0.0.1:3773/",
    });
    expect(avalonRecoverySaved(code, page)).toContain("on Avalon Flow's computer");
  });
});

describe("avalonRecoverySignInLink", () => {
  it("spends the owner's credential on the pairing page and a teammate's as a join link", () => {
    expect(
      avalonRecoverySignInLink("https://team.example", {
        signIn: "pair",
        credential: "a+b/INVENTED",
      }),
    ).toBe("https://team.example/pair#token=a%2Bb%2FINVENTED");
    expect(
      avalonRecoverySignInLink("https://team.example", {
        signIn: "invite",
        credential: "org.invite.INVENTED",
      }),
    ).toBe("https://team.example/kin/invite#org.invite.INVENTED");
  });
});

describe("redeemAvalonRecoveryCode's address", () => {
  it("sends a code only over https, or plain http on a private network", async () => {
    for (const address of ["http://team.example.org", "ftp://team.example.org", "file:///x"]) {
      const host = answering(200);
      expect(await redeemAvalonRecoveryCode(address, "x", host.fetchFn)).toEqual({
        ok: false,
        problem: AVALON_RECOVERY_COPY.insecure,
      });
      expect(host.asked).toEqual([]);
    }
    for (const address of [
      "http://192.168.1.20:3773",
      "http://studio.local",
      "https://team.example.org",
    ]) {
      const host = answering(400);
      await redeemAvalonRecoveryCode(address, "x", host.fetchFn);
      expect(host.asked).toHaveLength(1);
    }
  });
});

describe("continueAvalonRecovery", () => {
  const steps = (
    pairing: Array<{ ok: boolean; error: string | null }>,
    again: AvalonRecoveryAnswer = { ok: true, ...owner },
  ) => {
    const paired: Array<string> = [];
    const joined: Array<string> = [];
    return {
      paired,
      joined,
      pair: async (url: string) => {
        paired.push(url);
        return pairing.shift() ?? { ok: true, error: null };
      },
      join: (link: string) => void joined.push(link),
      again: async (): Promise<AvalonRecoveryAnswer> => again,
    };
  };
  const owner = {
    origin: "https://team.example",
    result: { signIn: "pair", credential: "pairing-INVENTED" },
  } as const;

  it("pairs the owner's phone in place, so a store build never drops the link", async () => {
    const phone = steps([{ ok: false, error: "Couldn't pair." }]);
    // Refused once: the sign-in stays open, so Continue pairs again with the same link.
    expect(await continueAvalonRecovery(owner, phone)).toEqual({
      ok: false,
      error: "Couldn't pair.",
    });
    expect(await continueAvalonRecovery(owner, phone)).toEqual({ ok: true });
    const link = "https://team.example/pair#token=pairing-INVENTED";
    expect(phone.paired).toEqual([link, link]);
    expect(phone.joined).toEqual([]);
  });

  it("pairs with a fresh credential when the first was spent and its answer lost", async () => {
    const fresh = { signIn: "pair", credential: "pairing-AGAIN" } as const;
    const phone = steps([{ ok: false, error: "Used." }], {
      ok: true,
      origin: owner.origin,
      result: fresh,
    });
    expect(await continueAvalonRecovery(owner, phone)).toEqual({ ok: true });
    expect(phone.paired).toEqual([
      "https://team.example/pair#token=pairing-INVENTED",
      "https://team.example/pair#token=pairing-AGAIN",
    ]);
    // The host has nothing more for it: what the pairing said stands.
    const over = steps([{ ok: false, error: "Used." }], {
      ok: false,
      problem: AVALON_RECOVERY_COPY.wrong,
    });
    expect(await continueAvalonRecovery(owner, over)).toEqual({ ok: false, error: "Used." });
    expect(over.paired).toHaveLength(1);
    // The host couldn't be asked: that is the reason, not that the sign-in was used.
    const { locked } = AVALON_RECOVERY_COPY;
    const slowed = steps([{ ok: false, error: "Used." }], { ok: false, problem: locked });
    expect(await continueAvalonRecovery(owner, slowed)).toMatchObject({
      ok: false,
      problem: locked,
    });
  });

  it("sends a teammate's join link to the join screen", async () => {
    const phone = steps([]);
    const teammate = {
      origin: "https://team.example",
      result: { signIn: "invite", credential: "org.invite.INVENTED" },
    } as const;
    expect(await continueAvalonRecovery(teammate, phone)).toEqual({ ok: true });
    expect(phone.joined).toEqual(["https://team.example/kin/invite#org.invite.INVENTED"]);
    expect(phone.paired).toEqual([]);
  });
});

describe("avalonRecoveryPairPage", () => {
  it("reads a typed host address as its https sign-in page, dropping anything after the host", () => {
    for (const typed of [
      "team.example",
      "  https://team.example/  ",
      "//team.example",
      "https://team.example/kin/invite#org.invite.INVENTED",
      "team.example/pair?token=INVENTED#token=INVENTED",
    ])
      expect(avalonRecoveryPairPage(typed)).toEqual({
        _tag: "Page",
        url: "https://team.example/pair",
        origin: "https://team.example",
      });
    expect(avalonRecoveryPairPage("Team.Example:8443")).toEqual({
      _tag: "Page",
      url: "https://team.example:8443/pair",
      origin: "https://team.example:8443",
    });
  });

  it("refuses http and every other scheme, so the code is typed only over https", () => {
    for (const typed of [
      "http://team.example",
      "http://192.168.1.20:3773",
      "http://localhost:3773",
      "ftp://team.example",
      "ws://team.example",
    ])
      expect(avalonRecoveryPairPage(typed)).toEqual({ _tag: "Insecure" });
  });

  it("refuses what isn't an address", () => {
    for (const typed of [
      "",
      "   ",
      "team example",
      "javascript:alert(1)",
      "mailto:owner@team.example",
      "https://owner:pw@team.example",
      "https://",
    ])
      expect(avalonRecoveryPairPage(typed)).toEqual({ _tag: "NotAnAddress" });
  });

  it("never reads a mistyped scheme, a backslash or a hidden character as a host", () => {
    for (const typed of [
      "https:/team.example",
      "https:\\\\team.example",
      "\u200bhttps://team.example",
      "team\u200b.example",
      "javascript:/alert(1)",
      "data:/text/html,x",
      "\\\\team.example",
      "https://@team.example",
      "@team.example",
      ":@team.example",
      `${"a".repeat(300)}.example`,
    ])
      expect(avalonRecoveryPairPage(typed)).toEqual({ _tag: "NotAnAddress" });
    for (const typed of ["http:/team.example", "HTTP:team.example"])
      expect(avalonRecoveryPairPage(typed)).toEqual({ _tag: "Insecure" });
    expect(avalonRecoveryPairPage("localhost:3773/pair")).toEqual({
      _tag: "Page",
      url: "https://localhost:3773/pair",
      origin: "https://localhost:3773",
    });
  });
});
