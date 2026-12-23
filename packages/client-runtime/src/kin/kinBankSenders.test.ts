import { kinRpcAccess } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinPermission } from "./kinAccess.ts";
import {
  KIN_BANK_SENDER_METHODS,
  kinBankSenderAddressSegments,
  kinAddressSentencePieces,
} from "./kinBankSenders.ts";

describe("kinBankSenderAddressSegments", () => {
  it.each([
    [
      "very.long.automated.notifications.service+tidewater@alerts.sub.harborbank.example",
      ["very.", "long.", "automated.", "notifications.", "service+tidewater@"],
      ["alerts.", "sub.", "harborbank.", "example"],
    ],
    [
      "alerts@harborbank.relay-mail.example",
      ["alerts@"],
      ["harborbank.", "relay-mail.", "example"],
    ],
    ["odd@name@harborbank.example", ["odd@", "name@"], ["harborbank.", "example"]],
    ["not-an-address", [], ["not-an-address"]],
  ])("breaks %j only after @ and after a dot", (address, local, domain) => {
    const segments = kinBankSenderAddressSegments(address);
    expect(segments.map((one) => one.text).join("")).toBe(address);
    expect(segments.filter((one) => !one.domain).map((one) => one.text)).toEqual(local);
    expect(segments.filter((one) => one.domain).map((one) => one.text)).toEqual(domain);
  });
});

describe("kinAddressSentencePieces", () => {
  it.each([
    [
      "Read bills from billing@inkspot.example?",
      ["Read ", "bills ", "from ", "billing@", "inkspot.", "example?"],
    ],
    [
      "Read by Avalon Flow from a mail from billing@inkspot.example, received Nov 27.",
      [
        "Read ",
        "by ",
        "Avalon ",
        "Flow ",
        "from ",
        "a ",
        "mail ",
        "from ",
        "billing@",
        "inkspot.",
        "example, ",
        "received ",
        "Nov ",
        "27.",
      ],
    ],
  ])("breaks %j between words, and inside the address only after @ and a dot", (text, pieces) => {
    expect(kinAddressSentencePieces(text)).toEqual(pieces);
    expect(kinAddressSentencePieces(text)?.join("")).toBe(text);
  });

  it("leaves a sentence with no address whole", () => {
    expect(kinAddressSentencePieces("Approve this sender?")).toBeNull();
  });
});

describe("bank senders permission gating", () => {
  it("guards all three RPCs at owner_level so teammates are refused and owners/co-owners are granted", () => {
    for (const method of Object.values(KIN_BANK_SENDER_METHODS)) {
      const access = kinRpcAccess(method);
      expect(access).toBe("owner_level");
      expect(
        kinPermission({
          sessionKnown: true,
          scopesGranted: true,
          kind: "owner",
          access,
          failed: false,
        }),
      ).toBe("granted");
      expect(
        kinPermission({
          sessionKnown: true,
          scopesGranted: true,
          kind: "co_owner",
          access,
          failed: false,
        }),
      ).toBe("granted");
      expect(
        kinPermission({
          sessionKnown: true,
          scopesGranted: true,
          kind: "member",
          access,
          failed: false,
        }),
      ).toBe("refused");
      expect(
        kinPermission({
          sessionKnown: true,
          scopesGranted: true,
          kind: null,
          access,
          failed: false,
        }),
      ).toBe("refused");
      expect(
        kinPermission({
          sessionKnown: true,
          scopesGranted: false,
          kind: "owner",
          access,
          failed: false,
        }),
      ).toBe("refused");
    }
  });
});
