import { expect, it } from "vite-plus/test";

import {
  buildAvalonJoinAppLink,
  inspectAvalonJoinLink,
  inspectAvalonPairingAppLink,
  avalonJoinFragmentAsQuery,
  avalonJoinOpenInAppLink,
  avalonPairOpenInAppLink,
  readAvalonJoinLink,
  resolveAvalonInviteTarget,
} from "./avalonJoinLink.ts";
import { resolveRemotePairingTarget } from "./remote.ts";

it("reads a teammate's invite link as an invite, never as a pairing code", () => {
  expect(
    resolveAvalonInviteTarget("https://remote.example.com/avalon/invite#org.invite.secret"),
  ).toEqual({
    credential: "org.invite.secret",
    httpBaseUrl: "https://remote.example.com/",
    wsBaseUrl: "wss://remote.example.com/",
  });
  const pairingUrl = "https://remote.example.com/avalon/invite#token=pairing-token";
  expect(resolveAvalonInviteTarget(pairingUrl)).toBeNull();
  expect(
    resolveRemotePairingTarget({
      pairingUrl,
    }),
  ).toMatchObject({ credential: "pairing-token" });
});

it("finds a teammate's join link however it arrives, and nothing else", () => {
  const link = "https://avalon.example.com/avalon/invite#org.invite.secret";
  expect(readAvalonJoinLink(link)).toBe(link);
  expect(readAvalonJoinLink(`  Hi Maya, join here: ${link}. See you there!\n`)).toBe(link);
  expect(readAvalonJoinLink(`<${link}>`)).toBe(link);
  // What the invite page hands the phone app, on the scheme the host names.
  expect(buildAvalonJoinAppLink("kin", link)).toBe(
    `kin://kin/join?link=${encodeURIComponent(link)}`,
  );
  expect(buildAvalonJoinAppLink("kin-dev", link)).toMatch(/^kin-dev:\/\/kin\/join\?link=/);
  // This build reads its own app channels' schemes; a branded build reads its own instead.
  expect(readAvalonJoinLink(buildAvalonJoinAppLink("t3code", link))).toBe(link);
  expect(readAvalonJoinLink(buildAvalonJoinAppLink("t3code-dev", link))).toBe(link);
  expect(readAvalonJoinLink(buildAvalonJoinAppLink("kin", link))).toBeNull();

  expect(readAvalonJoinLink("")).toBeNull();
  expect(readAvalonJoinLink("avalon.example.com")).toBeNull();
  expect(readAvalonJoinLink("https://avalon.example.com/avalon/invite")).toBeNull();
  expect(
    readAvalonJoinLink("https://avalon.example.com/avalon/invite#token=pairing-token"),
  ).toBeNull();
  expect(readAvalonJoinLink("https://avalon.example.com/pair#token=pairing-token")).toBeNull();
  expect(
    readAvalonJoinLink("t3code://pair?pairingUrl=https%3A%2F%2Favalon.example.com"),
  ).toBeNull();
  expect(readAvalonJoinLink(`t3code://avalon/other?link=${encodeURIComponent(link)}`)).toBeNull();
  expect(
    readAvalonJoinLink("javascript://avalon.example.com/avalon/invite#org.invite.secret"),
  ).toBeNull();
});

it("takes an invite sent before the rename", () => {
  const old = "https://avalon.example.com/kin/invite#org.invite.secret";
  expect(readAvalonJoinLink(old)).toBe(old);
  expect(readAvalonJoinLink(buildAvalonJoinAppLink("t3code", old))).toBe(old);
  expect(resolveAvalonInviteTarget(old)).not.toBeNull();
});

it.each([
  ["userinfo before another host", "https://team.example@evil.example/avalon/invite#s1"],
  ["look-alike host with encoded userinfo", "https://te%61m.example@evil.example/avalon/invite#s1"],
  ["empty userinfo", "https://@team.example/avalon/invite#s1"],
  [
    "two different links",
    "Old: https://evil.example/avalon/invite#s2 New: https://team.example/avalon/invite#s1",
  ],
  [
    "the same link twice",
    "https://team.example/avalon/invite#s1 https://team.example/avalon/invite#s1",
  ],
  ["a join link and a web link", "https://team.example/avalon/invite#s1 https://team.example/"],
  ["query", "https://team.example/avalon/invite?next=x#s1"],
  ["empty query", "https://team.example/avalon/invite?#s1"],
  ["a normalized path", "https://team.example/other/../avalon/invite#s1"],
  ["a fragment with another parameter", "https://team.example/avalon/invite#s1&next=x"],
  ["public HTTP", "http://203.0.113.7/avalon/invite#s1"],
  [
    "wrapper with extra fields",
    buildAvalonJoinAppLink("t3code", "https://team.example/avalon/invite#s1") + "&next=x",
  ],
  [
    "nested wrapper",
    buildAvalonJoinAppLink(
      "t3code",
      buildAvalonJoinAppLink("t3code", "https://team.example/avalon/invite#s1"),
    ),
  ],
  [
    "text in wrapper",
    buildAvalonJoinAppLink("t3code", "Join here: https://team.example/avalon/invite#s1"),
  ],
])("refuses %s", (_case, text) => {
  expect(readAvalonJoinLink(text)).toBeNull();
});

