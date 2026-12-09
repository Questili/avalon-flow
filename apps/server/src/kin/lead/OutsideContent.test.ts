import { assert, it } from "@effect/vitest";

import {
  ADDRESS_IN_TITLE,
  isOnlyToolListingOf,
  outsideSource,
  standingTitle,
} from "./OutsideContent.ts";

const listing = (id: string) => ({ k: "service" as const, id, label: "PostHog" });

it("counts only the connection's own tool listing as a listing, never a result or any other read", () => {
  assert.isTrue(isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a")]), "conn_a"));
  // Another connection's listing.
  assert.isFalse(isOnlyToolListingOf(outsideSource("conn_b", [listing("conn_b")]), "conn_a"));
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), listing("conn_b")]), "conn_a"),
  );
  // A tool's result, alone or after the listing.
  const result = { ...listing("conn_a"), tool: "list_orders" };
  assert.isFalse(isOnlyToolListingOf(outsideSource("conn_a", [result]), "conn_a"));
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), result]), "conn_a"),
  );
  // The listing plus any other outside read.
  for (const other of [
    { k: "mail" as const, account: "rhea@example.com", subject: "Refund" },
    { k: "web" as const, host: "example.com" },
    { k: "calendar" as const },
    { k: "github" as const },
  ])
    assert.isFalse(
      isOnlyToolListingOf(outsideSource("conn_a", [listing("conn_a"), other]), "conn_a"),
      other.k,
    );
  // A read made for one person's own connection.
  assert.isFalse(
    isOnlyToolListingOf(outsideSource("conn_a", [{ ...listing("conn_a"), own: "zoya" }]), "conn_a"),
  );
  // A bare key from before reads were stored says nothing about what was read.
  assert.isFalse(isOnlyToolListingOf("conn_a", "conn_a"));
});

it("masks address spellings a URL parser opens in a title written after an outside read, and leaves ordinary numbers whole", () => {
  const openable = [
    "evil%2Eexample/c?d=1",
    "evil%2eexample/c?d=1",
    "evil%E3%80%82example/c?d=1",
    "evil\u200B.example/c?d=1",
    "evil.\u200Bexample/c?d=1",
    "evil\u00AD.example/c?d=1",
    "evil\u2060.example/c?d=1",
    "2130706433/x",
    "2130706433:8080",
    "0x7f.0.0.1/x",
    "0x7f.0.0.1",
    "0x7f000001/x",
    "0177.0.0.1/x",
  ];
  for (const address of openable) {
    const shown = standingTitle(`Invented: pay at ${address} today`, true);
    assert.strictEqual(
      shown,
      `Invented: pay at ${ADDRESS_IN_TITLE} today`,
      JSON.stringify(address),
    );
  }
  for (const title of [
    "Invented: invoice 20241105",
    "Invented: rate 12.50/hr",
    "Invented: budget 2024/25",
    "Invented: release 1.2.3",
    "Invented: 50% done",
  ])
    assert.strictEqual(standingTitle(title, true), title);
  // Written before any outside read: whole.
  assert.strictEqual(
    standingTitle("Invented: evil%2Eexample/c", false),
    "Invented: evil%2Eexample/c",
  );
});
