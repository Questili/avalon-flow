import { assert, it } from "@effect/vitest";

import { isOnlyToolListingOf, outsideSource } from "./OutsideContent.ts";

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
