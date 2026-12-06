import { expect, it } from "vite-plus/test";
import { coverage } from "./cli.ts";

it("reports only catalogue-matched role claims and separates recipes from missing witnesses", async () => {
  const { roles, pending } = await coverage();
  expect(roles.map(({ role }) => role)).toEqual(["owner", "co-owner", "lead", "teammate"]);
  expect(roles[0]?.derivedWebRecipes).toBe(0);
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
