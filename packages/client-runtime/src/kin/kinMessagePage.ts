// oxlint-disable effecttsgo/global-date -- A brief's greeting and date read the reader's local clock in React render.
import { kinNoteParts } from "./kinChatFeed.ts";
import {
  ComposerContextId,
  kinGreeting,
  kinIsGreeting,
  kinPageGist,
  kinIsBrief,
  kinPageSections,
  kinMessageShape,
  kinPlainBody,
  KIN_FIGURE_SCHEME,
  type KinChatPreview,
  type KinMessage,
  type KinMessageLink,
  type KinPageSection,
  kinWhenFormat,
} from "@t3tools/contracts";
import {
  formatComposerContextHref,
  parseComposerContextHref,
} from "@t3tools/shared/composerContextReferences";
import {
  kinMessageEmbedFor,
  kinMessageBlocks,
  kinMessageParts,
} from "@t3tools/shared/kinDocBlocks";

/**
 * How a message is drawn: a bubble, or a page (an agent's long or structured message, or one
 * holding figures, full width with real headings). A brief is a page under a greeting.
 */
export type KinMessageLayout = "bubble" | "page";

type Shaped = Pick<KinMessage, "author" | "body" | "form" | "status" | "embeds" | "ui">;

export function kinMessageLayout(message: Shaped): KinMessageLayout {
  return kinMessageShape(message.ui?.length ? { ...message, embeds: message.ui } : message);
}

/** A brief's greeting and date over its page; null for every other page. */
export function kinPageHead(
  message: Pick<KinMessage, "body" | "form" | "createdAt">,
  firstName: string | null,
) {
  return kinIsBrief(message.body, message.form) ? kinBriefHead(message.createdAt, firstName) : null;
}

/** The text Copy gives: the body with each figure as its title in brackets. */
export const kinMessageCopyText = (message: Pick<KinMessage, "body" | "embeds" | "ui">) =>
  kinMessageText(message, (title) => `[${title}]`);

