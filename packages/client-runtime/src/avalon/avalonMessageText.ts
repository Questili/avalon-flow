import {
  ComposerContextId,
  avalonPageGist,
  avalonShowsGist,
  AVALON_FIGURE_SCHEME,
  type AvalonChatPreview,
  type AvalonMessage,
  type AvalonMessageLink,
} from "@t3tools/contracts";
import {
  formatComposerContextHref,
  parseComposerContextHref,
} from "@t3tools/shared/composerContextReferences";
import { avalonMessageEmbedFor, avalonMessageParts } from "@t3tools/shared/avalonDocBlocks";
import { avalonShortLabel } from "@t3tools/shared/avalonMentions";

import { avalonShutParts } from "./avalonReadDates.ts";

/** The text Copy gives: the body with each figure as its title in brackets. */
export const avalonMessageCopyText = (message: Pick<AvalonMessage, "body" | "embeds" | "ui">) =>
  avalonMessageText(message, (title) => `[${title}]`);

/** The body with each figure as its title, as `figure` writes it. */
export function avalonMessageText(
  message: Pick<AvalonMessage, "body" | "embeds" | "ui">,
  figure: (title: string) => string,
): string {
  return avalonMessageParts(message.body)
    .map((part) => {
      if (part.type === "text") return part.text.replace(/^\n+|\n+$/g, "");
      const { kind, info } = part.block;
      const embed = avalonMessageEmbedFor(message, part.block);
      const title =
        embed?._tag === "chart"
          ? embed.chart.title
          : embed?._tag === "visual" || embed?._tag === "ui"
            ? embed.title
            : info !== ""
              ? info
              : kind === "chart"
                ? "Chart"
                : kind === "ui"
                  ? "Figure"
                  : "Visual";
      return figure(title);
    })
    .join("\n\n");
}

const DRAFT_FIGURE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(${AVALON_FIGURE_SCHEME}[^)\\s]*\\)`, "g");

/** A reply still streaming: a figure it names shows as its title until the message posts. */
export const avalonDraftMarkdown = (text: string) =>
  text.replace(DRAFT_FIGURE, (_match, title: string) =>
    title.trim() === "" ? "*Figure*" : `*Figure: ${title.trim()}*`,
  );

// On the web a link rides T3's context-reference href, which its markdown keeps; the phone's
// renderer draws those as chips, so there it is a plain `avalon-link:<n>`.
const LINK_KIND = "avalon-link";
const PLAIN_LINK = /^avalon-link:(\d{1,3})$/;
export type AvalonLinkHref = "context" | "plain";
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const MARKDOWN_MARK = /[\\`*_~<>[\]]/g;

/** What a link reads as: a record's name in place of its key, cut to a readable length. */
const linkLabel = (link: AvalonMessageLink, written: string) => {
  const name = link.name?.replace(/\s+/g, " ").trim();
  if (name === undefined || name === "" || link.to._tag !== "record" || written !== link.text)
    return written;
  return avalonShortLabel(name).replace(MARKDOWN_MARK, (mark) => `\\${mark}`);
};

/** A link's hover: the key a name stands for, with the entry's line; nothing for a plain name. */
export const avalonLinkTitle = (link: AvalonMessageLink) =>
  link.name === undefined || link.to._tag !== "record"
    ? (link.note ?? undefined)
    : [link.text, link.note].filter((part) => part !== null).join(" · ");

/**
 * The body with each link's text, the first place it is written outside code and existing links,
 * made an in-app link, an entry's key written as its name. Longer texts go first, so "Orbit Dental
 * retainer" isn't cut by "Orbit Dental".
 */
export function avalonLinkedMarkdown(
  body: string,
  links: ReadonlyArray<AvalonMessageLink> | undefined,
  href: AvalonLinkHref = "context",
) {
  if (links === undefined || links.length === 0) return body;
  let out = "";
  let from = 0;
  for (const one of placeLinks(body, links)) {
    const target =
      href === "plain"
        ? `${LINK_KIND}:${one.index}`
        : formatComposerContextHref(LINK_KIND, ComposerContextId.make(String(one.index)));
    const written = body.slice(one.at, one.end);
    out += `${body.slice(from, one.at)}[${linkLabel(links[one.index]!, written)}](${target})`;
    from = one.end;
  }
  return out + body.slice(from);
}

const mentionAt = (body: string, at: number) =>
  body[at - 1] === "@" && (at === 1 || !/[\p{L}\p{N}_]/u.test(body[at - 2]!)) ? at - 1 : at;

/** Where each link goes in a text: the first place it is written outside code and links. */
export function placeLinks(body: string, links: ReadonlyArray<AvalonMessageLink>) {
  const taken = avalonShutParts(body).map((one) => ({ ...one, index: -1 }));
  const free = (at: number, end: number) => taken.every((one) => end <= one.at || at >= one.end);
  const order = links
    .map((link, index) => ({ link, index }))
    .filter(({ link }) => !/[[\]\n]/.test(link.text))
    .sort((a, b) => b.link.text.length - a.link.text.length);
  for (const { link, index } of order) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(link.text)}(?![\\p{L}\\p{N}])`, "gu");
    // A key or a number means one record wherever it is written; a title may be plain words later.
    const all = link.to._tag === "record" && /^(?=.*\d)\S+$/.test(link.text);
    for (const match of body.matchAll(pattern)) {
      const end = match.index + link.text.length;
      // `@Name` is one thing: the link takes its `@` too, so both read in one style.
      const at = mentionAt(body, match.index);
      if (!free(at, end)) continue;
      taken.push({ at, end, index });
      if (!all) break;
    }
  }
  return taken.filter((one) => one.index >= 0).sort((a, b) => a.at - b.at);
}

/** The link an in-app href made by `avalonLinkedMarkdown` stands for, or null for any other href. */
export function avalonLinkOf(
  href: string,
  links: ReadonlyArray<AvalonMessageLink> | undefined,
): AvalonMessageLink | null {
  const plain = PLAIN_LINK.exec(href)?.[1];
  if (plain !== undefined) return links?.[Number(plain)] ?? null;
  const reference = parseComposerContextHref(href);
  if (reference === null || reference.kind !== LINK_KIND) return null;
  return links?.[Number(reference.contextId)] ?? null;
}

/** The line a chat list shows for a message, still markdown: a structured one's first line of words. */
export function avalonMessageGistMarkdown(
  message: Pick<AvalonMessage, "author" | "body" | "status" | "embeds" | "ui">,
  preview?: AvalonChatPreview,
): string {
  if (preview !== undefined) return preview.gist;
  return avalonShowsGist(message.ui?.length ? { ...message, embeds: message.ui } : message)
    ? avalonPageGist(message.body)
    : message.body;
}
