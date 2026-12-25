import type { AvalonEnginePeople, AvalonEngineRole } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { avalonNeedPick, avalonRoleChosen, avalonRolesLeft } from "./rolePeople.ts";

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
