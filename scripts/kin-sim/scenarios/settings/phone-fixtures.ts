import type { SimScenario } from "../../types.ts";

export const legacyCompanyMailbox = "Old connection link → accounts@ambermill.example";

export const legacyConnections = "kin/{environmentId}/{orgId}/connections";
export const legacyGitHub = "Old Connections link → GitHub";

export function phoneSettings(
  name: string,
  title: string,
  route: string,
  covers: ReadonlyArray<string>,
  fixture: Pick<SimScenario, "as" | "rules" | "setup"> = { as: "owner" },
): SimScenario {
  return {
    id: `settings.phone-${name}`,
    title,
    covers,
    as: fixture.as,
    open: { phone: route },
    ...(fixture.rules === undefined ? {} : { rules: fixture.rules }),
    ...(fixture.setup === undefined ? {} : { setup: fixture.setup }),
    settle: "idle",
  };
}
