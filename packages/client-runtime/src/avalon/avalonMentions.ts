import type { AvalonChatMembersResult } from "@t3tools/contracts";

/** One way a member can be named with `@`: their display name, or a person's handle. */
export interface AvalonMentionName {
  readonly memberId: string;
  readonly name: string;
}

type GroupMember = AvalonChatMembersResult["members"][number];

/**
 * Every name the host reads `@` against in this chat (`mentionsInChat` on the server): each
 * current member's display name, and each person's handle where it differs from that name.
 */
export function avalonMentionNames(
  members: ReadonlyArray<GroupMember> | null,
  options: {
    readonly retiredAgents?: ReadonlySet<string>;
    readonly handles?: ReadonlyMap<string, string>;
  } = {},
): ReadonlyArray<AvalonMentionName> {
  const names: Array<AvalonMentionName> = [];
  for (const member of members ?? []) {
    if (member.leftAt !== null) continue;
    const { principal } = member;
    if (principal._tag === "agent" && options.retiredAgents?.has(principal.agentId)) continue;
    names.push({ memberId: member.memberId, name: member.displayName });
    if (principal._tag !== "person") continue;
    const handle = options.handles?.get(principal.personId)?.trim() ?? "";
    if (handle !== "" && handle.toLowerCase() !== member.displayName.trim().toLowerCase())
      names.push({ memberId: member.memberId, name: handle });
  }
  return names;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;
// The server's `linkableText`: no code, no link someone already wrote, no web address.
const FENCED = /^\s{0,3}(```|~~~)[^\n]*\n[\s\S]*?(?:^\s{0,3}\1[^\n]*$|(?![\s\S]))/gm;
const INLINE_CODE = /`[^`\n]*`/g;
const MARKDOWN_LINK = /!?\[[^\]\n]*\]\([^)\n]*\)/g;
const BARE_URL = /<?https?:\/\/[^\s<>()]+>?/g;
const blank = (match: string) => " ".repeat(match.length);
const linkableText = (body: string) =>
  body
    .replace(FENCED, blank)
    .replace(INLINE_CODE, blank)
    .replace(MARKDOWN_LINK, blank)
    .replace(BARE_URL, blank);

interface AvalonMentionSpan {
  readonly at: number;
  readonly end: number;
  readonly memberIds: ReadonlyArray<string>;
}

/**
 * Where `body` names members with `@`, by the server's own rule (`parseMentions`): longest names
 * first, case-insensitively, at word edges, outside code, links and web addresses. A name several
 * members share names all of them. Spans come in the order they are written.
 */
function avalonMentionSpans(
  body: string,
  names: ReadonlyArray<AvalonMentionName>,
): ReadonlyArray<AvalonMentionSpan> {
  if (!body.includes("@") || names.length === 0) return [];
  const text = linkableText(body);
  const lower = text.toLowerCase();
  const byName = new Map<string, Array<string>>();
  for (const candidate of names) {
    const key = candidate.name.trim().toLowerCase();
    if (key.length === 0) continue;
    const group = byName.get(key);
    if (group === undefined) byName.set(key, [candidate.memberId]);
    else if (!group.includes(candidate.memberId)) group.push(candidate.memberId);
  }
  const groups = [...byName.entries()].sort(
    ([a], [b]) => b.length - a.length || a.localeCompare(b),
  );
  const spans: Array<AvalonMentionSpan> = [];
  for (const [name, memberIds] of groups) {
    const needle = `@${name}`;
    for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      const beforeOk = at === 0 || !WORD_CHAR.test(text[at - 1]!);
      const afterOk = end === text.length || !WORD_CHAR.test(text[end]!);
      if (!beforeOk || !afterOk) continue;
      if (!spans.every((span) => end <= span.at || at >= span.end)) continue;
      spans.push({ at, end, memberIds });
    }
  }
  return spans.sort((a, b) => a.at - b.at);
}

/** The members `body` names, in order of first appearance: what the server stores as `mentions`. */
export function avalonMentionedMembers(
  body: string,
  names: ReadonlyArray<AvalonMentionName>,
): ReadonlyArray<string> {
  const ordered: Array<string> = [];
  for (const span of avalonMentionSpans(body, names))
    for (const memberId of span.memberIds) if (!ordered.includes(memberId)) ordered.push(memberId);
  return ordered;
}

/**
 * A message's markdown with each `@Name` that named someone the host says it named (`mentioned`,
 * the message's own `mentions`) set in bold. Code, links and web addresses stay as written.
 */
export function avalonMentionMarkdown(
  body: string,
  names: ReadonlyArray<AvalonMentionName>,
  mentioned: ReadonlyArray<string>,
): string {
  if (mentioned.length === 0) return body;
  let out = "";
  let from = 0;
  for (const span of avalonMentionSpans(body, names)) {
    if (!span.memberIds.some((memberId) => mentioned.includes(memberId))) continue;
    // Already bold or italic as written: left alone rather than doubled.
    if (body[span.at - 1] === "*" || body[span.end] === "*") continue;
    out += `${body.slice(from, span.at)}**${body.slice(span.at, span.end)}**`;
    from = span.end;
  }
  return out + body.slice(from);
}
