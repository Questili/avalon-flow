import { describe, expect, it } from "@effect/vitest";
import { mSource } from "gt-react-native";
import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import { AvalonOrgId, AvalonChatId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { ComposerContextId, type FileContextRecord } from "@t3tools/contracts/composerContext";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { onTestFinished, vi } from "vite-plus/test";

const storage = vi.hoisted(() => {
  let document = JSON.stringify({ schemaVersion: 1, drafts: {} });
  let failNext = false;
  let onWrite: (() => void) | undefined;
  return {
    onNextWrite(run: () => void) {
      onWrite = run;
    },
    failNextWrite() {
      failNext = true;
    },
    remove: vi.fn(async (_uri: string) => undefined),
    releaseUploads: vi.fn(async (_environmentId: string, _ids: ReadonlyArray<string>) => undefined),
    read: () => document,
    save(value: unknown) {
      document = JSON.stringify(value);
    },
    Directory: class {
      create() {}
    },
    File: class {
      exists = true;
      parentDirectory = null;
      name = "drafts.json";
      create() {}
      moveSync() {}
      async text() {
        return document;
      }
      write(value: string) {
        if (failNext) {
          failNext = false;
          throw new Error("disk full");
        }
        document = value;
        const during = onWrite;
        onWrite = undefined;
        during?.();
      }
    },
  };
});

const clipboard = vi.hoisted(() => ({
  blocked: false,
  write: vi.fn(async (_text: string) => true),
}));

vi.mock("expo-file-system", () => ({
  Directory: storage.Directory,
  File: storage.File,
  Paths: { document: { uri: "file:///documents" } },
}));
vi.mock("../lib/composerImages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/composerImages")>()),
  removePersistedComposerAttachmentFile: storage.remove,
}));
vi.mock("../lib/attachmentUpload", () => ({
  releasePendingAttachmentUploads: storage.releaseUploads,
}));
vi.mock("../features/sharing/incoming-share-storage", () => ({
  loadIncomingShareDrafts: async () => [],
}));
// Android reports a blocked write as copied; only the access check tells.
vi.mock("expo-clipboard", () => ({ setStringAsync: clipboard.write }));
vi.mock("../lib/clipboardWriteAccess", () => ({ canWriteClipboard: () => !clipboard.blocked }));
vi.mock("expo-haptics", () => ({ ImpactFeedbackStyle: {}, impactAsync: async () => undefined }));
vi.mock("./session", () => ({ environmentSession: {} }));
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid", randomHex: () => "0000" }));

