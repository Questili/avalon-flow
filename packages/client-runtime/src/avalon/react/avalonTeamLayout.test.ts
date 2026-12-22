import { AvalonListId, type AvalonListDefinition } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { avalonSpaceArchiveReceipt, avalonSpaceSourceLists } from "./avalonTeamLayout.ts";

const list = (id: string, patch: Partial<AvalonListDefinition>): AvalonListDefinition => ({
  list: AvalonListId.make(id),
  name: id as AvalonListDefinition["name"],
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

describe("avalonSpaceSourceLists", () => {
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
    expect(avalonSpaceSourceLists(lists, undefined)).toEqual([
      { ref: "list:equipment", name: "equipment" },
    ]);
  });
});

it("says which kind of Space was archived", () => {
  expect(avalonSpaceArchiveReceipt(true, mSource)).toBe("Team space archived.");
  expect(avalonSpaceArchiveReceipt(false, mSource)).toBe("Space archived.");
});
