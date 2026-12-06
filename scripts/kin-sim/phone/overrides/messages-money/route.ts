import type { SimRule } from "../../../types.ts";

export function fixtureChatLink(route: string, rules: readonly SimRule[]) {
  const matches = new Set(
    rules.flatMap(({ match }) => {
      const payload = match.payloadContains;
      return match.method === "kin.chat.subscribe" &&
        typeof payload === "object" &&
        payload !== null &&
        "chatId" in payload &&
        typeof payload.chatId === "string" &&
        payload.chatId.length > 0
        ? [payload.chatId]
        : [];
    }),
  );
  const [chat] = matches;
  if (matches.size !== 1 || chat === undefined)
    throw new Error("Phone fixture route requires one exact chat subscription rule");
  return route.replaceAll("{fixtureChat}", encodeURIComponent(chat));
}