import {
  avalonComposerDraftKey,
  avalonRecordNoteDraftKey,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import { composerDraftEnvironmentId } from "../lib/composerAttachmentUploadQueue";
import { startComposerDraftOperation } from "./composerDraftOperations";
import { createAvalonOutbox } from "@t3tools/client-runtime/avalon/avalonOutbox";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { avalonDraftKey } from "../features/chats/state/avalonDraftKey";
import { avalonRescueDraft } from "../features/chats/state/avalonRescueDraft";
import { sendAvalonDraft } from "../features/chats/state/avalonSendDraft";
import {
  avalonBillsBoxProblem,
  avalonStageInBox,
  avalonSharedFileDraft,
} from "../features/chats/state/avalonStageInBox";
import { appAtomRegistry } from "./atom-registry";
import { queuedEditDraftKey } from "./queued-edit-draft-key";
import { threadOutboxManager } from "./thread-outbox";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  clearComposerDraftsEnvironment,
  composerCloudDraftsAtom,
  composerDraftsAtom,
  decodePersistedComposerState,
  flushComposerDrafts,
  getComposerDraftSnapshot,
  releaseUnusedComposerAttachmentFiles,
  removeComposerDraftAttachment,
  resetComposerDraftsLoadState,
  setComposerDraftText,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";

const host = EnvironmentId.make("6f1d2c3b-0000-4000-8000-00000000a11e");
const key = avalonDraftKey(host, "org-1", "chat-1");
const pdf = (id: string, name: string) => ({
  type: "file" as const,
  id,
  name,
  mimeType: "application/pdf",
  sizeBytes: 10,
  fileUri: `file:///documents/t3-composer-attachments/${id}.pdf`,
});
const quote = pdf("quote", "lantern-quote.pdf");
// Uploaded already: the pending upload is the other thing a wrong cleanup would release.
const receipt = {
  ...pdf("receipt", "march-receipt.pdf"),
  uploadedAttachmentId: "up-1",
  uploadEnvironmentId: host,
};
const record = (file: ReturnType<typeof pdf>): FileContextRecord => ({
  version: 1,
  contextId: ComposerContextId.make(file.id),
  kind: "file",
  label: file.name,
  attachmentId: file.id,
  name: file.name,
  mimeType: file.mimeType,
  sizeBytes: file.sizeBytes,
});
const link = (file: ReturnType<typeof pdf>) => formatComposerContextReference(record(file));
const context = (files: ReadonlyArray<ReturnType<typeof pdf>>) => ({
  version: 1 as const,
  records: files.map(record),
});

/** Both ways a saved draft is read back must agree, and a second read changes nothing. */
const reload = (draftKey: string, draft: object) => {
  const live = decodePersistedComposerState({ schemaVersion: 1, drafts: { [draftKey]: draft } })
    .drafts[draftKey];
  const archived = decodePersistedComposerState({
    schemaVersion: 1,
    drafts: {},
    signedOutDrafts: { account: { drafts: { [draftKey]: draft }, queuedMessages: [] } },
  }).cloudDrafts.signedOut.account?.drafts[draftKey];
  expect(archived).toEqual(live);
  expect(
    decodePersistedComposerState({ schemaVersion: 1, drafts: { [draftKey]: live } }).drafts[
      draftKey
    ],
  ).toEqual(live);
  return live;
};

const setup = () => {
  const outbox = vi.spyOn(threadOutboxManager, "load").mockResolvedValue(true);
  onTestFinished(async () => {
    await flushComposerDrafts();
    outbox.mockRestore();
    resetComposerDraftsLoadState();
    storage.save({ schemaVersion: 1, drafts: {} });
    appAtomRegistry.set(composerDraftsAtom, {});
    appAtomRegistry.set(composerCloudDraftsAtom, { accountId: null, signedOut: {} });
    storage.remove.mockClear();
    storage.releaseUploads.mockClear();
  });
};

/** Saves `draft` as the app last left it, then opens the app on it. */
const reopen = async (draft: object) => {
  storage.save({ schemaVersion: 1, drafts: { [key]: draft } });
  resetComposerDraftsLoadState();
  appAtomRegistry.set(composerDraftsAtom, {});
  await waitForComposerDraftsLoaded();
};

describe("a draft whose box keeps files out of the text, read back after the app reopens", () => {
  it.each([
    ["one file and words", "Rent for March", [quote]],
    ["two files and words on two lines", "Rent for March\nand the deposit ", [quote, receipt]],
    ["two files and nothing typed", "", [quote, receipt]],
  ])("gains no link and no record: %s", (_name, text, files) => {
    const draft = { text, attachments: files, inlineReferences: false };
    expect(reload(key, draft)).toEqual(draft);
  });

  it("keeps the mark through a save and a reopen", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Rent");
    appendComposerDraftAttachments(key, [quote]);
    updateComposerDraftSettings(key, { inlineReferences: false });
    await flushComposerDrafts();
    const saved = { text: "Rent", attachments: [quote], inlineReferences: false };
    expect(JSON.parse(storage.read()).drafts).toEqual({ [key]: saved });
    await reopen(saved);
    expect(getComposerDraftSnapshot(key)).toEqual(saved);
  });
});

