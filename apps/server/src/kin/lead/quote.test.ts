import { describe, expect, it } from "vite-plus/test";

import { messageBodyLimit, quote } from "./quote.ts";

describe("a long message in a turn's prompt", () => {
  const body = "Invented notes from the site visit. ".repeat(400);

  it("says how to read the rest of a cut body, by the message it belongs to", () => {
    const shown = quote("Message", { message: "msg-long", body }, true);
    expect(body.length).toBeGreaterThan(messageBodyLimit);
    expect(shown).toContain(`chars; read it whole: kin_chat_read with messageId msg-long]`);
  });

  it("names the chat when the message is in another one", () => {
    const shown = quote("Message", { message: "msg-long", chat: "chat-other", body }, true);
    expect(shown).toContain("kin_chat_read with messageId msg-long and chatId chat-other]");
  });

  it("keeps a short body whole, with no marker", () => {
    const shown = quote("Message", { message: "msg-short", body: "Invented short note." }, true);
    expect(shown).not.toContain("truncated");
  });
});
