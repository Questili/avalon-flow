import { describe, expect, it } from "vite-plus/test";

import { kinBillFixParamsOf, kinBillFixPictureOf, kinBillFixStartOf } from "./kinBillsPick";

const target = { environmentId: "env-1", orgId: "ambermill" };

describe("a bill fixed and kept on the phone", () => {
  it("reads back every figure the bill was read with, and the company's currency when none was", () => {
    const start = {
      vendor: "Harbor Cafe",
      date: "",
      amount: "1200",
      currency: "USD",
      tax: "60",
      category: "meals",
      number: "HC-12",
    };
    const file = { attachmentId: "kin-chat-9", name: "cafe.jpg", mimeType: "image/jpeg" };
    const picture = { attachmentId: "kin-chat-9-small", name: "cafe.webp", mimeType: "image/webp" };
    const params = kinBillFixParamsOf(
      target,
      { sha256: "a".repeat(64), name: "cafe.jpg", file, picture },
      start,
    );
    expect([params.bill, params.receiptName]).toEqual(["a".repeat(64), "cafe.jpg"]);
    expect(kinBillFixStartOf(params, "INR")).toEqual(start);
    // The bill's own picture rides along, so the form shows it; a partial address shows none.
    expect(kinBillFixPictureOf(params)).toEqual({ file, picture });
    expect(kinBillFixPictureOf({ ...params, pictureId: "" })).toBeNull();
    expect(
      kinBillFixStartOf({ ...params, currency: "dollars", date: "6 Nov" }, "INR"),
    ).toMatchObject({ currency: "INR", date: "" });
  });
});
