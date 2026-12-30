import type { AvalonAgentId, AvalonMessageLinkTarget } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";

import { AVALON_ENGINE_PATH, AVALON_FILES_PATH, AVALON_RECORD_PATH } from "./avalonPlaceSearch";

type AvalonRecordLink = Omit<Extract<AvalonMessageLinkTarget, { readonly _tag: "record" }>, "_tag">;

/** Where a doc or record named in a chat opens: a doc in Files, a record in its Space. */
export function avalonChatRecordPlace({ key, kind, space }: AvalonRecordLink) {
  if (kind === "doc") return { to: AVALON_FILES_PATH, params: {}, search: { doc: key } } as const;
  return space === undefined
    ? ({ to: AVALON_RECORD_PATH, params: { record: key }, search: {} } as const)
    : ({ to: AVALON_ENGINE_PATH, params: { space }, search: { record: key } } as const);
}

type AvalonFileLink = Omit<Extract<AvalonMessageLinkTarget, { readonly _tag: "file" }>, "_tag">;

/** Where a file or folder named in a chat opens in Files. */
export const avalonChatFilePlace = ({ id, folder }: AvalonFileLink) =>
  ({ to: AVALON_FILES_PATH, search: folder === true ? { folder: id } : { file: id } }) as const;

/** A record id starts with its kind, not necessarily the name of its Space. */
export function avalonLinkedRecordPlace(
  spaces: ReadonlyArray<Pick<AvalonEngineCard, "space" | "kinds">>,
  key: string,
  id: string = key,
) {
  const kind = /^(.+):[1-9]\d*$/.exec(id)?.[1];
  const space = spaces.find((card) => card.kinds.some((one) => one.kind === kind))?.space;
  return avalonChatRecordPlace(
    space === undefined ? { key, kind: "record" } : { key: id, kind: "record", space },
  );
}

/** The address with an agent's page open over it; Settings closes as it opens. */
export const withAvalonAgentPage = <T extends object>(search: T, agent: AvalonAgentId) => {
  const { settings: _closed, ...rest } = search as T & { readonly settings?: unknown };
  return { ...rest, agent };
};
