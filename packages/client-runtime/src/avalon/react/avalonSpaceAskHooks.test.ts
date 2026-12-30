import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { createAvalonSessionEnds } from "../avalonSessionEnd.ts";
import { makeAvalonSpaceAsks } from "./avalonSpaceAskHooks.ts";

const studio = { environmentId: EnvironmentId.make("studio"), orgId: AvalonOrgId.make("org") };
const other = { ...studio, environmentId: EnvironmentId.make("other") };

it("what one person asked for never goes out as the next one signed in here", async () => {
  const ends = createAvalonSessionEnds();
  const asks = makeAvalonSpaceAsks(AtomRegistry.make(), ends);
  asks.put(studio, { words: "Ana's plans", waiting: true });
  asks.put(other, { words: "Kept", waiting: true });
  await ends.end(studio.environmentId, "session_lapsed");
  expect(asks.read(studio).words).toBe("Ana's plans");

  // Still on its way when Ana signs out, and answered once Ben has typed something.
  const answer = Promise.withResolvers<string | null>();
  const sent = asks.send(studio, () => answer.promise, mSource);
  await ends.end(studio.environmentId, "sign_out");
  expect(asks.read(studio)).toMatchObject({ words: "", waiting: false });
  expect(asks.read(other).words).toBe("Kept");
  asks.put(studio, { words: "Ben's own" });
  answer.resolve("offline");
  expect(await sent).toBeNull();
  expect(asks.read(studio)).toMatchObject({ words: "Ben's own", problem: null });

  // What couldn't be sent stays, with why.
  await asks.send(studio, async () => "offline", mSource);
  expect(asks.read(studio)).toMatchObject({ words: "Ben's own", problem: "offline", busy: false });
});
