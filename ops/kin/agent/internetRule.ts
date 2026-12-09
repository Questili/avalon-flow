import * as NodeNet from "node:net";

const CONTROL_OR_SPACE_PATTERN = /[\x00-\x1f\x7f\s]/;
const FORBIDDEN_HOST_CHARS = /[%/@\\?#]/;
const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS_PATTERN = /^\d+$/;
const MAX_DNS_NAME_LENGTH = 253;

// Added on top of sandbox-runtime's built-in loopback, link-local, metadata, multicast,
// broadcast, host-interface, and IPv4-mapped/NAT64-96 guards (amendment B3.3 + critique #5).
export const DENIED_RESOLVED_ADDRESSES: ReadonlyArray<string> = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "240.0.0.0/4",
  "0100::/64",
  "2001:0000::/32",
  "2001:db8::/32",
  "64:ff9b:1::/48",
  "fc00::/7",
  "fec0::/10",
];

export type HostClassification =
  | { readonly kind: "invalid" }
  | { readonly kind: "ip"; readonly address: string }
  | { readonly kind: "localhost" }
  | { readonly kind: "domain"; readonly host: string };

export function classifyHost(raw: string): HostClassification {
  if (typeof raw !== "string" || raw.length === 0) return { kind: "invalid" };
  if (CONTROL_OR_SPACE_PATTERN.test(raw) || FORBIDDEN_HOST_CHARS.test(raw)) {
    return { kind: "invalid" };
  }
  if (raw.startsWith(".") || raw.includes("..")) return { kind: "invalid" };

  let candidate = raw;
  const hasBracket = candidate.includes("[") || candidate.includes("]");
  if (hasBracket) {
    if (!candidate.startsWith("[") || !candidate.endsWith("]")) return { kind: "invalid" };
    candidate = candidate.slice(1, -1);
    if (candidate.length === 0 || candidate.includes("[") || candidate.includes("]")) {
      return { kind: "invalid" };
    }
    if (NodeNet.isIP(candidate) !== 6) return { kind: "invalid" };
  } else {
    if (candidate.endsWith(".")) {
      candidate = candidate.slice(0, -1);
      if (candidate.length === 0 || candidate.endsWith(".")) return { kind: "invalid" };
    }
    if (NodeNet.isIP(candidate) !== 0) {
      return { kind: "ip", address: canonicalizeIp(candidate) ?? candidate };
    }
  }

  let parsed: URL;
  try {
    const bracketed = candidate.includes(":") ? `[${candidate}]` : candidate;
    parsed = new URL(`http://${bracketed}`);
  } catch {
    return { kind: "invalid" };
  }

  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return { kind: "invalid" };
  }

  let out = parsed.hostname;
  if (out.startsWith("[") && out.endsWith("]")) {
    out = out.slice(1, -1);
  }

  if (NodeNet.isIP(out) !== 0) {
    return { kind: "ip", address: out };
  }

  // Re-check after UTS-46 normalization so full-width dots cannot smuggle `..` or extra trailing dots.
  if (out.startsWith(".") || out.includes("..")) return { kind: "invalid" };
  if (out.endsWith(".")) {
    out = out.slice(0, -1);
    if (out.length === 0 || out.endsWith(".")) return { kind: "invalid" };
  }

  if (NodeNet.isIP(out) !== 0) {
    return { kind: "ip", address: out };
  }

  out = out.toLowerCase();
  if (out.length === 0 || out.length > MAX_DNS_NAME_LENGTH) return { kind: "invalid" };

  const labels = out.split(".");
  for (const label of labels) {
    if (!DNS_LABEL_PATTERN.test(label)) return { kind: "invalid" };
  }

  const lastLabel = labels[labels.length - 1];
  if (lastLabel === undefined || ALL_DIGITS_PATTERN.test(lastLabel)) {
    return { kind: "invalid" };
  }

  if (out === "localhost" || out.endsWith(".localhost")) {
    return { kind: "localhost" };
  }

  return { kind: "domain", host: out };
}

function canonicalizeIp(ip: string): string | undefined {
  try {
    const bracketed = ip.includes(":") ? `[${ip}]` : ip;
    const hostname = new URL(`http://${bracketed}`).hostname;
    return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  } catch {
    return undefined;
  }
}

export function canonicalHost(raw: string): string | undefined {
  const result = classifyHost(raw);
  return result.kind === "domain" ? result.host : undefined;
}

export type DecideResult = true | { readonly allow: false; readonly reason: string };

const deny = (reason: string): DecideResult => ({ allow: false, reason });

export function decide(
  params: { readonly host: string; readonly port: number | undefined },
  ctx: { readonly hostNames: ReadonlySet<string> },
): DecideResult {
  const classified = classifyHost(params.host);
  if (classified.kind === "invalid") return deny("not a valid host name");
  if (classified.kind === "ip") return deny("use a host name, not an address");
  if (classified.kind === "localhost") return deny("this computer is not reachable");
  if (!classified.host.includes(".")) return deny("use a full host name");
  if (ctx.hostNames.has(classified.host)) return deny("this computer is not reachable");
  if (
    params.port === undefined ||
    !Number.isInteger(params.port) ||
    params.port < 1 ||
    params.port > 65535
  ) {
    return deny("bad port");
  }
  return true;
}

export function hostNamesForMachine(hostname: string): Set<string> {
  const names = new Set<string>();
  const trimmed = hostname.trim();
  if (!trimmed) return names;
  const canonical = canonicalHost(trimmed);
  if (canonical !== undefined) {
    names.add(canonical);
    const dot = canonical.indexOf(".");
    if (dot > 0) names.add(canonical.slice(0, dot));
  }
  return names;
}

export function validateTrustedDomain(
  entry: string,
  checkNetworkSchema: (candidate: string) => boolean,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (typeof entry !== "string" || entry.length === 0) {
    return { ok: false, reason: "empty domain entry" };
  }
  if (entry === "*" || entry.includes("/") || CONTROL_OR_SPACE_PATTERN.test(entry)) {
    return { ok: false, reason: "invalid domain pattern" };
  }

  let hostPart = entry;
  if (hostPart.startsWith("*.")) {
    hostPart = hostPart.slice(2);
    if (hostPart.includes("*")) return { ok: false, reason: "invalid wildcard pattern" };
  } else if (hostPart.includes("*")) {
    return { ok: false, reason: "wildcards are only allowed as a leading *." };
  }

  const colon = hostPart.lastIndexOf(":");
  if (colon !== -1 && !hostPart.includes("[") && !hostPart.includes("]")) {
    const maybePort = hostPart.slice(colon + 1);
    if (/^\d+$/.test(maybePort)) {
      const portNum = Number(maybePort);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
        return { ok: false, reason: "bad port in domain entry" };
      }
      hostPart = hostPart.slice(0, colon);
    }
  }

  const classified = classifyHost(hostPart);
  if (classified.kind === "ip") return { ok: false, reason: "IP addresses are not allowed" };
  if (classified.kind === "localhost") return { ok: false, reason: "localhost is not allowed" };
  if (classified.kind !== "domain") return { ok: false, reason: "not a valid host name" };
  if (!classified.host.includes(".")) return { ok: false, reason: "use a full host name" };

  if (!checkNetworkSchema(entry)) {
    return { ok: false, reason: "rejected by sandbox network schema" };
  }
  return { ok: true };
}