describe("a marked draft that already holds an old link keeps every file", () => {
  // As phones saved them before the fix: the reload's links and records, then the mark.
  const damaged = {
    text: `Rent ${link(quote)} for March ${link(receipt)} `,
    attachments: [quote, receipt],
    context: context([quote, receipt]),
    inlineReferences: false,
  };
  it.each([
    ["the link at the end deleted", `Rent ${link(quote)} for March `],
    ["the link mid-sentence deleted", `Rent for March ${link(receipt)} `],
    ["every word cleared", ""],
    ["the words replaced", "Only the deposit"],
  ])("%s", async (_name, edited) => {
    setup();
    await reopen(damaged);
    // Not repaired: the old words stay as they were saved.
    expect(getComposerDraftSnapshot(key).text).toBe(damaged.text);

    setComposerDraftText(key, edited);
    // The real owner check the edit's cleanup runs: no draft lets go, so nothing is deleted.
    await releaseUnusedComposerAttachmentFiles([quote, receipt]);
    expect(storage.remove).not.toHaveBeenCalled();
    expect(storage.releaseUploads).not.toHaveBeenCalled();
    expect(getComposerDraftSnapshot(key).attachments).toEqual([quote, receipt]);
    await flushComposerDrafts();
    expect(JSON.parse(storage.read()).drafts[key]).toMatchObject({
      text: edited,
      attachments: [quote, receipt],
      inlineReferences: false,
    });
  });

  it("lets a tile's remove take exactly that file", async () => {
    setup();
    await reopen(damaged);
    removeComposerDraftAttachment(key, receipt.id);
    expect(getComposerDraftSnapshot(key).attachments).toEqual([quote]);
    // The remove's own scheduled sweep and this one may both get there; only `receipt` goes.
    await releaseUnusedComposerAttachmentFiles([quote, receipt]);
    expect(new Set(storage.remove.mock.calls.flat())).toEqual(new Set([receipt.fileUri]));
    expect(new Set(storage.releaseUploads.mock.calls.flat(2))).toEqual(
      new Set([host, receipt.uploadedAttachmentId]),
    );
  });

  // Words a person pasted that happen to name an old record are still theirs; T3's chip goes whole.
  const pasted = `before [words I pasted myself](t3-context://v1/file/quote) after ${link(receipt)}`;
  it.each([
    ["the marked box cuts no word", { inlineReferences: false }, pasted],
    ["T3's box, unmarked, takes the chip as before", {}, `before  after ${link(receipt)}`],
  ])("a tile's remove over an old record: %s", async (_name, mark, text) => {
    setup();
    const { inlineReferences: _mark, ...unmarked } = damaged;
    await reopen({ ...unmarked, ...mark, text: pasted });
    removeComposerDraftAttachment(key, quote.id);
    expect(getComposerDraftSnapshot(key)).toEqual({
      ...mark,
      text,
      attachments: [receipt],
      context: context([receipt]),
    });
  });

  it("sends every file after the words were cleared, and lets them go only then", async () => {
    setup();
    await reopen(damaged);
    setComposerDraftText(key, "");
    // What both boxes' Send reads and uploads.
    const sent = getComposerDraftSnapshot(key).attachments;
    expect(sent).toEqual([quote, receipt]);
    clearComposerDraftContent(key, { deferAttachmentCleanup: true });
    await releaseUnusedComposerAttachmentFiles(sent);
    expect(storage.remove.mock.calls).toEqual([[quote.fileUri], [receipt.fileUri]]);
  });
});

describe("a draft no box marked is read back as T3 reads it", () => {
  const environment = "6f1d2c3b-0000-4000-8000-0000000000e2";
  it.each([
    ["an Avalon Flow chat's, saved before the mark", key],
    ["an Avalon Flow Ask field's", avalonDraftKey(host, "org-1", "ask-widget-1-input-1")],
    ["one whose key starts kin:", `${STORED_ID.prefix}thread`],
    ["a coding thread's", `${environment}:thread-1`],
    ["a new task's", "new-task:draft-42"],
    ["a pending task's", "pending-task:message-1"],
    ["a question attachment's", `${environment}:question-request-1`],
  ])("%s", (_name, draftKey) => {
    expect(reload(draftKey, { text: "Read", attachments: [quote] })).toEqual({
      text: `Read ${link(quote)} `,
      attachments: [quote],
      context: context([quote]),
    });
  });

  it("a queued edit's, kept only in a signed-out archive", () => {
    const draftKey = queuedEditDraftKey(`${environment}:thread-1`, "run-1");
    const decoded = decodePersistedComposerState({
      schemaVersion: 1,
      drafts: { [draftKey]: { text: "Read", attachments: [quote] } },
      signedOutDrafts: {
        account: {
          drafts: { [draftKey]: { text: "Read", attachments: [quote] } },
          queuedMessages: [],
        },
      },
    });
    expect(decoded.drafts).toEqual({});
    expect(decoded.cloudDrafts.signedOut.account?.drafts[draftKey]).toEqual({
      text: `Read ${link(quote)} `,
      attachments: [quote],
      context: context([quote]),
    });
  });

  it("drops a file when its link is deleted, as before", async () => {
    setup();
    await reopen({ text: "Read", attachments: [quote] });
    setComposerDraftText(key, "Read");
    expect(getComposerDraftSnapshot(key).attachments).toEqual([]);
    await releaseUnusedComposerAttachmentFiles([quote]);
    expect(new Set(storage.remove.mock.calls.flat())).toEqual(new Set([quote.fileUri]));
  });
});

