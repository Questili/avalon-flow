import type { AvalonChatId, AvalonMessageId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  avalonLookupOutsideFavicon,
  avalonLookupOutsideMedia,
  avalonNormalizeOutsideMediaAddress,
  type AvalonOutsideMediaItem,
} from "@t3tools/contracts/avalonOutsideMedia";
import type { AvalonOutsideMediaIssueInput } from "@t3tools/contracts/avalonOutsideMediaRpcs";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "./avalonAccess.ts";
import type { avalonGuardedRead } from "./avalonClient.ts";
import { avalonLinkLabel, avalonSafeWebUrl } from "./avalonLinks.ts";

/**
 * Where an outside picture, video, audio file or site icon is shown. Only a message loads one: it
 * carries the server's decision for each address it holds. Anywhere else (`none`) shows the
 * address as a link, because the server signs only an address it can find in a message.
 */
export type AvalonOutsideMediaPlace =
  | {
      readonly _tag: "message";
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly messageId: AvalonMessageId;
      readonly items: ReadonlyArray<AvalonOutsideMediaItem> | undefined;
    }
  /** A reply still being written: the server hasn't decided yet, so nothing loads until it lands. */
  | { readonly _tag: "unsent" }
  | { readonly _tag: "none" };

/** How an outside address shows: from our server now, after a tap, or not at all. */
export type AvalonOutsideMediaPlan =
  | { readonly _tag: "listed"; readonly url: string }
  /** Waits for a tap; the tap asks our server for a url, which it signs only for a tap. */
  | { readonly _tag: "tap"; readonly input: AvalonOutsideMediaIssueInput }
  | { readonly _tag: "ask"; readonly input: AvalonOutsideMediaIssueInput }
  | { readonly _tag: "hold" }
  | { readonly _tag: "refused"; readonly problem: AvalonOutsideMediaProblem };

export type AvalonOutsideMediaProblem =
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
export function avalonOutsideMediaPlan(
  place: AvalonOutsideMediaPlace,
  rawAddress: string,
): AvalonOutsideMediaPlan {
  const address = avalonNormalizeOutsideMediaAddress(rawAddress);
  if (address === null || refusedAhead(address)) return { _tag: "refused", problem: "notPublic" };
  switch (place._tag) {
    case "message": {
      const item = avalonLookupOutsideMedia(place.items, address);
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
export function avalonOutsideFaviconPlan(
  place: AvalonOutsideMediaPlace,
  host: string,
): AvalonOutsideMediaPlan | null {
  if (place._tag !== "message") return null;
  const item = avalonLookupOutsideFavicon(place.items, host);
  return item?.load !== "auto" || item.url === undefined ? null : { _tag: "listed", url: item.url };
}

/**
 * What to ask our server for, if anything: an address the message doesn't list yet, or one that
 * waits for a tap once it is tapped. A tapped ask is the only one our server signs a tap address for.
 */
export function avalonOutsideMediaAsk(
  plan: AvalonOutsideMediaPlan | null,
  tapped: boolean,
): AvalonOutsideMediaIssueInput | null {
  if (plan?._tag !== "ask" && plan?._tag !== "tap") return null;
  if (tapped) return { ...plan.input, tapped: true };
  return plan._tag === "ask" ? plan.input : null;
}

/**
 * Why our server did not send the file, read from its status. Our server answers 403 only for an
 * address it won't fetch, 415 for a file that isn't media, 502 when the outside site failed and
 * 504 when it was too slow; 404 is an expired or withdrawn signed address.
 */
export function avalonOutsideMediaProblem(status: number | null): AvalonOutsideMediaProblem {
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

/** Whether asking our server again could show it: the others are its answer about the address. */
export const avalonOutsideMediaCanRetry = (problem: AvalonOutsideMediaProblem): boolean =>
  problem === "unreachable" ||
  problem === "timedOut" ||
  problem === "gone" ||
  problem === "unplayable";

/** Plain reasons a person reads under the address. Large files are never refused; they stream. */
export const AVALON_OUTSIDE_MEDIA_COPY = {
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
export function makeAvalonOutsideMedia<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  guardedRead: typeof avalonGuardedRead,
) {
  const issue = createAvalonRpcCommand(runtime, {
    label: "avalon:outside-media:issue",
    tag: "avalon.media.issueUrl",
  });
  const readIssue = guardedRead(issue);
  return {
    outsideMediaUrl: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:outside-media",
      execute: Effect.fn("AvalonClient.outsideMediaUrl")(function* (
        input: AvalonOutsideMediaIssueInput,
      ) {
        return yield* readIssue(input);
      }),
      // A signed address lasts at least an hour; an expired one is asked again when it fails.
      staleTimeMs: 30 * 60_000,
    }),
  };
}

/** A posted message's place: its own decisions, and its ids to ask for one it doesn't list yet. */
export function avalonMessageOutsideMedia(message: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly messageId: AvalonMessageId;
  readonly outsideMedia?: ReadonlyArray<AvalonOutsideMediaItem> | undefined;
}): AvalonOutsideMediaPlace {
  return {
    _tag: "message",
    orgId: message.orgId,
    chatId: message.chatId,
    messageId: message.messageId,
    items: message.outsideMedia,
  };
}

const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/;
const INLINE_LINK = /(?<!!)\[([^[\]\n]+)\]\(\s*<?([^)\s>]+)/g;
const REFERENCE_LINK = /(?<!!)\[([^[\]\n]+)\]\[([^[\]\n]*)\]/g;
const REFERENCE_DEFINITION = /^[ \t]{0,3}\[([^[\]]+)\]:[ \t]*<?([^>\s]+)/gm;
const referenceKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A message's link text, with the real host after it (`Invoice · pay.example`) wherever the link's
 * site isn't one the server trusts to load by itself: the words an agent wrote after reading
 * outside text are not the person's own, so a label can't hide where a tap goes.
 */
export function avalonLinkHostsShown(markdown: string, place: AvalonOutsideMediaPlace): string {
  if (place._tag !== "message" || (!markdown.includes("](") && !markdown.includes("][")))
    return markdown;
  const targets = new Map<string, string>();
  for (const definition of markdown.matchAll(REFERENCE_DEFINITION))
    targets.set(referenceKey(definition[1]!), definition[2]!);
  const shown = (label: string, href: string | undefined) => {
    const url = href === undefined ? null : avalonSafeWebUrl(href);
    if (url === null) return label;
    return avalonLookupOutsideFavicon(place.items, url.hostname)?.load === "auto"
      ? label
      : avalonLinkLabel(label, url);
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
