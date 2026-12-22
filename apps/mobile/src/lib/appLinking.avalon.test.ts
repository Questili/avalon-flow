import { describe, expect, it, vi } from "vite-plus/test";
import { shouldHandleAppLink } from "./appLinking";

describe("shouldHandleAppLink", () => {
  it.each([
    "t3code://threads/avalon/join",

    "t3code://avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "t3code-dev://avalon/join?link=http%3A%2F%2Flocalhost%3A3773%2Favalon%2Finvite%23s1",
    // The invite page's "Open in the app", by the address only Avalon Flow's app can claim.
    "https://app.avalonflow.app/avalon/join#link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
  ])("handles path-bearing URL %s", (url) => {
    expect(shouldHandleAppLink(url, true)).toBe(true);
  });

  it.each([
    "t3code-dev://avalon-oauth?code=c&state=d.s",
    "https://app.avalonflow.app/avalon-oauth?code=c&state=a.s",
    "https://app.avalonflow.app/avalon-oauth/?code=c&state=a.s",
  ])("ignores lifecycle URL %s", (url) => {
    expect(shouldHandleAppLink(url, true)).toBe(false);
  });

  it.each([
    "t3code://avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1&extra=true",
    "t3code://avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1&link=x",
    "https://app.t3.codes/avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "t3code:///avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://app.avalonflow.app/avalon/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://team.example/avalon/join#link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
  ])("does not hand an unexpected join wrapper to navigation: %s", (url) => {
    const onJoinRefused = vi.fn();
    expect(shouldHandleAppLink(url, true, onJoinRefused)).toBe(false);
    expect(onJoinRefused).toHaveBeenCalledTimes(1);
  });

  it("reports a public HTTP join refusal without letting navigation unwrap it", () => {
    const onJoinRefused = vi.fn();
    const url = "t3code-dev://avalon/join?link=http%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1";
    expect(shouldHandleAppLink(url, true, onJoinRefused)).toBe(false);
    expect(onJoinRefused).toHaveBeenCalledExactlyOnceWith("Insecure");
  });
});