it.each([
  ["https://team.example/avalon/invite#s1 https://elsewhere.example/", "Ambiguous"],
  ["https://team.example/avalon/invite#s1,https://elsewhere.example/", "Ambiguous"],
  ["ftp://elsewhere.example/file https://team.example/avalon/invite#s1", "Ambiguous"],
  ["http://team.example/avalon/invite#s1", "Insecure"],
  ["http://localhost.example.com/avalon/invite#s1", "Insecure"],
  ["http://10.0.0.1.example.com/avalon/invite#s1", "Insecure"],
  ["http://team.ts.net.example.com/avalon/invite#s1", "Insecure"],
  ["http://[2606:4700::1111]/avalon/invite#s1", "Insecure"],
  ["http://127.0.0.1@example.com/avalon/invite#s1", "Invalid"],
  ["https://team.example@elsewhere.example/avalon/invite#s1", "Invalid"],
])("reports why %s cannot be used", (text, tag) => {
  expect(inspectAvalonJoinLink(text)._tag).toBe(tag);
  expect(resolveAvalonInviteTarget(text)).toBeNull();
});

it.each([
  ["loopback name", "localhost:3773"],
  ["loopback IPv4", "127.0.0.1:3773"],
  ["loopback IPv6", "[::1]:3773"],
  ["private IPv4 (10/8)", "10.0.0.1"],
  ["private IPv4 (172.16/12)", "172.16.0.1"],
  ["private IPv4 (192.168/16)", "192.168.1.20:3773"],
  ["IPv6 unique local", "[fd12::b]"],
  ["IPv4 link-local", "169.254.1.5"],
  ["IPv6 link-local", "[fe80::1234]"],
  ["Tailscale IPv4", "100.64.0.1"],
  ["Tailscale IPv6", "[fd7a:115c:a1e0::1]"],
  ["Tailscale MagicDNS", "avalon.team.ts.net"],
  ["mDNS name", "avalon.local"],
  ["bare hostname", "avalon"],
])("accepts HTTP on %s", (_case, host) => {
  const link = `http://${host}/avalon/invite#s1`;
  expect(readAvalonJoinLink(link)).toBe(link);
  expect(inspectAvalonJoinLink(link, { exact: true })._tag).toBe("Link");
  expect(readAvalonJoinLink(buildAvalonJoinAppLink("t3code-dev", link))).toBe(link);
  expect(resolveAvalonInviteTarget(link)).toEqual({
    credential: "s1",
    httpBaseUrl: `http://${host}/`,
    wsBaseUrl: `ws://${host}/`,
  });
});

it("opens Avalon Flow's app by its hosted address, with the invite only in the fragment", () => {
  const link = "https://avalon.example.com/kin/invite#org.invite.secret";
  // The page calls itself /avalon/invite; an app from before the rename reads only /kin/invite.
  const page = "https://avalon.example.com/avalon/invite#org.invite.secret";
  const opened = avalonJoinOpenInAppLink("kin", page);
  expect(opened).toBe(`https://app.avalonflow.app/kin/join#link=${encodeURIComponent(link)}`);
  expect(new URL(opened).search).toBe("");
  expect(inspectAvalonJoinLink(opened, { exact: true })).toEqual({
    _tag: "Link",
    url: link,
    origin: "https://avalon.example.com",
  });
  expect(readAvalonJoinLink(`Join: ${opened}`)).toBe(link);
  // A fork that brands its own app keeps its scheme.
  expect(avalonJoinOpenInAppLink("acme", page)).toBe(buildAvalonJoinAppLink("acme", link));
  expect(avalonJoinFragmentAsQuery(`/kin/join${new URL(opened).hash}`)).toBe(
    `kin/join?link=${encodeURIComponent(link)}`,
  );
  expect(avalonJoinFragmentAsQuery("/kin/join?link=x")).toBe("/kin/join?link=x");
});

it.each([
  // The secret must never be in the query, where it reaches the web host.
  `https://app.avalonflow.app/kin/join?link=${encodeURIComponent("https://avalon.example.com/avalon/invite#s1")}`,
  `https://evil.example/kin/join#link=${encodeURIComponent("https://avalon.example.com/avalon/invite#s1")}`,
  `http://app.avalonflow.app/kin/join#link=${encodeURIComponent("https://avalon.example.com/avalon/invite#s1")}`,
  `https://app.avalonflow.app/kin/join#link=${encodeURIComponent("https://avalon.example.com/avalon/invite#s1")}&next=x`,
  `https://app.avalonflow.app/kin/join#link=${encodeURIComponent("https://avalon.example.com/pair#token=t")}`,
  `https://user@app.avalonflow.app/kin/join#link=${encodeURIComponent("https://avalon.example.com/avalon/invite#s1")}`,
])("does not read %s as an invite", (opened) => {
  expect(inspectAvalonJoinLink(opened, { exact: true })._tag).not.toBe("Link");
});

