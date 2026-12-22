import { describe, expect, it } from "vite-plus/test";

import {
  DENIED_RESOLVED_ADDRESSES,
  canonicalHost,
  decide,
  hostNamesForMachine,
  validateTrustedDomain,
} from "./internetRule.ts";
import { NetworkConfigSchema } from "@anthropic-ai/sandbox-runtime";

const HOST_NAMES = hostNamesForMachine("builder-box.internal.example");

describe("ops/avalon/agent/internetRule", () => {
  it("refuses every hostile IP literal, localhost, double-dot, zone-id, and single-label spelling", () => {
    const hostile: ReadonlyArray<string> = [
      // Plain IPv4 and shorthand/octal/hex/decimal spellings
      "127.0.0.1",
      "127.0.0.1.",
      "127.0.0.1..",
      "127.1",
      "127.1.",
      "2130706433",
      "2130706433.",
      "0177.0.0.1",
      "0177.0.0.1.",
      "0x7f.1",
      "0x7f.1.",
      "0x7f000001",
      "0",
      "0.0.0.0",
      "169.254.169.254",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "8.8.8.8",
      // IPv6 literals, compressed, mapped, compatible, NAT64, zone ids
      "::1",
      "[::1]",
      "[0:0:0:0:0:0:0:1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:7f00:1]",
      "[::127.0.0.1]",
      "[64:ff9b::7f00:1]",
      "[fe80::1%eth0]",
      "fe80::1%eth0",
      "[::1].",
      // Localhost and double-dot bypasses (critique M1)
      "localhost",
      "LOCALHOST",
      "localhost.",
      "LOCALHOST.",
      "localhost..",
      "foo.localhost",
      "foo.localhost.",
      "foo.localhost..",
      "a.b.localhost",
      "localhost\u3002\u3002",
      "foo.localhost\u3002\u3002",
      // Single labels and machine hostnames
      "ip6-localhost",
      "intranet",
      "builder-box",
      "builder-box.internal.example",
      "BUILDER-BOX.INTERNAL.EXAMPLE.",
      // Malformed / control / punctuation
      "",
      ".",
      "..",
      ".example.com",
      "example.com..",
      "a..b.example.com",
      "bad host.com",
      "bad\nhost.com",
      "bad\u0000.example.com",
      "user@example.com",
      "example.com/path",
      "example.com?q=1",
      "example.com#frag",
      "1.2.3.4.5",
    ];

    for (const host of hostile) {
      const verdict = decide({ host, port: 443 }, { hostNames: HOST_NAMES });
      expect(verdict, `expected ${JSON.stringify(host)} to be denied`).not.toBe(true);
      if (verdict !== true) {
        expect(verdict.allow).toBe(false);
        expect(verdict.reason.length).toBeGreaterThan(0);
      }
    }
  });

  it("canonicalizes and allows public multi-label hostnames with valid ports", () => {
    expect(canonicalHost("EXAMPLE.COM.")).toBe("example.com");
    expect(canonicalHost("api.github.com")).toBe("api.github.com");
    expect(canonicalHost("bücher.example")).toBe("xn--bcher-kva.example");
    expect(canonicalHost("localhost")).toBeUndefined();
    expect(canonicalHost("localhost..")).toBeUndefined();
    expect(canonicalHost("foo.localhost..")).toBeUndefined();
    expect(canonicalHost("127.0.0.1")).toBeUndefined();
    expect(canonicalHost("127.0.0.1..")).toBeUndefined();
    expect(canonicalHost("[::1]")).toBeUndefined();
    expect(canonicalHost("::1")).toBeUndefined();

    for (const host of [
      "example.com",
      "EXAMPLE.COM.",
      "registry.npmjs.org",
      "api.github.com",
      "bücher.example",
    ]) {
      expect(decide({ host, port: 443 }, { hostNames: HOST_NAMES })).toBe(true);
    }

    for (const badPort of [0, -1, 65536, 1.5, Number.NaN]) {
      const verdict = decide({ host: "example.com", port: badPort }, { hostNames: HOST_NAMES });
      expect(verdict).toEqual({ allow: false, reason: "bad port" });
    }
  });

  it("includes extra non-public CIDRs (critique #5) and passes srt NetworkConfigSchema", () => {
    expect(DENIED_RESOLVED_ADDRESSES).toContain("10.0.0.0/8");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("172.16.0.0/12");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("192.168.0.0/16");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("100.64.0.0/10");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("192.88.99.0/24");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("0100::/64");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("2001:0000::/32");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("64:ff9b:1::/48");
    expect(DENIED_RESOLVED_ADDRESSES).toContain("fc00::/7");

    const parsed = NetworkConfigSchema.safeParse({
      allowedDomains: ["example.com"],
      deniedDomains: [],
      deniedResolvedAddresses: [...DENIED_RESOLVED_ADDRESSES],
      allowAllUnixSockets: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("validates trusted domain entries using public NetworkConfigSchema", () => {
    const check = (candidate: string) =>
      NetworkConfigSchema.safeParse({ allowedDomains: [candidate], deniedDomains: [] }).success;

    expect(validateTrustedDomain("registry.npmjs.org", check)).toEqual({ ok: true });
    expect(validateTrustedDomain("*.npmjs.org", check)).toEqual({ ok: true });
    expect(validateTrustedDomain("api.github.com:443", check)).toEqual({ ok: true });

    for (const bad of [
      "",
      "*",
      "*.com",
      "127.0.0.1",
      "127.0.0.1:3773",
      "localhost",
      "foo.localhost",
      "*.localhost",
      "localhost..",
      "[::1]",
      "singlelabel",
      "a.*.example.com",
    ]) {
      const res = validateTrustedDomain(bad, check);
      expect(res.ok, `expected ${JSON.stringify(bad)} to be rejected`).toBe(false);
    }
  });
});
