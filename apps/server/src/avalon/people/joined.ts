import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { tellOwners } from "../bell/bell.ts";
import { awakeSources } from "../spaceEngine/asleep.ts";
import { readBody } from "../spaceEngine/build/body.ts";
import { listed } from "../spaceEngine/build/words.ts";
import { PROMISES } from "../spaceEngine/promises/builtIn.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";

/** What the news that someone joined is about: over once an owner opens a Space to them. */
export const joinedNews = (personId: string) => `avalon-joined:${personId}`;

/** Someone new starts with only what everyone has, so the owners hear when that is nothing. */
export const tellJoined = Effect.fn("AvalonPeople.tellJoined")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly name: string;
}) {
  const { orgId, personId, name } = input;
  const store = yield* spaceStore();
  // The list everyone has is no news.
  const awake = awakeSources(yield* store.company(orgId)).filter((one) => one.space !== PROMISES);
  const everyones = new Set(
    (yield* store.held(orgId)).flatMap((one) => (one.person === null ? [one.space] : [])),
  );
  const opens = awake.filter((one) => everyones.has(one.space));
  yield* tellOwners({
    orgId,
    coOwners: true,
    news: {
      id: joinedNews(personId),
      title: `${name} joined`,
      line:
        awake.length === 0
          ? "They can chat with the team"
          : opens.length === 0
            ? "They can't open any Space yet. Choose which."
            : `They can open ${listed(opens.map(({ space, body }) => readBody(space, body).def?.name ?? space))}`,
      to: { _tag: "person", personId },
    },
  });
});