describe("a chat's Send keeps the box until the outbox has the message on disk", () => {
  const typed = "  Rent for March \n";
  const late = pdf("late", "april-receipt.pdf");
  /** The real outbox over a disk that may be full, and a Send of what the box holds now. */
  const send = (disk: { full: boolean }, maxEntries = 200) => {
    let saved = JSON.stringify({ version: 1, entries: [] });
    const registry = AtomRegistry.make();
    const outbox = createAvalonOutbox({
      registry,
      storage: {
        load: async () => saved,
        save: async (next) => {
          if (disk.full) throw new Error("disk full");
          saved = next;
        },
      },
      send: async () => ({ _tag: "offline" }),
      identity: () => "person-rhea",
      makeId: () => "client-1",
      maxEntries,
      warn: () => undefined,
    });
    const chatId = AvalonChatId.make("chat-1");
    const unsent = () => registry.get(outbox.chatAtom(host, chatId)).length;
    return {
      outbox,
      unsent,
      run: (sent: ReturnType<typeof getComposerDraftSnapshot>) =>
        sendAvalonDraft(
          key,
          sent,
          () => outbox.enqueue({ environmentId: host, chatId, body: sent.text.trim() }),
          outbox.discard,
        ),
    };
  };
  const fill = async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, typed);
    appendComposerDraftAttachments(key, [quote]);
    updateComposerDraftSettings(key, { inlineReferences: false });
    return getComposerDraftSnapshot(key);
  };

  it.each([
    ["the disk is full", { full: true }, 200, "notSaved"],
    ["the outbox is full", { full: false }, 0, "full"],
  ] as const)("%s: every word and file stays, none swept", async (_name, disk, cap, outcome) => {
    const sent = await fill();
    const outbox = send(disk, cap);
    expect(await outbox.run(sent)).toBe(outcome);
    expect(outbox.unsent()).toBe(0);
    expect(getComposerDraftSnapshot(key)).toEqual(sent);
    await releaseUnusedComposerAttachmentFiles([quote]);
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it("once kept, takes only what was sent: words and a file added while it uploaded stay", async () => {
    const sent = await fill();
    // Readied by an Ask while the upload ran.
    setComposerDraftText(key, `${typed}And April?`);
    appendComposerDraftAttachments(key, [late]);
    const outbox = send({ full: false });
    expect(await outbox.run(sent)).toBe("sent");
    expect(outbox.unsent()).toBe(1);
    expect(getComposerDraftSnapshot(key)).toMatchObject({
      text: "And April?",
      attachments: [late],
    });
    // The send's own scheduled sweep and this one may both get there; only `quote` goes.
    await releaseUnusedComposerAttachmentFiles([quote, late]);
    expect(new Set(storage.remove.mock.calls.flat())).toEqual(new Set([quote.fileUri]));
  });

  it("what stays after a Send keeps the mark, so a reopen and new words keep its file", async () => {
    setup();
    await reopen({ text: "March", attachments: [quote], inlineReferences: false });
    const sent = getComposerDraftSnapshot(key);
    const { outbox } = send({ full: false });
    const outcome = await sendAvalonDraft(
      key,
      sent,
      () => {
        // A Bills share lands while the outbox writes.
        setComposerDraftText(key, "March then April");
        appendComposerDraftAttachments(key, [late]);
        return outbox.enqueue({
          environmentId: host,
          chatId: AvalonChatId.make("chat-1"),
          body: "March",
        });
      },
      async () => null,
    );
    expect(outcome).toBe("sent");
    // Saved before the box's own hook could mark it again, then the app reopens on what was saved.
    await flushComposerDrafts();
    resetComposerDraftsLoadState();
    appAtomRegistry.set(composerDraftsAtom, {});
    await waitForComposerDraftsLoaded();
    const remainder = { text: " then April", attachments: [late], inlineReferences: false };
    expect(getComposerDraftSnapshot(key)).toEqual(remainder);
    setComposerDraftText(key, "April revised");
    expect(getComposerDraftSnapshot(key)).toEqual({ ...remainder, text: "April revised" });
    await releaseUnusedComposerAttachmentFiles([quote, late]);
    expect(storage.remove.mock.calls.flat()).not.toContain(late.fileUri);
  });

  it("a message a delivery already took is sent: the box lets it go, though the first save failed", async () => {
    setup();
    await reopen({ text: " Paid March ", attachments: [quote], inlineReferences: false });
    const sent = getComposerDraftSnapshot(key);
    const registry = AtomRegistry.make();
    const chatId = AvalonChatId.make("chat-1");
    const olderInFlight = Promise.withResolvers<void>();
    const olderReply = Promise.withResolvers<void>();
    const newSaveHeld = Promise.withResolvers<void>();
    const newSaveFails = Promise.withResolvers<void>();
    const newTaken = Promise.withResolvers<void>();
    const posted: Array<string> = [];
    let held = false;
    let id = 0;
    const outbox = createAvalonOutbox({
      registry,
      identity: () => "person-rhea",
      makeId: () => `client-${++id}`,
      warn: () => undefined,
      storage: {
        load: async () => null,
        save: async (value) => {
          if (held || !value.includes("client-2")) return;
          held = true;
          newSaveHeld.resolve();
          await newSaveFails.promise;
          throw new Error("disk full");
        },
      },
      send: async (entry) => {
        posted.push(entry.clientMessageId);
        if (entry.clientMessageId === "client-1") {
          olderInFlight.resolve();
          await olderReply.promise;
        }
        return { _tag: "offline" };
      },
    });
    onTestFinished(
      registry.subscribe(outbox.chatAtom(host, chatId), (rows) => {
        if (rows.some((row) => row.clientMessageId === "client-2" && row.state === "sending"))
          newTaken.resolve();
      }),
    );
    await outbox.enqueue({ environmentId: host, chatId, body: "Older" });
    const delivering = outbox.deliver(host);
    await olderInFlight.promise;
    const sending = sendAvalonDraft(
      key,
      sent,
      () => outbox.enqueue({ environmentId: host, chatId, body: sent.text.trim() }),
      outbox.discard,
    );
    await newSaveHeld.promise;
    // The chat's stream already carried the older message, so the loop moves on to the new one.
    outbox.forgetEchoed(new Set(["client-1"]));
    olderReply.resolve();
    // deliverOne claims client-2 behind the outbox write lock, so release the failing save after
    // the delivery loop queues its claim onto the write chain.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    newSaveFails.resolve();
    await newTaken.promise;
    expect(await sending).toBe("sent");
    await delivering;
    expect(posted).toEqual(["client-1", "client-2"]);
    expect(getComposerDraftSnapshot(key)).toEqual({ text: "", attachments: [] });
    await releaseUnusedComposerAttachmentFiles([quote]);
    expect(storage.remove.mock.calls.flat()).toContain(quote.fileUri);
  });
});

