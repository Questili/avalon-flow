import { ORG } from "../../../kin-verify/instance.ts";
import type { SimRule } from "../../types.ts";
import { answer, tap, type } from "./fixtures.ts";

const createdAt = "2026-12-01T09:00:00.000Z";
const account = (n: number) => ({
  accountId: `settings-paper-account-${n}`,
  platform: "instagram",
  name: `Ambermill paper catalogue ${n}`,
  handle: `ambermillpaper${n}`,
  problem: null,
});
const accounts = (count: number) => Array.from({ length: count }, (_, n) => account(n + 1));
export const openSocialGroup = tap("Open: Ambermill Paper Catalogue");
export const checkSocialKey = [
  tap("Connect accounts"),
  type("Profile key", "settings-proof-inert-key"),
  tap("Check the key"),
] as const;

export function socialView(count: number, problem: string | null = null) {
  return {
    orgId: ORG,
    groups: [
      {
        groupId: "settings-paper-group",
        kind: "own",
        clientId: null,
        label: "Ambermill Paper Catalogue",
        service: "Paper Catalogue Social",
        profileName: "Paper catalogue",
        accounts: accounts(count),
        problem,
        checkedAt: createdAt,
        connectedAt: createdAt,
      },
    ],
    clients: [],
    ownFree: false,
    service: {
      label: "Paper Catalogue Social",
      keyUrl: "https://social.paper.example/settings",
      setup: "Make a key for one catalogue profile.",
    },
  };
}

export function socialList(count: number, problem: string | null = null): SimRule {
  return answer("kin.social.list", socialView(count, problem));
}

export function socialCheck(count: number): SimRule {
  return answer("kin.social.check", {
    checkId: "settings-paper-check",
    label: "Ambermill Paper Catalogue",
    profileName: "Paper catalogue",
    accounts: accounts(count),
    expiresAt: "2099-01-01T00:00:00.000Z",
  });
}
