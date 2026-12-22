import { STORED_ID } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonBillFixParamsOf,
  avalonBillFixPictureOf,
  avalonBillFixStartOf,
  avalonExpenseParamsOfBill,
  avalonExpenseStartOf,
} from "./avalonBillsPick";

const target = { environmentId: "env-1", orgId: "ambermill" };

describe("a bill typed by hand on the phone", () => {
  it("reads back from the form's address what the bill started it with", () => {
    const params = avalonExpenseParamsOfBill(
      target,
      {
        receipt: `${STORED_ID.attachmentDash}7`,
        title: "Sample Cloud",
        vendor: "Sample Cloud",
        paidOn: "2026-11-02",
        amount: "49",
        currency: "USD",
        category: "software",
      },
      "sample-cloud.jpg",
    );
    expect(avalonExpenseStartOf(params)).toEqual({
      draft: {
        receipt: `${STORED_ID.attachmentDash}7`,
        title: "Sample Cloud",
        vendor: "Sample Cloud",
        paidOn: "2026-11-02",
        amount: "49",
        currency: "USD",
        category: "software",
      },
      receipt: { attachmentId: `${STORED_ID.attachmentDash}7`, name: "sample-cloud.jpg" },
    });
  });

  it("starts empty from a plain address, and drops a day it can't read", () => {
    expect(avalonExpenseStartOf(target)).toEqual({ draft: {}, receipt: null });
    expect(avalonExpenseStartOf({ ...target, paidOn: "2 Nov", vendor: "  " }).draft).toEqual({});
  });
});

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
    const file = {
      attachmentId: `${STORED_ID.attachmentDash}9`,
      name: "cafe.jpg",
      mimeType: "image/jpeg",
    };
    const picture = {
      attachmentId: `${STORED_ID.attachmentDash}9-small`,
      name: "cafe.webp",
      mimeType: "image/webp",
    };
    const params = avalonBillFixParamsOf(
      target,
      { sha256: "a".repeat(64), name: "cafe.jpg", file, picture },
      start,
    );
    expect([params.bill, params.receiptName]).toEqual(["a".repeat(64), "cafe.jpg"]);
    expect(avalonBillFixStartOf(params, "INR")).toEqual(start);
    // The bill's own picture rides along, so the form shows it; a partial address shows none.
    expect(avalonBillFixPictureOf(params)).toEqual({ file, picture });
    expect(avalonBillFixPictureOf({ ...params, pictureId: "" })).toBeNull();
    expect(
      avalonBillFixStartOf({ ...params, currency: "dollars", date: "6 Nov" }, "INR"),
    ).toMatchObject({ currency: "INR", date: "" });
  });
});