describe("a chat's Send of words alone, whose box emptied at the tap", () => {
  const outbox = () =>
    createAvalonOutbox({
      registry: AtomRegistry.make(),
      storage: {
        load: async () => JSON.stringify({ version: 1, entries: [] }),
        save: async () => {},
      },
      send: async () => ({ _tag: "offline" }),
      identity: () => "person-rhea",
      makeId: () => "client-1",
      maxEntries: 200,
      warn: () => undefined,
    });
  const tapped = async (words: string) => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, words);
    const sent = getComposerDraftSnapshot(key);
    clearComposerDraftContent(key);
    return sent;
  };

  // The review: "ok" sent, "ok s" typed before the outbox write lands; the old trim left " s".
  it("leaves what was typed since, even when it starts like the sent words", async () => {
    const sent = await tapped("ok");
    const box = outbox();
    const outcome = await sendAvalonDraft(
      key,
      sent,
      () => {
        setComposerDraftText(key, "ok s");
        return box.enqueue({
          environmentId: host,
          chatId: AvalonChatId.make("chat-1"),
          body: "ok",
        });
      },
      box.discard,
      true,
    );
    expect(outcome).toBe("sent");
    expect(getComposerDraftSnapshot(key).text).toBe("ok s");
  });

  // An outbox file that can't be read fails explicitly so the composer restores text and explains why.
  it("reports failed when enqueue throws and tooLong when over the limit", async () => {
    const sent = await tapped("Rent for March");
    expect(
      await sendAvalonDraft(
        key,
        sent,
        async () => {
          throw new Error("outbox unreadable");
        },
        async () => null,
        true,
      ),
    ).toBe("failed");
    expect(
      await sendAvalonDraft(
        key,
        sent,
        async () => ({ _tag: "too_long" }),
        async () => null,
        true,
      ),
    ).toBe("tooLong");
  });
});

