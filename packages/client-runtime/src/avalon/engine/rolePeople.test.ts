import type { AvalonEnginePeople, AvalonEngineRole } from "@t3tools/contracts/avalonEngine";
import { expect, it } from "vite-plus/test";

import {
  avalonAccessOffer,
  avalonNeedPick,
  avalonRoleChosen,
  avalonRolesLeft,
  avalonTaskAssignee,
} from "./rolePeople.ts";

const by = { id: "rhea", name: "Rhea" };
const role = (id: string, more: Partial<AvalonEngineRole> = {}): AvalonEngineRole => ({
  role: id,
  name: id,
  in: [{ space: "spending", name: "Spending", version: 1, says: [] }],
  people: [],
  ...more,
});
const people = (
  roles: ReadonlyArray<AvalonEngineRole>,
  usual: string | undefined,
): AvalonEnginePeople => ({
  space: "spending",
  name: "Spending",
  version: 1,
  owners: [by],
  roles,
  ...(usual === undefined ? {} : { usual }),
  team: [
    { id: "zoya", name: "Zoya" },
    { id: "arjun", name: "Arjun" },
  ],
});
const given = { by, at: 1 };

it("chooses only the role a teammate ordinarily gets, never the next one there is", () => {
  const others = [role("bookkeeper"), role("project_lead")];
  const fresh = people([...others, role("team")], "team");
  expect(avalonRoleChosen(fresh, "zoya")?.role).toBe("team");
  expect(avalonRoleChosen(fresh, null)?.role).toBe("team");

  // Everyone has Team already: the rest is theirs to be given, and an owner's to choose.
  const everyones = people([...others, role("team", { everyone: given })], "team");
  for (const who of [null, "zoya"]) {
    expect(avalonRolesLeft(everyones, who).map((one) => one.role)).toEqual([
      "bookkeeper",
      "project_lead",
    ]);
    expect(avalonRoleChosen(everyones, who)).toBeNull();
  }
  const held = people(
    [...others, role("team", { people: [{ id: "zoya", name: "Zoya", ...given }] })],
    "team",
  );
  expect(avalonRoleChosen(held, "zoya")).toBeNull();
  expect(avalonRoleChosen(held, "arjun")?.role).toBe("team");

  // One left is no reason to take it for the usual one.
  const oneLeft = people([role("bookkeeper"), role("team", { everyone: given })], "team");
  expect(avalonRoleChosen(oneLeft, null)).toBeNull();
});

it("chooses none when the host can't say which, unless there is only one", () => {
  expect(avalonRoleChosen(people([role("every"), role("own")], undefined), "zoya")).toBeNull();
  expect(avalonRoleChosen(people([role("sales")], undefined), "zoya")?.role).toBe("sales");
});

it("gives another Space's role with this one only when it is clear which", () => {
  const roleThere = (id: string) => ({ role: id, name: id, says: [] });
  const need = {
    follow: "clients",
    none: "deals",
    space: "clients",
    name: "Clients",
    version: 1,
    people: ["zoya"],
    everyone: true,
  };
  const several = { ...need, roles: [roleThere("every"), roleThere("own")] };
  expect(avalonNeedPick(several, {})).toBeUndefined();
  expect(avalonNeedPick({ ...several, usual: "own" }, {})?.role).toBe("own");
  expect(avalonNeedPick({ ...several, usual: "own" }, { clients: null })).toBeUndefined();
  expect(avalonNeedPick(several, { clients: "every" })?.role).toBe("every");
  expect(avalonNeedPick({ ...need, roles: [roleThere("sales")] }, {})?.role).toBe("sales");
});

it("tells who a task was just given to, and nobody for any other save", () => {
  const owner = "zoya";
  expect(avalonTaskAssignee([{ do: "add", kind: "tasks", with: { what: "Call", owner } }])).toBe(
    owner,
  );
  expect(avalonTaskAssignee([{ do: "edit", id: "tasks:4", rev: 1, with: { owner } }])).toBe(owner);
  expect(
    avalonTaskAssignee([
      { do: "add", kind: "tasks", with: { what: "Call" } },
      { do: "add", kind: "deals", with: { owner } },
      { do: "edit", id: "tasks:4", with: { what: "Call back" } },
      { do: "edit", id: "tasks:4", with: { owner: null } },
      { do: "edit", id: "deals:4", with: { owner } },
      { do: "move", id: "tasks:4", by: "start", with: { owner } },
      { do: "reverse", id: "tasks:4" },
    ]),
  ).toBeNull();
});

it("offers the usual role only to a teammate who can't open the Space", () => {
  const need = {
    follow: "clients",
    none: "deals",
    space: "clients",
    name: "Clients",
    version: 7,
    people: ["zoya"],
    everyone: true,
    roles: [],
  };
  const inside = { space: "claims", name: "Claims", version: 3, says: [], needs: [need] };
  const team = role("team", {
    in: [{ space: "spending", name: "Spending", version: 2, says: [] }, inside],
    people: [{ id: "arjun", name: "Arjun", ...given }],
  });
  const read = people([role("bookkeeper"), team], "team");
  expect(avalonAccessOffer(read, "zoya")).toEqual({
    person: { id: "zoya", name: "Zoya" },
    space: "Spending",
    role: team,
    needs: [need],
    // Every version whose words an owner is shown, so the host can refuse if one has moved on.
    read: [
      { space: "spending", version: 2 },
      { space: "claims", version: 3 },
      { space: "clients", version: 7 },
    ],
    changes: [
      { space: "spending", role: "team", person: "zoya", has: true },
      { space: "claims", role: "team", person: "zoya", has: true },
    ],
  });
  // Has it, is an owner, is an agent or unknown.
  for (const id of ["arjun", "rhea", "agent_max"]) expect(avalonAccessOffer(read, id)).toBeNull();
  // Everyone's already, or no role is clearly the one to give.
  expect(avalonAccessOffer(people([role("team", { everyone: given })], "team"), "zoya")).toBeNull();
  expect(avalonAccessOffer(people([role("every"), role("own")], undefined), "zoya")).toBeNull();
});
