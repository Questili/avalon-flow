import { expect, it } from "vite-plus/test";
import { coverage } from "./cli.ts";

it("reports only catalogue-matched role claims and separates recipes from missing witnesses", async () => {
  const { roles, pending } = await coverage();
  expect(
    roles.map(({ role, derivedWebRecipes, authoredWebIds, authoredNonmatchingWebClaims }) => [
      role,
      derivedWebRecipes,
      authoredWebIds,
      authoredNonmatchingWebClaims,
    ]),
  ).toEqual([
    ["owner", 0, 1341, 0],
    ["co-owner", 931, 57, 0],
    ["lead", 553, 10, 0],
    ["teammate", 451, 25, 2],
  ]);
  for (const role of ["lead", "teammate"]) {
    const row = roles.find((one) => one.role === role);
    expect(row?.derivedWebIdsWithoutOriginal).toBeGreaterThan(0);
    expect(row?.webScenariosNeedingWitness).toBeGreaterThan(0);
    expect(row?.nativeScenariosNeedingWitness.phone).toBeGreaterThan(0);
    expect(
      pending.some(
        (entry) => entry.as === role && entry.surface === "web" && entry.reason.includes("witness"),
      ),
    ).toBe(true);
  }
});