describe("avalonRescueDraft on a lost chat", () => {
  it("keeps text and attachments intact when clipboard copy fails, then clears only after copy succeeds", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Important note");
    const failed = await avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: async () => {
        throw new Error("clipboard denied");
      },
    });
    expect(failed._tag).toBe("copyFailed");
    expect(getComposerDraftSnapshot(key).text).toBe("Important note");

    const refusedFalse = await avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: async () => false,
    });
    expect(refusedFalse._tag).toBe("copyFailed");
    expect(getComposerDraftSnapshot(key).text).toBe("Important note");

    const copied: Array<string> = [];
    const ok = await avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: async (text) => {
        copied.push(text);
        return true;
      },
    });
    expect(ok).toEqual({ _tag: "copied" });
    expect(copied).toEqual(["Important note"]);
    expect(getComposerDraftSnapshot(key)).toEqual({ text: "", attachments: [] });
  });

  it("keeps the text when Android blocks the copy but reports it as done", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Important note");
    clipboard.blocked = true;
    const blocked = await avalonRescueDraft(host, "org-1", "chat-1");
    clipboard.blocked = false;
    expect(clipboard.write).toHaveBeenCalledWith("Important note");
    expect(getComposerDraftSnapshot(key).text).toBe("Important note");
    expect(blocked._tag).toBe("copyFailed");

    expect(await avalonRescueDraft(host, "org-1", "chat-1")).toEqual({ _tag: "copied" });
    expect(getComposerDraftSnapshot(key).text).toBe("");
  });

  it("preserves attachments when text copies and offers explicit discard", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "See attached");
    appendComposerDraftAttachments(key, [quote]);
    updateComposerDraftSettings(key, { inlineReferences: false });

    const copied: Array<string> = [];
    const rescued = await avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: async (text) => {
        copied.push(text);
        return true;
      },
    });
    expect(rescued._tag).toBe("copiedTextKeptAttachments");
    expect(copied).toEqual(["See attached"]);
    expect(getComposerDraftSnapshot(key)).toMatchObject({
      text: "",
      attachments: [quote],
    });
    if (rescued._tag === "copiedTextKeptAttachments") rescued.discard();
    expect(getComposerDraftSnapshot(key)).toEqual({ text: "", attachments: [] });
  });

  it("never wipes an attachment-only draft automatically", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    appendComposerDraftAttachments(key, [quote]);
    updateComposerDraftSettings(key, { inlineReferences: false });

    const rescued = await avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: async () => true,
    });
    expect(rescued._tag).toBe("attachmentsOnly");
    expect(getComposerDraftSnapshot(key).attachments).toEqual([quote]);
  });

  it("keeps the draft intact if the screen unmounts or chat returns while clipboard write is pending", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Still writing");
    let active = true;
    const finishCopy = Promise.withResolvers<boolean>();
    const rescuing = avalonRescueDraft(host, "org-1", "chat-1", {
      copyText: () => finishCopy.promise,
      shouldClear: () => active,
    });
    // Caller unmounts before clipboard resolves.
    active = false;
    finishCopy.resolve(true);
    expect(await rescuing).toEqual({ _tag: "aborted" });
    expect(getComposerDraftSnapshot(key).text).toBe("Still writing");
  });
});

describe("Send to chat puts its copy in the box only when there is room", () => {
  const full = "That chat's message already holds as many files as it can.";

  it("stages the copy in a box with room", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    expect(avalonStageInBox(key, quote, full)).toBeNull();
    expect(getComposerDraftSnapshot(key).attachments).toEqual([quote]);
  });

  it("says the box is full and leaves it as it was", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    const held = Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }, (_, index) =>
      pdf(`held-${index}`, `held-${index}.pdf`),
    );
    appendComposerDraftAttachments(key, held);
    expect(avalonStageInBox(key, quote, full)).toBe(full);
    expect(getComposerDraftSnapshot(key).attachments).toEqual(held);
  });

  it("puts nothing in the box once the sheet that sent it has closed", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    const closed = AbortSignal.abort();
    expect(avalonStageInBox(key, quote, full, closed)).not.toBeNull();
    expect(getComposerDraftSnapshot(key).attachments).toEqual([]);
  });

  it("keeps the bills chat closed when its box has no room to pick one", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    const held = Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }, (_, index) =>
      pdf(`held-${index}`, `held-${index}.pdf`),
    );
    appendComposerDraftAttachments(key, held.slice(1));
    expect(await avalonBillsBoxProblem(key, undefined, full)).toBeNull();
    appendComposerDraftAttachments(key, held.slice(0, 1));
    expect(await avalonBillsBoxProblem(key, undefined, full)).toBe(full);
    // Shared bills count for themselves: ones already in the box need no more room.
    expect(await avalonBillsBoxProblem(key, { stage: async () => null }, full)).toBeNull();
  });
});