it("carries a pairing link to the app in the fragment and reads the same link back", () => {
  const link = "https://avalon.example.com/pair#token=AAAABBBB2222";
  const read = {
    _tag: "Link",
    url: link,
    origin: "https://avalon.example.com",
    token: "AAAABBBB2222",
  };
  expect(inspectAvalonPairingAppLink(link)).toEqual(read);
  const opened = avalonPairOpenInAppLink("kin", link)!;
  expect(opened).toBe(`https://app.avalonflow.app/kin/join#link=${encodeURIComponent(link)}`);
  expect(new URL(opened).search).toBe("");
  expect(inspectAvalonPairingAppLink(opened)).toEqual(read);
  expect(inspectAvalonJoinLink(opened, { exact: true })._tag).toBe("Invalid");
  expect(avalonPairOpenInAppLink("t3code-dev", link)).toBe(
    `t3code-dev://kin/join?link=${encodeURIComponent(link)}`,
  );
  expect(inspectAvalonPairingAppLink(avalonPairOpenInAppLink("t3code-dev", link)!)).toEqual(read);
  // The sign-in link of a computer on the same network has no certificate.
  const local = "http://192.168.1.20:3773/pair#token=abc";
  expect(inspectAvalonPairingAppLink(avalonPairOpenInAppLink("kin", local)!)).toMatchObject({
    _tag: "Link",
    url: local,
  });
});

it.each([
  ["public http", "http://team.example/pair#token=t", "Insecure"],
  ["public http by address", "http://203.0.113.7/pair#token=t", "Insecure"],
  ["userinfo", "https://user@team.example/pair#token=t", "Invalid"],
  ["empty userinfo", "https://@team.example/pair#token=t", "Invalid"],
  ["a normalized path", "https://team.example/other/../pair#token=t", "Invalid"],
  ["a path that normalizes elsewhere", "https://team.example/pair/../x#token=t", "Invalid"],
  ["a deeper path", "https://team.example/pair/x#token=t", "Invalid"],
  ["no token name", "https://team.example/pair#s1", "Invalid"],
  ["an empty token", "https://team.example/pair#token=", "Invalid"],
  ["no fragment", "https://team.example/pair", "Invalid"],
  ["a second fragment field", "https://team.example/pair#token=t&next=x", "Invalid"],
  ["an escaped token", "https://team.example/pair#token=%0a", "Invalid"],
  ["a query", "https://team.example/pair?host=evil.example#token=t", "Invalid"],
  ["a token in the query", "https://team.example/pair?token=t", "Invalid"],
  ["a trailing newline", "https://team.example/pair#token=t\n", "Invalid"],
  ["a control character", "https://team.example/pair#token=t\u0085", "Invalid"],
  ["another scheme", "javascript:alert(1)//https://team.example/pair#token=t", "Invalid"],
])("refuses a pairing link with %s, and one carried to the app", (_case, link, tag) => {
  expect(inspectAvalonPairingAppLink(link)._tag).not.toBe("Link");
  expect(
    inspectAvalonPairingAppLink(
      `https://app.avalonflow.app/kin/join#${new URLSearchParams({ link })}`,
    )._tag,
  ).toBe(tag);
  expect(inspectAvalonPairingAppLink(buildAvalonJoinAppLink("t3code", link))._tag).toBe(tag);
  expect(avalonPairOpenInAppLink("kin", link)).toBeNull();
});

it.each([
  `https://app.avalonflow.app/kin/join?link=${encodeURIComponent("https://team.example/pair#token=t")}`,
  `https://app.avalonflow.app/kin/join#link=${encodeURIComponent("https://team.example/pair#token=t")}&next=x`,
  `https://app.avalonflow.app/kin/join?next=x#link=${encodeURIComponent("https://team.example/pair#token=t")}`,
  `https://user@app.avalonflow.app/kin/join#link=${encodeURIComponent("https://team.example/pair#token=t")}`,
  `https://evil.example/kin/join#link=${encodeURIComponent("https://team.example/pair#token=t")}`,
  `http://app.avalonflow.app/kin/join#link=${encodeURIComponent("https://team.example/pair#token=t")}`,
  `${buildAvalonJoinAppLink("t3code", "https://team.example/pair#token=t")}&next=x`,
  buildAvalonJoinAppLink("other", "https://team.example/pair#token=t"),
  buildAvalonJoinAppLink(
    "t3code",
    buildAvalonJoinAppLink("t3code", "https://team.example/pair#token=t"),
  ),
  "https://team.example/avalon/invite#org.invite.secret",
])("does not read %s as a pairing link", (opened) => {
  expect(inspectAvalonPairingAppLink(opened)._tag).not.toBe("Link");
});