/** The body with each figure as its title, as `figure` writes it. */
export function kinMessageText(
  message: Pick<KinMessage, "body" | "embeds" | "ui">,
  figure: (title: string) => string,
): string {
  return kinMessageParts(message.body)
    .map((part) => {
      if (part.type === "text") return part.text.replace(/^\n+|\n+$/g, "");
      const { kind, info } = part.block;
      const embed = kinMessageEmbedFor(message, part.block);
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

const DRAFT_FIGURE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(${KIN_FIGURE_SCHEME}[^)\\s]*\\)`, "g");

/** A reply still streaming: a figure it names shows as its title until the message posts. */
export const kinDraftMarkdown = (text: string) =>
  text.replace(DRAFT_FIGURE, (_match, title: string) =>
    title.trim() === "" ? "*Figure*" : `*Figure: ${title.trim()}*`,
  );

// On the web a link rides T3's context-reference href, which its markdown keeps; the phone's
// renderer draws those as chips, so there it is a plain `kin-link:<n>`.
const LINK_KIND = "kin-link";
const PLAIN_LINK = /^kin-link:(\d{1,3})$/;
export type KinLinkHref = "context" | "plain";
const FENCED = /^\s{0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^\s{0,3}\1[^\n]*$|(?![\s\S]))/gm;
const INLINE_CODE = /`[^`\n]*`/g;
// A block indented four spaces after a blank line, a heading or a rule is drawn as code, where a
// link shows as raw text. The heading or rule above it is not part of it.
const INDENTED_CODE =
  /(?:^|\n[ \t]*\n|(?<=(?:^|\n) {0,3}(?:#{1,6}(?:[ \t][^\n]*)?|(?:[-*_][ \t]*){3,}))\n)(?: {4}|\t)[^\n]*(?:\n(?:(?: {4}|\t)[^\n]*|[ \t]*(?=\n(?: {4}|\t))))*/g;
const MARKDOWN_LINK = /!?\[[^\]\n]*\]\([^)\n]*\)/g;
const BARE_URL = /<?https?:\/\/[^\s<>()]+>?/g;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const NAME_MAX = 40;
const MARKDOWN_MARK = /[\\`*_~<>[\]]/g;

/** What a link reads as: a record's name in place of its key, cut to a readable length. */
const linkLabel = (link: KinMessageLink, written: string) => {
  const name = link.name?.replace(/\s+/g, " ").trim();
  if (name === undefined || name === "" || link.to._tag !== "record" || written !== link.text)
    return written;
  const cut = name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name;
  return cut.replace(MARKDOWN_MARK, (mark) => `\\${mark}`);
};

/** A link's hover: the key a name stands for, with the entry's line; nothing for a plain name. */
export const kinLinkTitle = (link: KinMessageLink) =>
  link.name === undefined || link.to._tag !== "record"
    ? (link.note ?? undefined)
    : [link.text, link.note].filter((part) => part !== null).join(" · ");

/**
 * The body with each link's text, the first place it is written outside code and existing links,
 * made an in-app link, an entry's key written as its name. Longer texts go first, so "Orbit Dental
 * retainer" isn't cut by "Orbit Dental".
 */
export function kinLinkedMarkdown(
  body: string,
  links: ReadonlyArray<KinMessageLink> | undefined,
  href: KinLinkHref = "context",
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

/** Where each link goes: the first place its text is written outside code and links. */
function placeLinks(body: string, links: ReadonlyArray<KinMessageLink>) {
  const taken: Array<{ at: number; end: number; index: number }> = [];
  for (const pattern of [FENCED, INDENTED_CODE, INLINE_CODE, MARKDOWN_LINK, BARE_URL])
    for (const match of body.matchAll(pattern))
      taken.push({ at: match.index, end: match.index + match[0].length, index: -1 });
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

type KinNoticePart = {
  readonly text: string;
  readonly href: string | null;
  readonly link: KinMessageLink | null;
};
/**
 * A notice's line in parts, each opening a web address, what it names, or nothing. When all it names
 * is one thing, `whole` is that and the line opens it, so there is something bigger to tap.
 */
export function kinNoticeParts(
  text: string,
  links: ReadonlyArray<KinMessageLink> = [],
): { readonly whole: KinMessageLink | null; readonly parts: ReadonlyArray<KinNoticePart> } {
  const parts = kinNoteParts(text).flatMap(
    ({ text: words, href }): ReadonlyArray<KinNoticePart> => {
      if (href !== null) return [{ text: words, href, link: null }];
      const out: Array<KinNoticePart> = [];
      let from = 0;
      const plain = (to: number) => {
        if (to > from) out.push({ text: words.slice(from, to), href: null, link: null });
      };
      for (const { at, end, index } of placeLinks(words, links)) {
        plain(at);
        out.push({ text: words.slice(at, end), href: null, link: links[index]! });
        from = end;
      }
      plain(words.length);
      return out;
    },
  );
  const [first] = links;
  const same = links.every(
    ({ to }) => to._tag === "record" && first?.to._tag === "record" && to.key === first.to.key,
  );
  const whole = first !== undefined && same && parts.every((part) => part.href === null);
  return { whole: whole ? first : null, parts };
}

/** The link an in-app href made by `kinLinkedMarkdown` stands for, or null for any other href. */
export function kinLinkOf(
  href: string,
  links: ReadonlyArray<KinMessageLink> | undefined,
): KinMessageLink | null {
  const plain = PLAIN_LINK.exec(href)?.[1];
  if (plain !== undefined) return links?.[Number(plain)] ?? null;
  const reference = parseComposerContextHref(href);
  if (reference === null || reference.kind !== LINK_KIND) return null;
  return links?.[Number(reference.contextId)] ?? null;
}

export interface KinPageView {
  /** The text before the first heading, without a greeting a brief already shows. */
  readonly lead: string | null;
  readonly sections: ReadonlyArray<KinPageSection & { readonly title: string }>;
}

export function kinPageView(markdown: string, brief = false): KinPageView {
  const all = kinPageSections(markdown);
  const first = all[0]?.title === null ? all[0] : undefined;
  const lines = first?.markdown.split("\n") ?? [];
  // "Good morning Rhea. A quiet day." keeps "A quiet day."; the greeting is the heading's.
  const opening = lines[0] ?? "";
  if (brief && kinIsGreeting(opening)) lines[0] = opening.replace(/^[^.!?]*[.!?]?\s*/, "");
  const lead = lines.join("\n").trim();
  return {
    lead: lead === "" ? null : lead,
    sections: all.filter(
      (section): section is KinPageSection & { title: string } => section.title !== null,
    ),
  };
}

const briefDate = kinWhenFormat("longDay");

/** A brief's head: "Good morning, Rhea" by the reader's time of day when it came, and its date. */
export function kinBriefHead(createdAt: string, firstName: string | null) {
  const date = new Date(createdAt);
  const greeting = kinGreeting(date.getHours());
  return {
    greeting: firstName === null || firstName === "" ? greeting : `${greeting}, ${firstName}`,
    date: briefDate.format(date),
  };
}

// A figure is drawn far taller than the lines that hold it.
const FIGURE_LINES = 8;

const PAGE_CHARS = 900;
const PAGE_LINES = 22;
// A first section may run this far past the budget and still show whole.
const FIRST_SECTION_SLACK = 1.5;

function kinTextSize(markdown: string) {
  const figures = kinMessageBlocks(markdown);
  return {
    chars: kinPlainBody(markdown).length,
    lines:
      markdown.split("\n").length +
      figures.reduce((sum, block) => sum + FIGURE_LINES - block.content.split("\n").length - 2, 0),
  };
}

/** A long page shows its start on the phone, with Read more. */
export function kinPageCollapses(markdown: string) {
  const size = kinTextSize(markdown);
  return size.chars > PAGE_CHARS || size.lines > PAGE_LINES;
}

/** Where the phone cuts a long page, and what its Read more names. */
export interface KinPageCut {
  /** How many of the page's sections show above Read more. */
  readonly shown: number;
  /** The shown part is still too tall, so it is cut at a height instead of between sections. */
  readonly clip: boolean;
  /** "Read more: Open tasks", "Read more: Tasks, Clients +2", or "Read more". */
  readonly label: string;
}

/**
 * Null when the page shows whole. Otherwise the lead and the first section, then each further
 * whole section while the page fits; a first section far past the budget, or a page without
 * sections, falls back to a height cut.
 */
export function kinPageCut(markdown: string, brief = false): KinPageCut | null {
  if (!kinPageCollapses(markdown)) return null;
  const { lead, sections } = kinPageView(markdown, brief);
  const used = lead === null ? { chars: 0, lines: 0 } : kinTextSize(lead);
  let shown = 0;
  for (const section of sections) {
    const size = kinTextSize(section.markdown);
    const chars = used.chars + section.title.length + size.chars;
    const lines = used.lines + 2 + size.lines;
    const slack = shown === 0 ? FIRST_SECTION_SLACK : 1;
    if (chars > PAGE_CHARS * slack || lines > PAGE_LINES * slack) break;
    used.chars = chars;
    used.lines = lines;
    shown += 1;
  }
  if (shown === sections.length && shown > 0) return null;
  const clip = shown === 0;
  if (clip) shown = Math.min(1, sections.length);
  const hidden = sections.slice(shown).map((section) => section.title);
  const named = hidden.slice(0, 2).join(", ");
  const label =
    hidden.length === 0
      ? "Read more"
      : `Read more: ${named}${hidden.length > 2 ? ` +${hidden.length - 2}` : ""}`;
  return { shown, clip, label };
}

/**
 * The line a chat list shows for an agent's message, still markdown: a page's first thing under
 * "Needs you" (else its first line), after the greeting for a brief.
 */
export function kinMessageGistMarkdown(
  message: Shaped & Pick<KinMessage, "createdAt">,
  preview?: KinChatPreview,
): string {
  if (preview !== undefined)
    return preview.brief
      ? `${kinBriefHead(message.createdAt, null).greeting} · ${preview.gist}`
      : preview.gist;
  if (kinMessageLayout(message) === "bubble") return message.body;
  const gist = kinPageGist(message.body);
  const head = kinPageHead(message, null);
  return head === null ? gist : `${head.greeting} · ${gist}`;
}

/** Lines a brief card shows before it folds behind Read more. */
export const KIN_BRIEF_PREVIEW_LINES = 4;

export interface KinBriefFold {
  /** The lines shown folded, still markdown; the whole text when it doesn't fold. */
  readonly preview: string;
  /** Lines under the fold; 0 when the brief shows whole. */
  readonly hidden: number;
}

/**
 * A brief card's calm first view: its first `KIN_BRIEF_PREVIEW_LINES` lines with words, the
 * greeting the head already says left out. Blank lines don't count, so spacing never folds a card.
 */
export function kinBriefFold(markdown: string, brief = true): KinBriefFold {
  const lines = markdown.split("\n");
  if (brief && kinIsGreeting(lines[0] ?? "")) lines[0] = lines[0]!.replace(/^[^.!?]*[.!?]?\s*/, "");
  const worded = lines.flatMap((text, index) => (text.trim() === "" ? [] : [index]));
  if (worded.length <= KIN_BRIEF_PREVIEW_LINES)
    return { preview: lines.join("\n").trim(), hidden: 0 };
  const cut = worded[KIN_BRIEF_PREVIEW_LINES - 1]! + 1;
  return {
    preview: lines.slice(0, cut).join("\n").trim(),
    hidden: worded.length - KIN_BRIEF_PREVIEW_LINES,
  };
}

/**
 * The layout a streaming draft keeps: decided once, then held until the draft settles, so its
 * width and type never snap mid-stream. Until there is text to read it stays undecided (null);
 * an agent's draft that opens with a heading or a brief's greeting is a page from the start.
 */
export function kinStreamLayout(
  held: KinMessageLayout | null,
  text: string,
  form: string | null = null,
): KinMessageLayout | null {
  if (held !== null) return held;
  const opening = text.trimStart();
  if (opening === "") return null;
  if (form === "brief" || /^#{1,6}\s/u.test(opening) || kinIsGreeting(opening.split("\n", 1)[0]!))
    return "page";
  // One finished line decides; a first line still arriving waits.
  if (!opening.includes("\n")) return null;
  return kinMessageShape({ author: { _tag: "agent" }, status: "posted", body: text, form });
}