describe("files shared into a phone chat", () => {
  const batch = {
    id: "share",
    files: [quote, receipt].map(({ name, mimeType }) => ({
      name,
      mimeType,
      uri: `content://shared/${name}`,
    })),
  };
  const saved = () => decodePersistedComposerState(JSON.parse(storage.read())).drafts[key];
  const steps = {
    copy: async ({ name }: { name: string }) =>
      name === quote.name ? quote : pdf("receipt", receipt.name),
    fit: async () => null,
    persist: async () => quote.fileUri,
    remove: async () => undefined,
    own: async () => {
      throw new Error("a PDF is never made a photo");
    },
  };
  const stage = (active = () => true, destination = key) =>
    avalonSharedFileDraft(batch, destination, 50 * 1024 * 1024, mSource, steps, { active });

  it("keeps shared documents beside an empty message even before the composer mounts", async () => {
    setup();
    expect(await stage()).toBeNull();
    expect(getComposerDraftSnapshot(key).text).toBe("");
    expect(saved()?.text).toBe("");
    expect(saved()?.inlineReferences).toBe(false);
  });

  it("restores only the missing attachment when an earlier receipt survives its removal", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Check these");
    expect(await stage()).toBeNull();
    const first = getComposerDraftSnapshot(key).attachments[0]!;
    removeComposerDraftAttachment(key, first.id);
    expect(getComposerDraftSnapshot(key).importedShareIds).toEqual([batch.id]);
    expect(await stage()).toBeNull();
    expect(
      saved()
        ?.attachments.map((file) => file.name)
        .toSorted(),
    ).toEqual([quote.name, receipt.name].toSorted());
    expect(saved()?.text).toBe("Check these");
  });

  it("does not also save in the first chat when choosing a different chat after a failed write", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    storage.failNextWrite();
    expect(await stage()).not.toBeNull();
    const other = avalonDraftKey(host, "org-1", "chat-2");
    expect(await stage(() => true, other)).toBeNull();
    const drafts = decodePersistedComposerState(JSON.parse(storage.read())).drafts;
    expect(drafts[key]).toBeUndefined();
    expect(drafts[other]?.attachments).toHaveLength(2);
  });

  it("undoes Back during the bill draft write without removing edits made in flight", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Existing");
    await flushComposerDrafts();
    let active = true;
    storage.onNextWrite(() => {
      active = false;
      setComposerDraftText(key, "Later text");
    });
    expect(await stage(() => active)).not.toBeNull();
    expect(getComposerDraftSnapshot(key)).toMatchObject({ text: "Later text", attachments: [] });
    expect(saved()).toMatchObject({ text: "Later text", attachments: [] });
    expect(await stage()).toBeNull();
    expect(saved()?.attachments).toHaveLength(2);
    expect(saved()?.text).toBe("Later text");
  });

  it.each(["image/heic", "image/png"])(
    "Scan bills makes a readable JPEG for a shared %s not sendable as-is",
    async (mimeType) => {
      setup();
      const file = {
        uri: "content://camera/42",
        name: mimeType === "image/heic" ? "scan.heic" : "scan.png",
        mimeType,
      };
      const result = await avalonSharedFileDraft(
        { id: "bill", files: [file] },
        key,
        50 * 1024 * 1024,
        mSource,
        {
          ...steps,
          copy: async () => ({
            ...pdf("raw", file.name),
            mimeType,
            sizeBytes: mimeType === "image/png" ? 20 * 1024 * 1024 : 4000,
          }),
          persist: async (uri) => {
            if (uri !== "file:///cache/converted.jpg") throw new Error("raw photo");
            return "file:///documents/t3-composer-attachments/readable.jpg";
          },
          own: async (input) => ({
            ...input,
            id: "readable",
            type: "image",
            previewUri: input.fileUri,
            sizeBytes: 4000,
          }),
        },
        {
          active: () => true,
          bill: {
            render: async (uri, format) => {
              if (uri !== pdf("raw", file.name).fileUri || format !== "jpeg")
                throw new Error("wrong conversion");
              return { uri: "file:///cache/converted.jpg", sizeBytes: 4000 };
            },
            removeTemporary: async () => undefined,
          },
        },
      );
      expect(result).toBeNull();
      expect(saved()?.attachments).toMatchObject([
        { type: "image", mimeType: "image/jpeg", name: "scan.jpg" },
      ]);
      expect(saved()?.text).toBe("");
    },
  );

  it.each([0, 1])(
    "refuses the whole batch with %i slots free and leaves the chat untouched",
    async (free) => {
      setup();
      await waitForComposerDraftsLoaded();
      const held = Array.from({ length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - free }, (_, index) =>
        pdf(`held-${index}`, `held-${index}.pdf`),
      );
      appendComposerDraftAttachments(key, held);
      expect(await stage()).toBe(mSource(AVALON_FILE_SEND.full));
      expect(getComposerDraftSnapshot(key).attachments).toEqual(held);
    },
  );

  it("does not acknowledge a failed write and persists both unsent attachments once on retry", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    setComposerDraftText(key, "Check these");
    await flushComposerDrafts();
    storage.failNextWrite();
    expect(await stage()).not.toBeNull();
    expect(getComposerDraftSnapshot(key)).toMatchObject({ text: "Check these", attachments: [] });
    expect(getComposerDraftSnapshot(key).importedShareIds).toBeUndefined();
    expect(saved()?.attachments).toEqual([]);
    expect(await stage()).toBeNull();
    expect(saved()?.text).toBe("Check these");
    expect(saved()?.attachments.map((file) => file.name)).toEqual([quote.name, receipt.name]);
    expect(saved()?.importedShareIds).toEqual([batch.id]);
  });
});

