import { KinPeopleProfilesResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimRule } from "../../types.ts";
import { answer, tap } from "./fixtures.ts";

const readProfiles = Schema.toCodecJson(KinPeopleProfilesResult);
const decodeProfiles = Schema.decodeUnknownSync(readProfiles);
const encodeProfiles = Schema.encodeSync(readProfiles);
export const openZoya = tap("Open Zoya Sheikh");
export const paperLogin = "zoya-paper";
export const openGithubName = tap(`GitHub username: ${paperLogin}`);

export function teamGithubProfile(pending = false, extra: ReadonlyArray<SimRule> = []) {
  return async (sim: SimHandle) => {
    const profiles = decodeProfiles(await sim.rpc("owner", "kin.people.profiles"));
    await sim.setRules([
      ...extra,
      answer(
        "kin.people.profiles",
        encodeProfiles({
          ...profiles,
          profiles: profiles.profiles.map((profile) =>
            profile.displayName !== "Zoya Sheikh"
              ? profile
              : {
                  ...profile,
                  githubLogin: paperLogin,
                  ...(pending ? { githubLoginPending: true as const } : {}),
                },
          ),
        }),
      ),
    ]);
  };
}
