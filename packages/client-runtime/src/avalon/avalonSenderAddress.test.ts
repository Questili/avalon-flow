import { describe, expect, it } from "vite-plus/test";

import { avalonSenderAddressSegments, avalonAddressSentencePieces } from "./avalonSenderAddress.ts";

describe("avalonSenderAddressSegments", () => {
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
    const segments = avalonSenderAddressSegments(address);
    expect(segments.map((one) => one.text).join("")).toBe(address);
    expect(segments.filter((one) => !one.domain).map((one) => one.text)).toEqual(local);
    expect(segments.filter((one) => one.domain).map((one) => one.text)).toEqual(domain);
  });
});

describe("avalonAddressSentencePieces", () => {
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
    expect(avalonAddressSentencePieces(text)).toEqual(pieces);
    expect(avalonAddressSentencePieces(text)?.join("")).toBe(text);
  });

  it("leaves a sentence with no address whole", () => {
    expect(avalonAddressSentencePieces("Approve this sender?")).toBeNull();
  });
});
