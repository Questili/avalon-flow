import {
  kinLookupOutsideFavicon,
  kinLookupOutsideMedia,
  kinNormalizeOutsideMediaAddress,
  type KinChatId,
  type KinMessageId,
  type KinOrgId,
  type KinOutsideMediaIssueInput,
  type KinOutsideMediaItem,
  type KinOutsideMediaLoad,
} from "@t3tools/contracts";
import { isPublicFaviconHost } from "@t3tools/shared/hostClassification";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";

/**
 * Where an outside picture, video, audio file or site icon is shown. A message carries the
 * server's decision for each address; anything else asks the server for a signed address.
 */
export type KinOutsideMediaPlace =
  | {
      readonly _tag: "message";
      readonly orgId: KinOrgId;
      readonly chatId: KinChatId;
      readonly messageId: KinMessageId;
      readonly items: ReadonlyArray<KinOutsideMediaItem> | undefined;
    }
  | { readonly _tag: "mail"; readonly orgId: KinOrgId }
  /** A reply still being written: the server hasn't decided yet, so nothing loads until it lands. */
  | { readonly _tag: "unsent" }
  | { readonly _tag: "surface" };

/** How an outside address shows: from our server now, after a tap, or not at all. */
export type KinOutsideMediaPlan =
  | { readonly _tag: "listed"; readonly url: string; readonly load: KinOutsideMediaLoad }
  | { readonly _tag: "ask"; readonly input: KinOutsideMediaIssueInput }
  | { readonly _tag: "hold" }
  | { readonly _tag: "refused"; readonly problem: KinOutsideMediaProblem };

export type KinOutsideMediaProblem =
  | "notPublic"
  | "notMedia"
  | "unreachable"
  | "timedOut"
  | "gone"
  | "unplayable";

/**
 * Our server fetches only https on the standard port, so an `http:` or `:8443` address is refused
 * before anything is asked.
 */
function refusedAhead(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol !== "https:" || url.port !== "";
  } catch {
    return true;
  }
}

/** The plan for an outside media address (`kind: "media"`) in a place. */
export function kinOutsideMediaPlan(
  place: KinOutsideMediaPlace,
  rawAddress: string,
): KinOutsideMediaPlan {
  const address = kinNormalizeOutsideMediaAddress(rawAddress);
  if (address === null || refusedAhead(address)) return { _tag: "refused", problem: "notPublic" };
  switch (place._tag) {
    case "message": {
      const item = kinLookupOutsideMedia(place.items, address);
      if (item !== undefined) return { _tag: "listed", url: item.url, load: item.load };
      // Not on the message yet (still arriving): the server decides, as it would have listed it.
      return {
        _tag: "ask",
        input: {
          _tag: "message",
          orgId: place.orgId,
          chatId: place.chatId,
          messageId: place.messageId,
          address,
          mediaKind: "media",
        },
      };
    }
    case "unsent":
      return { _tag: "hold" };
    case "mail":
      return { _tag: "ask", input: { _tag: "mail", orgId: place.orgId, address } };
    case "surface":
      return { _tag: "ask", input: { _tag: "surface", address } };
  }
}

/**
 * The plan for a link's site icon. A message's icon shows only when the server listed it to load
 * now; an icon never waits for a tap, it stays the plain link glyph instead.
 */
export function kinOutsideFaviconPlan(
  place: KinOutsideMediaPlace,
  host: string,
): KinOutsideMediaPlan | null {
  if (place._tag === "unsent") return null;
  if (place._tag === "message") {
    const item = kinLookupOutsideFavicon(place.items, host);
    return item === undefined || item.load !== "auto"
      ? null
      : { _tag: "listed", url: item.url, load: "auto" };
  }
  return isPublicFaviconHost(host) ? { _tag: "ask", input: { _tag: "favicon", host } } : null;
}

/** The plan for an outside icon address (a tool's logo): always an image, never a tap. */
export function kinOutsideIconPlan(rawAddress: string): KinOutsideMediaPlan | null {
  const address = kinNormalizeOutsideMediaAddress(rawAddress);
  if (address === null || refusedAhead(address)) return null;
  if (!isPublicFaviconHost(new URL(address).hostname)) return null;
  return { _tag: "ask", input: { _tag: "favicon", url: address } };
}

/**
 * Why our server did not send the file, read from its status. Our server answers 403 only for an
 * address it won't fetch, 415 for a file that isn't media, 502 when the outside site failed and
 * 504 when it was too slow; 404 is an expired or withdrawn signed address.
 */
export function kinOutsideMediaProblem(status: number | null): KinOutsideMediaProblem {
  switch (status) {
    case 403:
      return "notPublic";
    case 415:
      return "notMedia";
    case 404:
      return "gone";
    case 504:
      return "timedOut";
    case null:
      return "unreachable";
    default:
      return status >= 200 && status < 300 ? "unplayable" : "unreachable";
  }
}

/** Plain reasons a person reads under the address. Large files are never refused; they stream. */
export const KIN_OUTSIDE_MEDIA_COPY = {
  problem: {
    notPublic: msg("Avalon Flow only loads outside media from public https addresses."),
    notMedia: msg("This address didn't send a picture, video or audio file."),
    unreachable: msg("Avalon Flow couldn't load this address."),
    timedOut: msg("The site took too long to answer."),
    gone: msg("This is no longer available to you here."),
    unplayable: msg("This file couldn't be shown here."),
  },
  waits: msg("An agent wrote this address after reading outside content, so it waits for you."),
  load: {
    image: msg("Load picture"),
    video: msg("Load video"),
    audio: msg("Load audio"),
  },
} as const;

/** Signed own-server addresses for outside media, read once per address and shared on screen. */
export function makeKinOutsideMedia<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof kinGuardedRead,
) {
  const issue = createKinRpcCommand(runtime, {
    label: "kin:outside-media:issue",
    tag: "kin.media.issueUrl",
  });
  const readIssue = guardedRead(issue);
  return {
    outsideMediaUrl: createKinQueryAtomFamily(runtime, {
      label: "kin:outside-media",
      execute: Effect.fn("KinClient.outsideMediaUrl")(function* (input: KinOutsideMediaIssueInput) {
        return yield* readIssue(input);
      }),
      // A signed address lasts at least an hour; an expired one is asked again when it fails.
      staleTimeMs: 30 * 60_000,
    }),
  };
}

/** A posted message's place: its own decisions, and its ids to ask for one it doesn't list yet. */
export function kinMessageOutsideMedia(message: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly messageId: KinMessageId;
  readonly outsideMedia?: ReadonlyArray<KinOutsideMediaItem> | undefined;
}): KinOutsideMediaPlace {
  return {
    _tag: "message",
    orgId: message.orgId,
    chatId: message.chatId,
    messageId: message.messageId,
    items: message.outsideMedia,
  };
}

export const KIN_UNSENT_OUTSIDE_MEDIA: KinOutsideMediaPlace = { _tag: "unsent" };
