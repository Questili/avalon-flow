import type { KinAgentId, KinMessageLinkTarget } from "@t3tools/contracts";

import { KIN_ENGINE_PATH, KIN_FILES_PATH, KIN_RECORD_PATH } from "./kinPlaceSearch";

type KinRecordLink = Omit<Extract<KinMessageLinkTarget, { readonly _tag: "record" }>, "_tag">;

/** Where a doc or record named in a chat opens: a doc in Files, a record in its Space. */
export function kinChatRecordPlace({ key, kind, space }: KinRecordLink) {
  if (kind === "doc") return { to: KIN_FILES_PATH, params: {}, search: { doc: key } } as const;
  return space === undefined
    ? ({ to: KIN_RECORD_PATH, params: { record: key }, search: {} } as const)
    : ({ to: KIN_ENGINE_PATH, params: { space }, search: { record: key } } as const);
}

/** The address with an agent's page open over it; Settings closes as it opens. */
export const withKinAgentPage = <T extends object>(search: T, agent: KinAgentId) => {
  const { settings: _closed, ...rest } = search as T & { readonly settings?: unknown };
  return { ...rest, agent };
};
