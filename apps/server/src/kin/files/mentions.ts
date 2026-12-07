import {
  KIN_MESSAGE_LINKS_CAP,
  type KinMessageFileLink,
  type KinMessageId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { trashedIn, viewerOf, visible } from "./visibility.ts";

const FILE_KEY = /(?<![\p{L}\p{N}-])F-[1-9]\d{0,9}(?![\p{L}\p{N}-])/gu;

export const linkMentions = Effect.fn("KinFiles.linkMentions")(function* (
  orgId: KinOrgId,
  reader: KinPersonId,
  messages: ReadonlyArray<{
    readonly messageId: KinMessageId;
    /** The agent reply with existing links, URLs and code blanked by the chat link matcher. */
    readonly linkableBody: string;
  }>,
) {
  const asked = messages.flatMap(({ messageId, linkableBody }) => {
    const ids = new Set<string>();
    for (const [id] of linkableBody.matchAll(FILE_KEY)) {
      ids.add(id);
      if (ids.size >= KIN_MESSAGE_LINKS_CAP) break;
    }
    return ids.size === 0 ? [] : [{ messageId, ids }];
  });
  const result = new Map<KinMessageId, ReadonlyArray<KinMessageFileLink>>();
  if (asked.length === 0) return result;
  const viewer = yield* viewerOf(orgId, { _tag: "person", personId: reader, ownTap: false });
  const shown = yield* visible(orgId, viewer, [...new Set(asked.flatMap(({ ids }) => [...ids]))]);
  for (const { messageId, ids } of asked) {
    const links = [...ids].flatMap((id): ReadonlyArray<KinMessageFileLink> => {
      const chain = shown.get(id);
      const row = chain?.at(-1);
      return chain === undefined || row === undefined || row.name === "" || trashedIn(chain)
        ? []
        : [{ text: id, to: { _tag: "file", fileId: id }, name: row.name, note: null }];
    });
    if (links.length > 0) result.set(messageId, links);
  }
  return result;
});
