import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";

import { inspectAvalonJoinLink } from "./avalonJoinLink.ts";

/**
 * What asks a host whose invite a link is: the host's address, and the invite named by its secret's
 * digest. Asked before the person joins, so the secret itself stays on the device until they do.
 */
export function avalonInviteLookOf(link: string) {
  const read = inspectAvalonJoinLink(link);
  if (read._tag !== "Link") return null;
  const [orgId, inviteId, secret, ...rest] = new URL(read.url).hash.slice(1).split(".");
  if (!orgId || !inviteId || !secret || rest.length > 0) return null;
  return {
    origin: read.origin,
    look: { orgId, inviteId, digest: bytesToHex(sha256(new TextEncoder().encode(secret))) },
  };
}
