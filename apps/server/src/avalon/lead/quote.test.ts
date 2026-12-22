import { describe, expect, it } from "vite-plus/test";

import { messageBodyLimit, quote } from "./quote.ts";

describe("a long message in a turn's prompt", () => {
  const body = "Invented notes from the site visit. ".repeat(400);
  const start = messageBodyLimit;

  it("names the chat, the message and where to start reading on, even in the turn's own chat", () => {
    // The turn's own chat leaves `chat` out of the quote; the marker still names it.
    const shown = quote("Message", { message: "msg-long", body }, { whole: [], chat: "chat-lane" });
    expect(body.length).toBeGreaterThan(messageBodyLimit);
    expect(shown).toContain(
      `; read on: avalon_chat_read with chatId chat-lane, messageId msg-long, start ${start}]`,
    );
  });

  it("names the message's own chat when the quote carries it", () => {
    const shown = quote(
      "Message",
      { message: "msg-long", chat: "chat-other", body },
      { whole: [], chat: "chat-lane" },
    );
    expect(shown).toContain("avalon_chat_read with chatId chat-other, messageId msg-long, start");
  });

  it("keeps a short body whole, with no marker", () => {
    const shown = quote("Message", { message: "msg-short", body: "Invented short note." }, true);
    expect(shown).not.toContain("truncated");
  });
});
