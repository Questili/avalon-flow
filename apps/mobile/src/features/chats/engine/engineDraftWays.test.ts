import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { mSource } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { engineChangeGap, engineDraftBack, engineDraftLeave } from "./engineDraftWays";

const at = (routes: ReadonlyArray<string>, screen: string) => {
  const stack = [...routes];
  return {
    stack,
    isFocused: () => stack.at(-1) === screen,
    canGoBack: () => stack.length > 1,
    goBack: () => void stack.pop(),
    replace: (route: string) => void stack.splice(-1, 1, route),
  };
};

it("moves on from a draft only while it is the screen in front, and back to where it was opened", () => {
  const reading = at(["Home", "Draft"], "Draft");
  expect(engineDraftLeave(reading, () => reading.replace("Space"))).toBe(true);
  expect(reading.stack).toEqual(["Home", "Space"]);

  // Published or discarded slowly, after its reader had gone back and opened a chat.
  const left = at(["Home", "Chat"], "Draft");
  expect(engineDraftLeave(left, () => left.replace("Space"))).toBe(false);
  expect(engineDraftBack(left, () => left.replace("AllSpaces"))).toBe(false);
  expect(left.stack).toEqual(["Home", "Chat"]);

  const fromHub = at(["Hub", "Draft"], "Draft");
  expect(engineDraftBack(fromHub, () => fromHub.replace("AllSpaces"))).toBe(true);
  expect(fromHub.stack).toEqual(["Hub"]);
  const fromLink = at(["Draft"], "Draft");
  expect(engineDraftBack(fromLink, () => fromLink.replace("AllSpaces"))).toBe(true);
  expect(fromLink.stack).toEqual(["AllSpaces"]);
});

it("says why an opened change isn't here, with a retry only where reading again can help", () => {
  const gap = (state: Parameters<typeof engineChangeGap>[1]) => engineChangeGap(mSource, state);
  const unanswered = gap({ _tag: "failed", cause: new Error("Invented") });
  expect(unanswered.say).toContain("Couldn't load this change.");
  expect(unanswered.retry).toBe(true);
  const invalid = new AvalonChatError({ reason: "invalid_state", message: "Not in this state." });
  expect(gap({ _tag: "failed", cause: invalid }).retry).toBe(false);
  for (const state of [{ _tag: "loading" }, { _tag: "gone" }, { _tag: "refused" }] as const) {
    expect(gap(state).say).not.toBe("");
    expect(gap(state).retry).toBe(false);
  }
});
