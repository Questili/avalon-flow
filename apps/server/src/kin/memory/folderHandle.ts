// @effect-diagnostics nodeBuiltinImport:off -- changes a folder's mode through a descriptor opened beneath its parent, which Effect's FileSystem cannot express.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { descriptorBackend, openRelative } from "../openBeneath.ts";

export type FolderHandle = NodeFS.promises.FileHandle;

const { O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0 } = NodeFS.constants;

export class FolderHandleError extends Schema.TaggedError<FolderHandleError>()(
  "FolderHandleError",
  { cause: Schema.Defect() },
) {}
const fail = (cause: unknown) => new FolderHandleError({ cause });

const closing = (open: () => Promise<FolderHandle>) =>
  Effect.acquireRelease(Effect.tryPromise({ try: open, catch: fail }), (handle) =>
    Effect.promise(() => handle.close().catch(() => undefined)),
  );

/** The folder holding `folder`, opened by path without following a link at its last name. */
export const openParentFolder = (folder: string) =>
  closing(() =>
    NodeFS.promises.open(NodePath.dirname(folder), O_RDONLY | O_DIRECTORY | O_NOFOLLOW),
  );

/**
 * `name` opened beneath `parent`'s descriptor, never following a link: a link there fails to open.
 * Linux opens with `O_PATH`, so a folder its owner made unreadable still opens.
 */
export const openFolderBeneath = (parent: FolderHandle, name: string) =>
  closing(async () => {
    const backend = await descriptorBackend();
    return openRelative(parent, name, backend?.walkFlags ?? O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  });

/**
 * Makes an opened folder owner-only (0700). An `O_PATH` descriptor can't `fchmod`, so Linux falls
 * back to its `/proc/self/fd` name, which names the opened folder itself, never a link.
 */
export const makeOwnerOnly = (handle: FolderHandle) =>
  Effect.tryPromise({
    try: () =>
      handle.chmod(0o700).catch(() => NodeFS.promises.chmod(`/proc/self/fd/${handle.fd}`, 0o700)),
    catch: fail,
  });
