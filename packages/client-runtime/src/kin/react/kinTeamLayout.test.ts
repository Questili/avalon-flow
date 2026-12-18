import { KinListId, type KinListDefinition } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { kinSpaceArchiveReceipt, kinSpaceSourceLists } from "./kinTeamLayout.ts";

const list = (id: string, patch: Partial<KinListDefinition>): KinListDefinition => ({
  list: KinListId.make(id),
  name: id as KinListDefinition["name"],
  prefix: "EQ",
  builtIn: false,
  states: ["open", "done"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: false,
  team: true,
  teamSince: 0,
  amount: false,
  currency: "INR",
  archivedAt: null,
  rev: 1,
  open: 0,
  ...patch,
});

describe("kinSpaceSourceLists", () => {
  it("offers only active company lists shared with the team, as list refs", () => {
    const lists = [
      list("equipment", {}),
      list("work", { builtIn: true }),
      list("ledger", { bankRegister: true }),
      list("bank_transactions", {}),
      list("expenses", {}),
      list("private_notes", { team: false, teamSince: null }),
      list("old_kit", { archivedAt: "2026-11-01T00:00:00.000Z" as never }),
      list("salaries", { sensitive: true }),
    ];
    expect(kinSpaceSourceLists(lists, undefined)).toEqual([
      { ref: "list:equipment", name: "equipment" },
    ]);
  });
});

it("says which kind of Space was archived", () => {
  expect(kinSpaceArchiveReceipt(true, mSource)).toBe("Team space archived.");
  expect(kinSpaceArchiveReceipt(false, mSource)).toBe("Space archived.");
});
