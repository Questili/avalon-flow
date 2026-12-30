import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonCompanyBrand } from "@t3tools/contracts/avalonFinance";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonBrandDraftOf,
  avalonBrandInput,
  avalonContrastHint,
  avalonHexColor,
  avalonLogoFile,
  avalonLogoResource,
} from "./avalonBrand.ts";

const orgId = AvalonOrgId.make("org");
const brand: AvalonCompanyBrand = {
  primaryColor: "#1F4E79",
  secondaryColor: null,
  font: null,
  footer: null,
};

describe("brand", () => {
  it.each([
    ["#1f4e79", "#1F4E79"],
    ["1F4E79", "#1F4E79"],
    [" #abc ", "#AABBCC"],
    ["", null],
    ["#12345", undefined],
    ["blue", undefined],
  ])("reads %j as %j", (text, hex) => {
    expect(avalonHexColor(text)).toBe(hex);
  });

  it("says whether a colour reads on white", () => {
    expect(avalonContrastHint("#000000")).toEqual({
      ok: true,
      text: "Reads well on white (21.0:1).",
    });
    expect(avalonContrastHint("#FFEE00")?.ok).toBe(false);
    expect(avalonContrastHint("")).toBeNull();
    expect(avalonContrastHint("nope")).toMatchObject({ ok: false });
  });

  it("sends only what changed, clears with null, and refuses a bad colour", () => {
    const draft = {
      primaryColor: "#1f4e79",
      secondaryColor: "fff",
      font: "Mukta",
      footer: " ",
    } as const;
    expect(avalonBrandInput(orgId, { rev: 3, brand }, draft)).toEqual({
      ok: true,
      input: { orgId, rev: 3, brand: { secondaryColor: "#FFFFFF", font: "Mukta" } },
    });
    expect(
      avalonBrandInput(
        orgId,
        { rev: 3, brand },
        { ...draft, primaryColor: "", secondaryColor: "" },
      ),
    ).toEqual({ ok: true, input: { orgId, rev: 3, brand: { primaryColor: null, font: "Mukta" } } });
    expect(
      avalonBrandInput(
        orgId,
        { rev: 3, brand },
        { primaryColor: "#1F4E79", secondaryColor: "", font: null, footer: "" },
      ),
    ).toEqual({ ok: true, input: null });
    expect(
      avalonBrandInput(orgId, { rev: 3, brand }, { ...draft, primaryColor: "#12" }),
    ).toMatchObject({
      ok: false,
      problems: { primaryColor: "Use a colour like #1F4E79." },
    });
    // Untouched lowercase colour and multi-line footer are not normalized when only font changes.
    const rawBrand = {
      primaryColor: "#1f4e79",
      secondaryColor: null,
      font: null,
      footer: "Line 1\nLine 2",
    };
    expect(
      avalonBrandInput(
        orgId,
        { rev: 3, brand: rawBrand },
        { ...avalonBrandDraftOf(rawBrand), font: "Mukta" },
      ),
    ).toEqual({ ok: true, input: { orgId, rev: 3, brand: { font: "Mukta" } } });
  });

  it.each([
    [{ name: "logo.png", type: "image/png" }, "image", "image/png"],
    [{ name: "LOGO.JPG", type: "" }, "image", "image/jpeg"],
    [{ name: "mark.svg", type: "image/svg+xml" }, "file", "image/svg+xml"],
    [{ name: "mark.svg", type: "" }, "file", "image/svg+xml"],
  ] as const)("uploads %j as a logo", (file, type, mimeType) => {
    expect(avalonLogoFile({ ...file, size: 2048 })).toEqual({ ok: true, type, mimeType });
  });

  it("refuses what the host would, before uploading it", () => {
    expect(avalonLogoFile({ name: "logo.webp", type: "image/webp", size: 10 })).toEqual({
      ok: false,
      problem: "A logo is a PNG, JPEG or SVG image.",
    });
    expect(avalonLogoFile({ name: "logo.png", type: "image/png", size: 10 * 1024 * 1024 }).ok).toBe(
      true,
    );
    expect(
      avalonLogoFile({ name: "logo.png", type: "image/png", size: 10 * 1024 * 1024 + 1 }),
    ).toEqual({ ok: false, problem: "That file is over 10 MB. Choose a smaller logo." });
    expect(avalonLogoFile({ name: "logo.png", type: "image/png", size: 0 })).toEqual({
      ok: false,
      problem: "That file is empty.",
    });
  });
});

it("asks for the logo inline, so an SVG one draws instead of downloading", () => {
  expect(
    avalonLogoResource({
      attachmentId: "kin-chat-1-svg",
      name: "logo.svg",
      mimeType: "image/svg+xml",
      bytes: 417,
      width: 240,
      height: 80,
      sha256: "0".repeat(64),
    } as never),
  ).toEqual({
    _tag: "attachment",
    attachmentId: "kin-chat-1-svg",
    fileName: "logo.svg",
    mimeType: "image/svg+xml",
    disposition: "inline",
  });
});