describe("EngineNotes drafts", () => {
  const other = EnvironmentId.make("other");
  const noteKey = (environmentId: EnvironmentId, viewer: string, record = "tasks:1") =>
    avalonComposerDraftKey(
      avalonRecordNoteDraftKey({ environmentId, orgId: AvalonOrgId.make("org-1") }, viewer, record),
    );
  const restart = async () => {
    await flushComposerDrafts();
    resetComposerDraftsLoadState();
    appAtomRegistry.set(composerDraftsAtom, {});
    await waitForComposerDraftsLoaded();
  };

  it("does not restore a staged comment after sign-out and re-pair on the same record", async () => {
    setup();
    await waitForComposerDraftsLoaded();
    const note = noteKey(host, "a");
    const paired = noteKey(host, "b");
    const unrelated = noteKey(other, "a");
    setComposerDraftText(note, "private");
    appendComposerDraftAttachments(note, [quote]);
    updateComposerDraftSettings(note, { inlineReferences: false });
    setComposerDraftText(unrelated, "other company");
    await restart();
    expect(getComposerDraftSnapshot(note)).toMatchObject({ text: "private", attachments: [quote] });
    expect(getComposerDraftSnapshot(paired)).toEqual({ text: "", attachments: [] });
    // The generic background upload queue doesn't check which person is signed in.
    expect(composerDraftEnvironmentId(note, [host, other], [])).toBeNull();
    const picking = startComposerDraftOperation(noteKey(host, "a", "tasks:2"));
    await clearComposerDraftsEnvironment(host);
    expect(picking.signal.aborted).toBe(true);
    picking.finish();
    await restart();
    expect(getComposerDraftSnapshot(paired)).toEqual({ text: "", attachments: [] });
    expect(getComposerDraftSnapshot(note)).toEqual({ text: "", attachments: [] });
    expect(getComposerDraftSnapshot(unrelated).text).toBe("other company");
    expect(storage.remove).toHaveBeenCalledWith(quote.fileUri);
  });

  it("purges unowned comments at startup, deleting only files no other draft holds", async () => {
    setup();
    const legacy = "avalon-engine-note:org-1:tasks:1";
    const removed = Promise.withResolvers<string>();
    storage.remove.mockImplementationOnce(async (uri) => {
      removed.resolve(uri);
      return undefined;
    });
    storage.save({
      schemaVersion: 1,
      drafts: {
        [legacy]: { text: "unowned", attachments: [quote, receipt] },
        [key]: { text: "chat", attachments: [receipt], inlineReferences: false },
      },
      signedOutDrafts: {
        account: {
          drafts: { [legacy]: { text: "unowned", attachments: [quote] } },
          queuedMessages: [],
        },
      },
    });
    resetComposerDraftsLoadState();
    await waitForComposerDraftsLoaded();
    expect(getComposerDraftSnapshot(legacy)).toEqual({ text: "", attachments: [] });
    expect(await removed.promise).toBe(quote.fileUri);
    expect(storage.read()).not.toContain(legacy);
    expect(getComposerDraftSnapshot(key).attachments).toEqual([receipt]);
    expect(storage.remove).not.toHaveBeenCalledWith(receipt.fileUri);
  });
});
