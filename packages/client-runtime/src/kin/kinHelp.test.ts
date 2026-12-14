import type { KinAppHelp, KinHostStatusRow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinHelpContact, kinHelpDetails, type KinHelpState } from "./kinHelp.ts";

const TOKEN = "sk-live-9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c";
const PATH = "/home/kin/.t3/userdata/statev2.sqlite";
const EMAIL = "meera.patel@acme-widgets.example";
const NAMES = ["Meera Patel", "Acme Widgets"];

const row = (area: KinHostStatusRow["area"], state: KinHostStatusRow["state"]) =>
  ({
    area,
    state,
    since: "2026-12-14T09:00:00.000Z",
    checkedAt: "2026-12-14T09:05:00.000Z",
    sentence: `Meera Patel's backup to ${PATH} failed with ${TOKEN}.`,
    action: `Email ${EMAIL} at Acme Widgets.`,
  }) satisfies KinHostStatusRow;

const help: KinAppHelp = {
  support: { email: EMAIL, url: `https://acme-widgets.example/help?token=${TOKEN}` },
  hostVersion: "0.9.3",
  hostCommit: "0780f96886f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5",
  migrationLevel: 142,
};

describe("kinHelpDetails", () => {
  it("copies only the allowlisted facts, never names, addresses, paths or tokens", () => {
    // Every field carries more than the block may hold, as a careless caller might pass it.
    const state = {
      surface: "web",
      appVersion: "0.9.3",
      appCommit: "0780f96886f1",
      help: { ...help, company: "Acme Widgets", hostAddress: "https://kin.acme-widgets.example" },
      access: "co_owner",
      status: [row("backup", "failing"), row("disk_space", "ok")],
      person: { name: "Meera Patel", email: EMAIL },
      env: { KIN_SUPPORT_EMAIL: EMAIL, T3CODE_TOKEN: TOKEN, KIN_CHECKOUT: PATH },
    } as KinHelpState;
    const text = kinHelpDetails(state);
    expect(text).toBe(
      [
        "Avalon Flow details",
        "App: web 0.9.3, commit 0780f96886f1",
        "Host: 0.9.3, commit 0780f96886f1",
        "Migration level: 142",
        "Access: co-owner",
        "Host care: backup:failing disk_space:ok",
      ].join("\n"),
    );
    for (const secret of [...NAMES, EMAIL, "acme", TOKEN, "sk-live", PATH, "/home", "userdata"])
      expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
  });

  it("prints unknown for a field that isn't its own shape", () => {
    const text = kinHelpDetails({
      surface: "Android",
      appVersion: PATH,
      appCommit: TOKEN,
      help: { hostVersion: EMAIL, hostCommit: "Meera Patel", migrationLevel: Number.NaN },
      access: "Meera Patel" as KinHelpState["access"],
      status: [{ area: TOKEN, state: PATH } as unknown as KinHostStatusRow],
    });
    expect(text).toBe(
      [
        "Avalon Flow details",
        "App: Android unknown, commit unknown",
        "Host: unknown, commit unknown",
        "Migration level: unknown",
        "Access: unknown",
        "Host care: none",
      ].join("\n"),
    );
  });

  it("says the host care status isn't shown to someone who can't read it", () => {
    const text = kinHelpDetails({
      surface: "iOS",
      appVersion: "0.9.3",
      appCommit: null,
      help: null,
      access: "member",
      status: null,
    });
    expect(text).toContain("Access: member");
    expect(text).toContain("Host care: not shown");
  });
});

describe("kinHelpContact", () => {
  it("offers the host's email draft and help page when set", () => {
    expect(
      kinHelpContact({
        support: { email: "help@example.com", url: "https://example.com/help" },
      }),
    ).toEqual({
      email: "help@example.com",
      mailto: "mailto:help@example.com",
      url: "https://example.com/help",
    });
  });

  it("offers nothing for an unset or unsafe contact, so only Copy details shows", () => {
    expect(kinHelpContact(null)).toBeNull();
    expect(kinHelpContact({ support: { email: null, url: null } })).toBeNull();
    expect(
      kinHelpContact({
        support: { email: "help@example.com?bcc=x@evil.example", url: "javascript:alert(1)" },
      }),
    ).toBeNull();
    expect(
      kinHelpContact({ support: { email: null, url: "JavaScript:alert(document.cookie)" } }),
    ).toBeNull();
    // A percent-escape could smuggle a header into the mail draft.
    expect(kinHelpContact({ support: { email: "a%0ABcc%3Ax@example.com", url: null } })).toBeNull();
  });
});
