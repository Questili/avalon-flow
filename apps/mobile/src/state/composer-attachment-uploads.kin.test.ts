import {
  AuthKinChatScope,
  AuthStandardClientScopes,
  EnvironmentId,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type UploadOptions = {
  signal: AbortSignal;
  onProgress?: (progress: { bytesSent: number; totalBytes: number }) => void;
};

const native = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  server: new Map<string, Uint8Array | null>(),
  nextId: 0,
  transfer:
    vi.fn<(uri: string, url: string, options: UploadOptions) => Promise<{ status: number }>>(),
}));

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: Parameters<typeof appAtomRegistry.get>[0]) => appAtomRegistry.get(atom),
}));
vi.mock("expo-file-system", () => {
  const uriOf = (parent: string | { uri: string }) =>
    typeof parent === "string" ? parent : parent.uri;
  class Directory {
    readonly uri: string;
    constructor(parent: string | { uri: string }, name?: string) {
      this.uri = [uriOf(parent), name].filter(Boolean).join("/");
    }
    create() {}
    list() {
      return [];
    }
  }
  class File {
    readonly uri: string;
    constructor(parent: string | { uri: string }, name?: string) {
      this.uri = [uriOf(parent), name].filter(Boolean).join("/");
    }
    get exists() {
      return native.files.has(this.uri);
    }
    create() {
      native.files.set(this.uri, new Uint8Array());
    }
    async text() {
      return Buffer.from(native.files.get(this.uri)!).toString("utf8");
    }
    write(value: string, options?: { encoding?: string }) {
      native.files.set(
        this.uri,
        Buffer.from(value, options?.encoding === "base64" ? "base64" : "utf8"),
      );
    }
    moveSync(destination: File) {
      native.files.set(destination.uri, native.files.get(this.uri)!);
      native.files.delete(this.uri);
    }
    delete() {
      native.files.delete(this.uri);
    }
    upload(url: string, options: UploadOptions) {
      return native.transfer(this.uri, url, options);
    }
  }
  return {
    Directory,
    File,
    Paths: { document: new Directory("file:///documents"), cache: new Directory("file:///cache") },
    UploadType: { BINARY_CONTENT: 0 },
  };
});
vi.mock("../lib/uuid", () => ({ uuidv4: () => "upload", randomHex: () => "abcd" }));
vi.mock("../features/sharing/incoming-share-storage", () => ({
  loadIncomingShareDrafts: async () => [],
}));
vi.mock("./entities", () => ({
  useProjects: () => [],
  useServerConfigs: () => new Map(),
  useThreadShells: () => [],
  useVisibleThreadShells: () => [],
}));
vi.mock("./projects", () => ({ environmentProjects: {} }));
vi.mock("./git", () => ({ gitEnvironment: {} }));
vi.mock("./threads", () => ({ threadEnvironment: {} }));
vi.mock("./orchestration", () => ({ orchestrationEnvironment: {} }));
vi.mock("./use-atom-command", () => ({ useAtomCommand: () => async () => undefined }));
vi.mock("./workspace", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    workspaceConnections: {
      environmentsAtom: Atom.make([
        { environmentId: "environment-1", connectionState: "connected" },
      ]).pipe(Atom.keepAlive),
    },
  };
});
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    serverEnvironment: { configValueAtom: Atom.family(() => Atom.make(null)) },
    environmentServerConfigsAtom: Atom.make(
      new Map([["environment-1", { environment: { capabilities: {} } }]]),
    ).pipe(Atom.keepAlive),
  };
});
// The phone's session for this host, as the host answered it (or not yet).
vi.mock("./session", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const { sessionGrantsScope } = await import("@t3tools/contracts");
  const sessionAtom = Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(
    AsyncResult.initial(),
  ).pipe(Atom.keepAlive);
  const sessionHasScope = (
    result: AsyncResult.AsyncResult<AuthSessionState, unknown>,
    scope: AuthEnvironmentScope,
  ) => {
    const session = AsyncResult.getOrElse(result, () => null);
    return result._tag !== "Failure" && session !== null && sessionGrantsScope(session, scope);
  };
  return {
    sessionAtom,
    sessionHasScope,
    readEnvironmentScope: (_environmentId: string, scope: AuthEnvironmentScope) =>
      sessionHasScope(appAtomRegistry.get(sessionAtom), scope),
    useEnvironmentsWithScope: () => new Set(["environment-1"]),
    environmentSession: {
      sessionStateAtom: () => sessionAtom,
      preparedConnectionValueAtom: Atom.family(() =>
        Atom.make(Option.some({ httpBaseUrl: "https://environment.example/" })),
      ),
    },
  };
});
// The phone refuses a session without the upload scope before it asks (`attachmentUpload.ts`).
vi.mock("./attachments", async () => {
  const Effect = await import("effect/Effect");
  return {
    attachmentEnvironment: {
      createUploadUrl: {
        run: () =>
          Effect.sync(() => {
            const id = `pending-${++native.nextId}`;
            native.server.set(id, null);
            return { attachmentId: id, relativeUrl: `/upload/${id}`, expiresAt: 1 };
          }),
      },
      remove: Symbol("remove"),
    },
  };
});
vi.mock("./assets", () => ({ assetEnvironment: { createUrl: (input: unknown) => input } }));
vi.mock("./use-thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    editingQueuedMessageIdsAtom: Atom.make<Record<string, boolean>>({}).pipe(Atom.keepAlive),
    dispatchingQueuedMessageIdsAtom: Atom.make<Record<string, true>>({}).pipe(Atom.keepAlive),
    useThreadOutboxMessages: () => ({}),
    retryingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
    threadOutboxShellStatusesAtom: Atom.make(new Map()),
  };
});

