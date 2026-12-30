import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../../config.ts";

/** Legacy branch prefix Avalon used for memory PRs; still ignored by GitHub watch triggers. */
export const WRITE_BRANCH_PREFIX = STORED_ID.writeBranch;

export class MemoryConfig extends Context.Service<
  MemoryConfig,
  {
    readonly baseDirectory: string;
    readonly defaultBranch?: string;
    readonly repositories: ReadonlyArray<{
      readonly orgId: AvalonOrgId;
      readonly repoUrl: string;
      readonly path: string;
      /** `owner/name` when `repoUrl` is on github.com; kept for GitHub watch exclusion. */
      readonly githubRepo?: string;
    }>;
  }
>()("t3/avalon/memory/MemoryConfig") {}

export const githubRepoOf = (repoUrl: string) => {
  try {
    const url = new URL(repoUrl.replace(/^git@github\.com:/i, "ssh://git@github.com/"));
    if (
      (url.protocol !== "https:" && url.protocol !== "ssh:") ||
      !["github.com", "www.github.com"].includes(url.hostname.toLowerCase())
    )
      return undefined;
    return /^\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.pathname)?.[1];
  } catch {
    return undefined;
  }
};

export const layer = (
  repositories: ReadonlyArray<{ readonly orgId: AvalonOrgId; readonly repoUrl: string }> = [],
) =>
  Layer.effect(
    MemoryConfig,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const path = yield* Path.Path;
      const configured = repositories.map((repo) => {
        const githubRepo = githubRepoOf(repo.repoUrl);
        return {
          ...repo,
          path: encodeURIComponent(repo.orgId),
          ...(githubRepo === undefined ? {} : { githubRepo }),
        };
      });
      return MemoryConfig.of({
        baseDirectory: path.join(config.stateDir, STORED_ID.folder),
        repositories: configured,
      });
    }),
  );

export const configuredRepositories = Config.schema(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ orgId: AvalonOrgId, repoUrl: Schema.String })),
  ),
  "AVALON_MEMORY_REPOSITORIES",
).pipe(Config.withDefault([]));
