import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { impactAsync, notificationAsync, selectionAsync } = vi.hoisted(() => ({
  impactAsync: vi.fn<() => Promise<void>>(),
  notificationAsync: vi.fn<() => Promise<void>>(),
  selectionAsync: vi.fn<() => Promise<void>>(),
}));

vi.mock("expo-haptics", () => ({
  impactAsync,
  notificationAsync,
  selectionAsync,
  ImpactFeedbackStyle: {
    Light: "light",
    Medium: "medium",
    Heavy: "heavy",
  },
  NotificationFeedbackType: {
    Success: "success",
    Warning: "warning",
    Error: "error",
  },
}));

import { kinHaptics } from "./kinHaptics";

describe("kinHaptics", () => {
  beforeEach(() => {
    impactAsync.mockReset().mockResolvedValue(undefined);
    notificationAsync.mockReset().mockResolvedValue(undefined);
    selectionAsync.mockReset().mockResolvedValue(undefined);
  });

  it("maps every semantic method to the expected expo-haptics call", () => {
    kinHaptics.selection();
    kinHaptics.confirm();
    kinHaptics.longPress();
    kinHaptics.success();
    kinHaptics.warning();
    kinHaptics.error();

    expect(selectionAsync).toHaveBeenCalledTimes(1);
    expect(impactAsync).toHaveBeenNthCalledWith(1, "light");
    expect(impactAsync).toHaveBeenNthCalledWith(2, "medium");
    expect(notificationAsync).toHaveBeenNthCalledWith(1, "success");
    expect(notificationAsync).toHaveBeenNthCalledWith(2, "warning");
    expect(notificationAsync).toHaveBeenNthCalledWith(3, "error");
  });

  it("swallows rejected promises without surfacing unhandled rejections", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      selectionAsync.mockRejectedValueOnce(new Error("no haptic engine"));
      impactAsync.mockRejectedValueOnce(new Error("simulator"));
      impactAsync.mockRejectedValueOnce(new Error("simulator"));
      notificationAsync.mockRejectedValueOnce(new Error("unsupported"));
      notificationAsync.mockRejectedValueOnce(new Error("unsupported"));
      notificationAsync.mockRejectedValueOnce(new Error("unsupported"));

      expect(() => {
        kinHaptics.selection();
        kinHaptics.confirm();
        kinHaptics.longPress();
        kinHaptics.success();
        kinHaptics.warning();
        kinHaptics.error();
      }).not.toThrow();

      await Promise.resolve();
      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("swallows synchronous throws from unavailable native bindings", () => {
    selectionAsync.mockImplementationOnce(() => {
      throw new Error("missing binding");
    });
    impactAsync.mockImplementationOnce(() => {
      throw new Error("missing binding");
    });
    notificationAsync.mockImplementationOnce(() => {
      throw new Error("missing binding");
    });

    expect(() => {
      kinHaptics.selection();
      kinHaptics.confirm();
      kinHaptics.success();
    }).not.toThrow();
  });
});
