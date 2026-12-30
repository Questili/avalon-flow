import {
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  sessionGrantsScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { expect, it } from "@effect/vitest";
import { beforeEach, describe, vi } from "vite-plus/test";

const held = vi.hoisted(() => ({ scopes: [] as ReadonlyArray<string> }));

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
// The host's own commands; what is under test is the phone's gate in front of them.
vi.mock("@t3tools/client-runtime/state/attachments", async () => {
  const Effect = await import("effect/Effect");
  const command = (name: string) => ({ run: () => Effect.succeed(name) });
  return {
    createAttachmentEnvironmentAtoms: () => ({
      createUploadUrl: command("createUploadUrl"),
      remove: command("remove"),
      checkHttpOrigin: command("checkHttpOrigin"),
    }),
  };
});
vi.mock("./session", () => ({
  readEnvironmentScope: (_environmentId: string, scope: AuthEnvironmentScope) =>
    sessionGrantsScope({ authenticated: true, scopes: held.scopes as never }, scope),
}));

import { attachmentEnvironment } from "./attachments";

const environmentId = EnvironmentId.make("environment-1");
const run = (command: typeof attachmentEnvironment.remove) =>
  Effect.exit(command.run({} as never, { environmentId, input: {} } as never));

beforeEach(() => {
  held.scopes = [];
});

const commands = () => [
  attachmentEnvironment.createUploadUrl as never,
  attachmentEnvironment.remove,
];

const allowed = [
  { who: "an Avalon teammate (chat only)", scopes: [AuthAvalonChatScope] },
  { who: "the owner's pairing", scopes: AuthStandardClientScopes },
];
const refused = [
  { who: "no scope", scopes: [] },
  { who: "a read-only pairing", scopes: [AuthOrchestrationReadScope] },
];

describe("the phone's attachment commands ask the host only what it allows the session", () => {
  it.effect.each(allowed)(
    "$who may ask for an upload URL and drop its own pending upload",
    ({ scopes }) =>
      Effect.gen(function* () {
        held.scopes = scopes;
        const [createUploadUrl, remove] = commands();
        expect(yield* run(createUploadUrl!)).toEqual(Exit.succeed("createUploadUrl"));
        expect(yield* run(remove!)).toEqual(Exit.succeed("remove"));
      }),
  );

  it.effect.each(refused)("$who may do neither", ({ scopes }) =>
    Effect.gen(function* () {
      held.scopes = scopes;
      for (const command of commands()) {
        const exit = yield* run(command);
        expect(Exit.isFailure(exit)).toBe(true);
        expect(JSON.stringify(exit)).toContain("EnvironmentAuthorizationError");
      }
    }),
  );
});
