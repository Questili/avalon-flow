import { describe, expect, it } from "vite-plus/test";

import { avalonStackWithoutChat } from "./avalonChatStack";

const chat = (name: string, chatId: string) => ({
  name,
  key: `${name}-${chatId}`,
  params: { chatId },
});
const names = (state: { readonly routes: ReadonlyArray<{ readonly name: string }> }) =>
  state.routes.map((route) => route.name);

describe("avalonStackWithoutChat", () => {
  it("adds the list when a notification opened the chat without it", () => {
    const state = {
      routes: [{ name: "Home" }, chat("AvalonChat", "g1"), chat("AvalonGroup", "g1")],
    };
    const next = avalonStackWithoutChat(state, "g1", "AvalonChats");
    expect(names(next)).toEqual(["Home", "AvalonChats"]);
    expect(next.index).toBe(1);
  });

  it("goes back to the list that was there, keeping other chats below it", () => {
    const state = {
      routes: [
        { name: "Home" },
        chat("AvalonChat", "other"),
        { name: "AvalonChats", key: "list" },
        chat("AvalonChat", "g1"),
        chat("AvalonGroup", "g1"),
      ],
    };
    const next = avalonStackWithoutChat(state, "g1", "AvalonChats");
    expect(next.routes.map((route) => route.key ?? route.name)).toEqual([
      "Home",
      "AvalonChat-other",
      "list",
    ]);
  });

  it("ends on Home where Avalon is the whole app", () => {
    const state = {
      routes: [{ name: "Home" }, chat("AvalonChat", "g1"), chat("AvalonGroup", "g1")],
    };
    expect(names(avalonStackWithoutChat(state, "g1", "Home"))).toEqual(["Home"]);
  });
});
