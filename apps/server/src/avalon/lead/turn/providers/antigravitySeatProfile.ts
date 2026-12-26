// oxlint-disable effecttsgo/node-builtin-import -- lstat, an exclusive owner-only open and rename keep the sign-in copy atomic and off links.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as AcpErrors from "effect-acp/errors";

import { readAntigravityChildWork } from "../../../../provider/acp/AntigravityChildWork.ts";

type Runtime = AcpSessionRuntime.AcpSessionRuntime["Service"];

/**
 * A company seat's Antigravity profile (`GEMINI_HOME`): beside the instance's own, which links the
 * person's `~/.gemini` servers, rules and skills. The seat's holds only agy's own files and a copy
 * of the instance's sign-in.
 */
export const antigravitySeatProfile = (profileDirectory: string) => `${profileDirectory}-isolated`;

// Keep the original profile for native Gemini API key accounts. The host-enforced key
// mode has a separate profile so it cannot pick up a previous Google login.
export const antigravityProfile = (directory: string, isolatedKey: boolean) =>
  isolatedKey ? directory + "-api" : directory;

export const antigravityProfiles = (directory: string) => [
  directory,
  antigravityProfile(directory, true),
];

/** Both kinds of company seat share the usage permission of their original instance. */
export const antigravityOwnerProfile = (directory: string) =>
  directory.replace(/-isolated$/, "").replace(/-api$/, "");

/**
 * Where a seat's agy launches. `prepareAntigravityProfile` links from `<userHome>/.gemini` only what
 * exists there, and this home never does, so nothing of the person's is linked.
 */
export const antigravitySeatLaunch = (profileDirectory: string) => ({
  profileDirectory: antigravitySeatProfile(profileDirectory),
  userHome: NodePath.join(antigravitySeatProfile(profileDirectory), "no-user-home"),
});

const SIGN_IN_FILES = ["antigravity-oauth-token", "acp_token.json"] as const;
const signInPaths = (profileDirectory: string) =>
  SIGN_IN_FILES.map((name) => NodePath.join(profileDirectory, "antigravity-acp", name));

const shareFailed = (cause: unknown) =>
  new AcpErrors.AcpTransportError({
    detail: "The Antigravity sign-in could not be shared into the company seat's profile.",
    cause,
  });

let copies = 0;

/** A link at either end is refused: rename replaces the file, never what a link points at. */
const copyOnce = async (source: string, target: string, platform: NodeJS.Platform) => {
  const info = await NodeFSP.lstat(source).catch(() => undefined);
  const existing = await NodeFSP.lstat(target).catch(() => undefined);
  if (existing?.isSymbolicLink())
    throw new Error(`A link stands where the sign-in goes: ${target}`);
  if (info === undefined) return NodeFSP.rm(target, { force: true });
  if (!info.isFile()) throw new Error(`The instance's sign-in is not a plain file: ${source}`);
  // Another seat may be launching from the same copy, so it is replaced whole.
  const temporary = `${target}.${process.pid}.${(copies += 1)}.tmp`;
  const mode = info.mode & 0o600;
  try {
    const contents = await NodeFSP.readFile(source);
    const handle = await NodeFSP.open(temporary, "wx", mode);
    try {
      await handle.writeFile(contents);
      if (platform !== "win32") await handle.chmod(mode);
    } finally {
      await handle.close();
    }
    await NodeFSP.rename(temporary, target);
  } catch (error) {
    await NodeFSP.rm(temporary, { force: true });
    throw error;
  }
};

/**
 * Copies the instance's sign-in into the seat profile before each seat launch, so a sign-in in
 * Settings reaches it. Google refresh tokens don't rotate, so the copy stays valid.
 */
export const shareAntigravitySignIn = Effect.fn("shareAntigravitySignIn")(function* (
  profileDirectory: string,
) {
  const platform = yield* HostProcess.Platform;
  yield* Effect.tryPromise({
    try: async () => {
      const targets = signInPaths(antigravitySeatProfile(profileDirectory));
      for (const [index, source] of signInPaths(profileDirectory).entries())
        await copyOnce(source, targets[index]!, platform);
    },
    catch: shareFailed,
  });
});

/** Removes the seat's copy of the sign-in: on sign-out, and when the instance's scope closes. */
export const forgetAntigravitySignIn = (profileDirectory: string) =>
  Effect.forEach(
    signInPaths(antigravitySeatProfile(profileDirectory)),
    (file) =>
      Effect.tryPromise({
        try: () => NodeFSP.rm(file, { force: true }),
        catch: shareFailed,
      }),
    { concurrency: "unbounded", discard: true },
  ).pipe(
    Effect.catch((error) =>
      Effect.logWarning("The company seat's Antigravity sign-in copy could not be removed.", {
        error,
      }),
    ),
  );

/**
 * Which of an instance's sessions run on the seat profile, so readers of agy's session logs look
 * in the right folder. Sessions are recorded as a seat's runtime starts, loads, resumes or forks.
 */
export const makeAntigravitySeatSessions = () => {
  const seatSessions = new Set<string>();
  const remember = (seat: boolean | undefined, sessionId: string) =>
    Effect.sync(() => {
      if (seat === true) seatSessions.add(sessionId);
    });
  return {
    /** The profile a runtime launches on. */
    launchProfile: (seat: boolean | undefined, profileDirectory: string | undefined) =>
      seat === true && profileDirectory !== undefined
        ? antigravitySeatProfile(profileDirectory)
        : profileDirectory,
    /** The profile holding a session's logs. */
    profileOf: (sessionId: string, profileDirectory: string) =>
      seatSessions.has(sessionId) ? antigravitySeatProfile(profileDirectory) : profileDirectory,
    track: (seat: boolean | undefined, runtime: Runtime): Runtime =>
      seat !== true
        ? runtime
        : {
            ...runtime,
            start: (...args) =>
              runtime
                .start(...args)
                .pipe(Effect.tap((started) => remember(seat, started.sessionId))),
            loadSession: (sessionId, ...args) =>
              remember(seat, sessionId).pipe(
                Effect.andThen(runtime.loadSession(sessionId, ...args)),
              ),
            resumeSession: (sessionId, ...args) =>
              remember(seat, sessionId).pipe(
                Effect.andThen(runtime.resumeSession(sessionId, ...args)),
              ),
            forkSession: (...args) =>
              runtime
                .forkSession(...args)
                .pipe(Effect.tap((forked) => remember(seat, forked.sessionId))),
          },
  };
};

/** A historical session can predate the host changing its auth policy. */
export const readAntigravityChildWorkOfSeatOrOwn = Effect.fn("Antigravity.readChildWork")(
  function* (input: Parameters<typeof readAntigravityChildWork>[0]) {
    for (const owner of antigravityProfiles(input.profileDirectory)) {
      for (const profileDirectory of [owner, antigravitySeatProfile(owner)]) {
        const found = yield* readAntigravityChildWork({ ...input, profileDirectory });
        if (found.length > 0) return found;
      }
    }
    return [];
  },
);
