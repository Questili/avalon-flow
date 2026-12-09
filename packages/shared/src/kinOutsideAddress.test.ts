import { describe, expect, it } from "vite-plus/test";

import { kinLoadsFromOutside, kinResolvedAddress, kinUserInfo } from "./kinOutsideAddress.ts";

const LOCAL_HTTP = "http://localhost:5733/kin/env/org/chats";
const HOSTED_HTTPS = "https://app.t3.codes/kin/env/org/chats";

// Every spelling a browser turns into a request to the attacker, from the review and beyond.
const ATTACKER = [
  "https://attacker.example/p.png?d=secret",
  "http://attacker.example/p.png?d=secret",
  "//attacker.example/p.png?d=secret",
  "https:/\\attacker.example/p.png?d=secret",
  "https:\\\\attacker.example/p.png?d=secret",
  "http:\\\\attacker.example/p.png?d=secret",
  "/\\attacker.example/p.png?d=secret",
  "\\\\attacker.example/p.png?d=secret",
  "\\/attacker.example/p.png?d=secret",
  "HTTPS://Attacker.Example/p.png?d=secret",
  "HtTp:\\\\attacker.example/p.png?d=secret",
  "ht\ttps://attacker.example/p.png?d=secret",
  "https:/\n/attacker.example/p.png?d=secret",
  "/\t/attacker.example/p.png?d=secret",
  " \u0001\u001f https://attacker.example/p.png?d=secret \u0000",
  "https://attacker.example:443@localhost/x",
  "https://localhost.attacker.example/p.png",
  "ftp://attacker.example/p.png",
];

// Without `//`, a scheme that differs from the page's names a host; the page's own is its path.
const SCHEME_NO_SLASHES = [
  "https:/attacker.example/p.png?d=secret",
  "https:attacker.example/p.png?d=secret",
  "hTtPs:/attacker.example/p.png?d=secret",
  "h\nttps:attacker.example/p.png?d=secret",
  "\u000bhttps:/attacker.example/p.png?d=secret",
];
const HTTP_NO_SLASHES = [
  "http:/attacker.example/p.png?d=secret",
  "http:attacker.example/p.png?d=secret",
  "hTtP:/attacker.example/p.png?d=secret",
  "h\nttp:attacker.example/p.png?d=secret",
  "\u000bhttp:/attacker.example/p.png?d=secret",
];

describe("kinLoadsFromOutside", () => {
  it.each(SCHEME_NO_SLASHES)("%j is outside an http page and the phone", (address) => {
    expect(kinLoadsFromOutside(address, LOCAL_HTTP)).toBe(true);
    expect(kinLoadsFromOutside(address, null)).toBe(true);
    expect(kinResolvedAddress(address, HOSTED_HTTPS)?.origin).toBe("https://app.t3.codes");
    expect(kinLoadsFromOutside(address, HOSTED_HTTPS)).toBe(false);
  });

  it.each(HTTP_NO_SLASHES)("%j is outside an https page and the phone", (address) => {
    expect(kinLoadsFromOutside(address, HOSTED_HTTPS)).toBe(true);
    expect(kinLoadsFromOutside(address, null)).toBe(true);
    expect(kinLoadsFromOutside(address, LOCAL_HTTP)).toBe(false);
  });

  describe.each([
    ["a local http page", LOCAL_HTTP],
    ["the hosted https page", HOSTED_HTTPS],
    ["the phone (no page)", null],
  ])("on %s", (_where, page) => {
    it.each(ATTACKER)("%j is outside", (address) => {
      expect(kinLoadsFromOutside(address, page)).toBe(true);
    });

    it.each([
      "data:image/png;base64,iVBORw0KGgo=",
      "DATA:image/png;base64,iVBORw0KGgo=",
      " \tdata:image/png;base64,iVBORw0KGgo=",
      "blob:http://localhost:5733/4b1c",
    ])("%j is inline", (address) => {
      expect(kinLoadsFromOutside(address, page)).toBe(false);
    });

    it("an address that isn't one loads nothing by itself", () => {
      expect(kinLoadsFromOutside("http://[bad", page)).toBe(true);
    });
  });

  it.each(["/api/attachments/a1", "docs/chart.png", "?x=1", `${new URL(LOCAL_HTTP).origin}/a.png`])(
    "%j is the page's own on the web",
    (address) => {
      expect(kinLoadsFromOutside(address, LOCAL_HTTP)).toBe(false);
    },
  );

  it("an address on the local page's origin is outside the hosted page", () => {
    expect(kinLoadsFromOutside("http://localhost:5733/a.png", HOSTED_HTTPS)).toBe(true);
  });

  it.each([
    "/workspace/chart.png",
    "docs/chart.png",
    "file:///tmp/chart.png",
    "kin-file:doc-1/a.png",
    "C:\\repo\\diagram.png",
    "d:/repo/diagram.png",
  ])("%j is the app's own on the phone", (address) => {
    expect(kinLoadsFromOutside(address, null)).toBe(false);
  });

  it("resolves the address the browser would fetch", () => {
    expect(kinResolvedAddress("https:/\\attacker.example/p.png?d=1", LOCAL_HTTP)?.href).toBe(
      "https://attacker.example/p.png?d=1",
    );
    expect(kinResolvedAddress("http:attacker.example/p.png", HOSTED_HTTPS)?.href).toBe(
      "http://attacker.example/p.png",
    );
  });

  it("shows the user and password an address carries, as its link keeps them", () => {
    const shown = (address: string) => kinUserInfo(new URL(address));
    expect(shown("https://attacker.example/p.png")).toBe("");
    expect(shown("https://secret-4471@attacker.example/p.png")).toBe("secret-4471@");
    expect(shown("https://a:b@attacker.example/p.png")).toBe("a:b@");
  });
});
