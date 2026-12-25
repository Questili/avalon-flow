import { describe, expect, it } from "vite-plus/test";

import {
  avalonInviteLinkUnsaved,
  avalonRecoverAfterPair,
  avalonRecoverControls,
  avalonShareConfirmsSave,
} from "./avalonLeaveGuards";

describe("avalonRecoverControls", () => {
  it("shows only AppBar Sign in before redeem and only body Continue after redeem", () => {
    expect(avalonRecoverControls({ redeemed: false, busy: false })).toEqual({
      showAppBarConfirm: true,
      showBodyContinue: false,
      guardLeave: false,
      leaveWarning: null,
    });
    expect(avalonRecoverControls({ redeemed: false, busy: true })).toEqual({
      showAppBarConfirm: true,
      showBodyContinue: false,
      guardLeave: true,
      leaveWarning: "checking",
    });
    expect(avalonRecoverControls({ redeemed: true, busy: false })).toEqual({
      showAppBarConfirm: false,
      showBodyContinue: true,
      guardLeave: true,
      leaveWarning: "spent",
    });
  });
});

describe("avalonRecoverAfterPair", () => {
  it("pops back to Avalon Home when Avalon is home, and leaves Settings otherwise", () => {
    expect(avalonRecoverAfterPair({ isHome: true, canGoBack: true })).toBe("popToTop");
    expect(avalonRecoverAfterPair({ isHome: true, canGoBack: false })).toBe("replaceHome");
    expect(avalonRecoverAfterPair({ isHome: false, canGoBack: true })).toBe("leaveSettings");
    expect(avalonRecoverAfterPair({ isHome: false, canGoBack: false })).toBe("replaceHome");
  });
});

describe("avalonInviteLinkUnsaved", () => {
  it("guards leaving only while a live invite link has neither been copied nor shared", () => {
    expect(
      avalonInviteLinkUnsaved({
        liveState: "waiting",
        hasConnection: true,
        copied: false,
        shared: false,
      }),
    ).toBe(true);
    expect(
      avalonInviteLinkUnsaved({
        liveState: "waiting",
        hasConnection: true,
        copied: true,
        shared: false,
      }),
    ).toBe(false);
    expect(
      avalonInviteLinkUnsaved({
        liveState: "waiting",
        hasConnection: true,
        copied: false,
        shared: true,
      }),
    ).toBe(false);
    expect(
      avalonInviteLinkUnsaved({
        liveState: "joined",
        hasConnection: true,
        copied: false,
        shared: false,
      }),
    ).toBe(false);
    expect(
      avalonInviteLinkUnsaved({
        liveState: "waiting",
        hasConnection: false,
        copied: false,
        shared: false,
      }),
    ).toBe(false);
  });
});

describe("avalonShareConfirmsSave", () => {
  it("never treats Android Share as confirmed save, and confirms non-dismissed iOS Share", () => {
    expect(
      avalonShareConfirmsSave({
        platformOs: "android",
        action: "sharedAction",
        dismissedAction: "dismissedAction",
      }),
    ).toBe(false);
    expect(
      avalonShareConfirmsSave({
        platformOs: "ios",
        action: "sharedAction",
        dismissedAction: "dismissedAction",
      }),
    ).toBe(true);
    expect(
      avalonShareConfirmsSave({
        platformOs: "ios",
        action: "dismissedAction",
        dismissedAction: "dismissedAction",
      }),
    ).toBe(false);
  });
});
