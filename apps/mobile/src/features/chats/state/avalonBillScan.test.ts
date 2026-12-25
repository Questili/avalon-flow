import { describe, expect, it } from "vite-plus/test";

import { avalonBillScanState, avalonSharedScan } from "./avalonBillScan";

const reader = { agentId: "a-fin" };
const ready = { _tag: "ready", reader } as const;

describe("whether bills can be scanned", () => {
  it("needs both leave to add bills and an agent to read them", () => {
    const base = { gate: null, offline: false, reader: ready } as const;
    expect(avalonBillScanState(base)).toEqual(ready);
    expect(avalonBillScanState({ ...base, gate: "refused" })).toEqual({ _tag: "refused" });
    expect(avalonBillScanState({ ...base, reader: { _tag: "none" } })).toEqual({ _tag: "none" });
  });

  it("offers Retry of whichever read failed, and never loads for good off the host", () => {
    const failed = { _tag: "failed", cause: "cut off", retrying: false } as const;
    const loading = { _tag: "loading" } as const;
    expect(avalonBillScanState({ gate: null, offline: false, reader: failed })).toEqual({
      ...failed,
      read: "reader",
    });
    expect(avalonBillScanState({ gate: "failed", offline: false, reader: ready })).toMatchObject({
      _tag: "failed",
      read: "access",
    });
    expect(avalonBillScanState({ gate: null, offline: false, reader: loading })).toEqual(loading);
    expect(avalonBillScanState({ gate: null, offline: true, reader: loading })).toEqual({
      _tag: "offline",
    });
  });

  it("says why of a shared photo or PDF, and nothing of a file that can't be a bill", () => {
    const photo = { uri: "content://1", name: "receipt.jpg", mimeType: "image/jpeg" };
    const sheet = { uri: "content://2", name: "clients.csv", mimeType: "text/csv" };
    const refused = { _tag: "refused" } as const;
    expect(avalonSharedScan([photo], refused)).toBe(refused);
    expect(avalonSharedScan([photo, sheet], refused)).toBeNull();
    expect(avalonSharedScan([], refused)).toBeNull();
  });
});
