import { describe, expect, it, vi } from "vite-plus/test";
import { shouldHandleAppLink } from "./appLinking";

describe("shouldHandleAppLink", () => {
  it.each([
    "t3code://threads/kin/join",

    "t3code://kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "t3code-dev://kin/join?link=http%3A%2F%2Flocalhost%3A3773%2Favalon%2Finvite%23s1",
    // The invite page's "Open in the app", by the address only Avalon Flow's app can claim.
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    // The pairing page's, and one for a computer on the same network.
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fteam.example%2Fpair%23token%3Dabc",
    "https://app.avalonflow.app/kin/join#link=http%3A%2F%2F192.168.1.20%3A3773%2Fpair%23token%3Dabc",
    "t3code://kin/join?link=https%3A%2F%2Fteam.example%2Fpair%23token%3Dabc",
  ])("handles path-bearing URL %s", (url) => {
    expect(shouldHandleAppLink(url, true)).toBe(true);
  });

  it.each([
    "t3code-dev://kin-oauth?code=c&state=d.s",
    "https://app.avalonflow.app/kin-oauth?code=c&state=a.s",
    "https://app.avalonflow.app/kin-oauth/?code=c&state=a.s",
  ])("ignores lifecycle URL %s", (url) => {
    expect(shouldHandleAppLink(url, true)).toBe(false);
  });

  it.each([
    "t3code://kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1&extra=true",
    "t3code://kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1&link=x",
    "https://app.t3.codes/kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "t3code:///kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://app.avalonflow.app/kin/join?link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://team.example/kin/join#link=https%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://team.example/kin/join#link=https%3A%2F%2Fteam.example%2Fpair%23token%3Dabc",
    "https://app.avalonflow.app/kin/join?link=https%3A%2F%2Fteam.example%2Fpair%23token%3Dabc",
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fteam.example%2Fpair%23token%3Dabc&next=x",
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fteam.example%2Fpair%23s1",
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fteam.example%2Fpair%23token%3D",
    "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fuser%40team.example%2Fpair%23token%3Dabc",
  ])("does not hand an unexpected join wrapper to navigation: %s", (url) => {
    const onJoinRefused = vi.fn();
    expect(shouldHandleAppLink(url, true, onJoinRefused)).toBe(false);
    expect(onJoinRefused).toHaveBeenCalledTimes(1);
  });

  it.each([
    "t3code-dev://kin/join?link=http%3A%2F%2Fteam.example%2Favalon%2Finvite%23s1",
    "https://app.avalonflow.app/kin/join#link=http%3A%2F%2Fteam.example%2Fpair%23token%3Dabc",
  ])("reports a public HTTP refusal without letting navigation unwrap it: %s", (url) => {
    const onJoinRefused = vi.fn();
    expect(shouldHandleAppLink(url, true, onJoinRefused)).toBe(false);
    expect(onJoinRefused).toHaveBeenCalledExactlyOnceWith("Insecure");
  });
});
