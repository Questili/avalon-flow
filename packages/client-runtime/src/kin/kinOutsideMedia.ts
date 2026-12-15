import {
  kinLookupOutsideFavicon,
  kinLookupOutsideMedia,
  kinNormalizeOutsideMediaAddress,
  type KinChatId,
  type KinMessageId,
  type KinOrgId,
  type KinOutsideMediaIssueInput,
  type KinOutsideMediaItem,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createKinQueryAtomFamily, createKinRpcCommand } from "./kinAccess.ts";
import type { kinGuardedRead } from "./kinClient.ts";
import { kinLinkLabel, kinSafeWebUrl } from "./kinLinks.ts";

/**
 * Where an outside picture, video, audio file or site icon is shown. Only a message loads one: it
 * carries the server's decision for each address it holds. Anywhere else (`none`) shows the
 * address as a link, because the server signs only an address it can find in a message.
 */
export type KinOutsideMediaPlace =
  | {
      readonly _tag: "message";
      readonly orgId: KinOrgId;
      readonly chatId: KinChatId;
      readonly messageId: KinMessageId;
      readonly items: ReadonlyArray<KinOutsideMediaItem> | undefined;
    }
  /** A reply still being written: the server hasn't decided yet, so nothing loads until it lands. */
  | { readonly _tag: "unsent" }
  | { readonly _tag: "none" };

/** How an outside address shows: from our server now, after a tap, or not at all. */
export type KinOutsideMediaPlan =
  | { readonly _tag: "listed"; readonly url: string }
  /** Waits for a tap; the tap asks our server for a url, which it signs only for a tap. */
  | { readonly _tag: "tap"; readonly input: KinOutsideMediaIssueInput }
  | { readonly _tag: "ask"; readonly input: KinOutsideMediaIssueInput }
  | { readonly _tag: "hold" }
  | { readonly _tag: "refused"; readonly problem: KinOutsideMediaProblem };

export type KinOutsideMediaProblem =
  | "notHere"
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
      const input = {
        _tag: "message",
        orgId: place.orgId,
        chatId: place.chatId,
        messageId: place.messageId,
        address: item?.address ?? address,
        mediaKind: "media",
      } as const;
      if (item?.load === "tap") return { _tag: "tap", input };
      if (item?.url !== undefined) return { _tag: "listed", url: item.url };
      // Not on the message yet (still arriving): the server decides, as it would have listed it.
      return { _tag: "ask", input };
    }
    case "unsent":
      return { _tag: "hold" };
    case "none":
      return { _tag: "refused", problem: "notHere" };
  }
}

/**
 * The plan for a link's site icon: only one a message's server listed to load now. An icon never
 * waits for a tap; anywhere else it stays the plain link glyph.
 */
export function kinOutsideFaviconPlan(
  place: KinOutsideMediaPlace,
  host: string,
): KinOutsideMediaPlan | null {
  if (place._tag !== "message") return null;
  const item = kinLookupOutsideFavicon(place.items, host);
  return item?.load !== "auto" || item.url === undefined ? null : { _tag: "listed", url: item.url };
}

/**
 * What to ask our server for, if anything: an address the message doesn't list yet, or one that
 * waits for a tap once it is tapped. A tapped ask is the only one our server signs a tap address for.
 */
export function kinOutsideMediaAsk(
  plan: KinOutsideMediaPlan | null,
  tapped: boolean,
): KinOutsideMediaIssueInput | null {
  if (plan?._tag !== "ask" && plan?._tag !== "tap") return null;
  if (tapped) return { ...plan.input, tapped: true };
  return plan._tag === "ask" ? plan.input : null;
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
    notHere: msg("Outside pictures, video and audio load only in chat messages; here it's a link."),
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
  /** A page an agent built (a visual) after reading outside content: the same tap, for the page. */
  page: {
    waits: msg(
      "An agent made this after reading outside content, so it loads nothing from outside until you allow it.",
    ),
    load: msg("Load outside content"),
    failed: msg("Couldn't load it."),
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

const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/;
const INLINE_LINK = /(?<!!)\[([^\]\n]+)\]\(\s*<?([^)\s>]+)/g;
const REFERENCE_LINK = /(?<!!)\[([^\]\n]+)\]\[([^\]\n]*)\]/g;
const REFERENCE_DEFINITION = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]*<?([^>\s]+)/gm;
const referenceKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A message's link text, with the real host after it (`Invoice · pay.example`) wherever the link's
 * site isn't one the server trusts to load by itself: the words an agent wrote after reading
 * outside text are not the person's own, so a label can't hide where a tap goes.
 */
export function kinLinkHostsShown(markdown: string, place: KinOutsideMediaPlace): string {
  if (place._tag !== "message" || (!markdown.includes("](") && !markdown.includes("][")))
    return markdown;
  const targets = new Map<string, string>();
  for (const definition of markdown.matchAll(REFERENCE_DEFINITION))
    targets.set(referenceKey(definition[1]!), definition[2]!);
  const shown = (label: string, href: string | undefined) => {
    const url = href === undefined ? null : kinSafeWebUrl(href);
    if (url === null) return label;
    return kinLookupOutsideFavicon(place.items, url.hostname)?.load === "auto"
      ? label
      : kinLinkLabel(label, url);
  };
  return markdown
    .split(CODE)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            .replace(INLINE_LINK, (match, label: string, href: string) =>
              match.replace(`[${label}]`, `[${shown(label, href)}]`),
            )
            .replace(
              REFERENCE_LINK,
              (match, label: string, reference: string) =>
                `[${shown(label, targets.get(referenceKey(reference === "" ? label : reference)))}]${match.slice(label.length + 2)}`,
            ),
    )
    .join("");
}