import { AsyncResult, type Atom } from "effect/reactivity";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
} from "../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";
import {
  composerAttachmentUploadsAtom,
  createComposerAttachmentUploadWorker,
} from "./composer-attachment-uploads";
import * as sessionModule from "./session";
import { threadOutboxManager } from "./thread-outbox";
import * as drafts from "./use-composer-drafts";

const { sessionAtom } = sessionModule as unknown as {
  sessionAtom: Atom.Writable<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
};
const environmentId = EnvironmentId.make("environment-1");
// A Kin chat's draft on that host: `kin:<environment>:<org>:<chat>`.
const draftKey = "kin:environment-1:org-1:chat-1";
const draftsUri = "file:///documents/composer-drafts/drafts.json";
const config = { environment: { capabilities: {} } };
const photo: DraftComposerAttachment = {
  id: "photo-1",
  type: "image",
  name: "photo.png",
  mimeType: "image/png",
  sizeBytes: 3,
  dataUrl: "data:image/png;base64,YWJj",
  previewUri: "data:image/png;base64,YWJj",
};
let dispose: (() => void) | undefined;

const session = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
  AsyncResult.success({ authenticated: true, scopes } as unknown as AuthSessionState);

/** What the Kin composer reads to decide whether Send is usable, and what it says. */
function composer() {
  const input = {
    environmentId,
    attachments: drafts.getComposerDraftSnapshot(draftKey).attachments,
    connected: true,
    serverConfig: config,
    states: appAtomRegistry.get(composerAttachmentUploadsAtom),
  };
  return {
    stillUploading: composerAttachmentsStillUploading(input),
    says: composerAttachmentUploadBlockReason(input),
  };
}

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  native.files.clear();
  native.server.clear();
  native.nextId = 0;
  native.files.set(draftsUri, Buffer.from('{"schemaVersion":1,"drafts":{}}'));
  drafts.resetComposerDraftsLoadState();
  appAtomRegistry.set(drafts.composerDraftsAtom, {
    [draftKey]: { text: "", attachments: [photo] },
  });
  appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
  appAtomRegistry.set(composerAttachmentUploadsAtom, {});
  await drafts.flushComposerDrafts();
  native.transfer.mockReset();
  native.transfer.mockImplementation(async (uri, url, options) => {
    const bytes = native.files.get(uri)!;
    options.onProgress?.({ bytesSent: bytes.length, totalBytes: bytes.length });
    native.server.set(url.split("/").at(-1)!, bytes);
    return { status: 204 };
  });
});

afterEach(async () => {
  dispose?.();
  dispose = undefined;
  appAtomRegistry.set(sessionAtom, AsyncResult.initial());
  drafts.resetComposerDraftsLoadState();
  vi.restoreAllMocks();
});

async function settle() {
  const worker = createComposerAttachmentUploadWorker();
  dispose = worker.dispose;
  await worker.queue.settled();
}

describe("a phone's attachment uploads follow what its host allows", () => {
  it("uploads a Kin teammate's photo from their chat-only session", async () => {
    appAtomRegistry.set(sessionAtom, session([AuthKinChatScope]));
    await settle();
    expect(native.transfer).toHaveBeenCalledOnce();
    expect([...native.server.values()].map((bytes) => bytes?.length)).toEqual([3]);
    expect(composer()).toEqual({ stillUploading: false, says: null });
  });

  it("uploads the owner's photo from a full pairing", async () => {
    appAtomRegistry.set(sessionAtom, session(AuthStandardClientScopes));
    await settle();
    expect(native.transfer).toHaveBeenCalledOnce();
    expect(composer()).toEqual({ stillUploading: false, says: null });
  });

  it("says so, and lets the person retry or remove, when the host refuses uploads", async () => {
    appAtomRegistry.set(sessionAtom, session([]));
    await settle();
    expect(native.transfer).not.toHaveBeenCalled();
    expect(native.server.size).toBe(0);
    expect(composer()).toEqual({
      stillUploading: false,
      says: "Retry or remove the failed attachment",
    });
  });

  it("waits, without failing, while the host has not answered for the session", async () => {
    await settle();
    expect(native.transfer).not.toHaveBeenCalled();
    expect(composer()).toEqual({ stillUploading: true, says: null });
  });
});
