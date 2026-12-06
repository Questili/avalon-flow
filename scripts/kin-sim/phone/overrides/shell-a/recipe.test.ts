import { expect, it } from "vite-plus/test";
import { nativeChatLink } from "./recipe.ts";

it("opens a seeded chat on the registered native route, including its message anchor", () => {
  expect(nativeChatLink("test-dev://kin/placeholder", "/kin/env/team/print?message=proof")).toBe(
    "test-dev://kin/env/team/chats/print?message=proof",
  );
  expect(() =>
    nativeChatLink("test-dev://kin/placeholder", "https://example.invalid/kin/env/team/print"),
  ).toThrow("Expected a seeded web chat path");
});
