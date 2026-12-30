import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { profiles } from "../lead/AvalonLeadProvision.ts";
import { agentCharacterFor } from "../lead/agentPage.ts";

export const agentsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const visible = yield* profiles(viewer, { includeRetired: true });
      return Stream.fromIterable(visible).pipe(
        Stream.mapEffect((agent) =>
          Effect.gen(function* () {
            const { agentId, name, domain, charter, intro, roleTags, paused, retired } = agent;
            const { character, avalonCharacter, ownCharacter } = yield* agentCharacterFor({
              by: viewer,
              orgId: viewer.orgId,
              agentId,
            });
            const status = retired ? "Retired" : paused ? "Paused" : "Active";
            return {
              row: {
                agentId,
                name,
                domain,
                charter,
                intro,
                roleTags,
                status,
                character,
                avalonCharacter,
                ownCharacter,
              },
              text: [
                `# ${name} · ${domain} (${status})`,
                intro,
                charter,
                character?.body ?? avalonCharacter,
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }),
        ),
      );
    }),
  );
