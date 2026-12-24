import type { AvalonChatMembersResult } from "@t3tools/contracts";
import { avalonMentionsIn, type AvalonMentionName } from "@t3tools/shared/avalonMentions";
import { mSource, msg, type M } from "gt-i18n";

import type { AvalonMentionTarget } from "./avalonGroups.ts";

export type { AvalonMentionName };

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
  for (const span of avalonMentionsIn(body, names).spans) {
    if (!span.memberIds.some((memberId) => mentioned.includes(memberId))) continue;
    // Already bold or italic as written: left alone rather than doubled.
    if (body[span.at - 1] === "*" || body[span.end] === "*") continue;
    out += `${body.slice(from, span.at)}**${body.slice(span.at, span.end)}**`;
    from = span.end;
  }
  return out + body.slice(from);
}

/** What a draft says under itself when an `@` in it fits several, so it names nobody; else null. */
export function avalonMentionUnclear(
  draft: string,
  targets: ReadonlyArray<AvalonMentionTarget>,
  resolve: M = mSource,
): string | null {
  const [first] = avalonMentionsIn(
    draft,
    targets.map((target) => ({ memberId: target.key, name: target.insert })),
  ).unclear;
  if (first === undefined) return null;
  const typed = draft.slice(first.at, first.end);
  const fits = targets.filter((target) => first.memberIds.includes(target.key));
  const names = [...new Set(fits.map((target) => target.name))].join(", ");
  return resolve(msg`${{ typed }} could be: ${{ names }}. Use the full name.`);
}
