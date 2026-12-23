import {
  avalonIsBrief,
  avalonMessageShape,
  avalonPageGist,
  type AvalonChatSummary,
  type AvalonMessageId,
} from "@t3tools/contracts";

/** What stays of a page's body in a row sent with its line. */
const AVALON_ROW_BODY_CHARS = 280;

const cut = (body: string) => {
  const end = Math.min(body.length, AVALON_ROW_BODY_CHARS);
  // Never half of a surrogate pair.
  const code = body.charCodeAt(end - 1);
  return body.slice(0, code >= 0xd800 && code <= 0xdbff ? end - 1 : end);
};

/**
 * A row for a client with `acceptPreview`. Any long body goes short: a page as its line, which is
 * all a row, a push or an alert shows of it, anything else as its start. The chat holds it whole.
 * A message an open waiting item names keeps its body, which that item shows.
 */
export const previewRow = (
  chat: AvalonChatSummary,
  waitedOn: (messageId: AvalonMessageId) => boolean,
  fullBodyLength?: number,
): AvalonChatSummary => {
  const last = chat.lastMessage;
  if (last === null || waitedOn(last.messageId)) return chat;
  if (last.body.trim() === "") return chat;
  const text = last.body.trimStart();
  const body = cut(text);
  const fullTextLength = (fullBodyLength ?? last.body.length) - (last.body.length - text.length);
  if (body.length === fullTextLength) return chat;
  const { embeds: _embeds, turnChanges: _turnChanges, ...message } = last;
  if (avalonMessageShape(last) === "bubble") return { ...chat, lastMessage: { ...message, body } };
  const gist = cut(avalonPageGist(last.body));
  return {
    ...chat,
    // Tap previews read the body itself, not lastPreview. An empty body also means "card" or "files".
    lastMessage: {
      ...message,
      body: last.kind !== "widget_action" && gist !== "" && gist.length < body.length ? gist : body,
    },
    lastPreview: { gist, brief: avalonIsBrief(last.body, last.form) },
  };
};
