import { KIN_RECOVERY_REDEEM_ROUTE } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { KIN_RECOVERY_COPY, kinRecoverySignInLink, redeemKinRecoveryCode } from "./kinRecovery.ts";

const answering = (status: number, body?: unknown) => {
  const asked: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), init });
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { asked, fetchFn };
};

describe("redeemKinRecoveryCode", () => {
  it("posts the code to the address typed, unfollowed, and hands back the sign-in", async () => {
    const host = answering(200, { signIn: "pair", credential: "pairing-INVENTED" });
    const answer = await redeemKinRecoveryCode("https://team.example/", "abcd-efgh", host.fetchFn);
    expect(host.asked).toHaveLength(1);
    expect(host.asked[0]!.url).toBe(`https://team.example${KIN_RECOVERY_REDEEM_ROUTE}`);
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
      redeemKinRecoveryCode("https://team.example", "x", answering(status).fetchFn);
    expect(await said(400)).toEqual({ ok: false, problem: KIN_RECOVERY_COPY.wrong });
    expect(await said(429)).toEqual({ ok: false, problem: KIN_RECOVERY_COPY.locked });
    // A redirect is not followed, so it is no answer at all.
    expect(await said(302)).toEqual({ ok: false, problem: KIN_RECOVERY_COPY.unreachable });
    expect(await said(502)).toEqual({ ok: false, problem: KIN_RECOVERY_COPY.unreachable });
    const offline = (async () => {
      throw new TypeError("offline");
    }) as typeof globalThis.fetch;
    expect(await redeemKinRecoveryCode("https://team.example", "x", offline)).toEqual({
      ok: false,
      problem: KIN_RECOVERY_COPY.unreachable,
    });
  });
});

describe("kinRecoverySignInLink", () => {
  it("spends the owner's credential on the pairing page and a teammate's as a join link", () => {
    expect(
      kinRecoverySignInLink("https://team.example", { signIn: "pair", credential: "a+b/INVENTED" }),
    ).toBe("https://team.example/pair#token=a%2Bb%2FINVENTED");
    expect(
      kinRecoverySignInLink("https://team.example", {
        signIn: "invite",
        credential: "org.invite.INVENTED",
      }),
    ).toBe("https://team.example/kin/invite#org.invite.INVENTED");
  });
});
