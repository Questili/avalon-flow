import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { AvalonAgentId, AvalonAttachment, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineNoteMention,
  AvalonEngineNotesListResult,
  AvalonEngineNoteTalkResult,
  AvalonEngineRecordNote,
} from "@t3tools/contracts/avalonEngineNotes";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";
import { useRef, useState } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonQueryAtomFamily, createAvalonRpcCommand } from "../avalonAccess.ts";
import { avalonGuardedRead } from "../avalonClient.ts";
import { avalonRecordNoteDraftKey } from "../avalonDraft.ts";
import { avalonListSend } from "../avalonLists.ts";
import type { AvalonMentionTarget } from "../avalonGroups.ts";
import { avalonMentionMarkdown, type AvalonMentionName } from "../avalonMentions.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { makeAvalonLiveHooks, type AvalonHookApp } from "../react/avalonHookApp.ts";

const FRESH_MS = 5_000;

export const AVALON_ENGINE_NOTES_COPY = {
  heading: msg("Comments"),
  placeholder: msg("Write a comment…"),
  placeholderMentions: msg("Write a comment… Use @ to name someone"),
  send: msg("Comment"),
  sending: msg("Posting…"),
  loadEarlier: msg("Earlier comments"),
  removed: msg("Comment removed"),
  remove: msg("Remove comment"),
  removeTitle: msg("Remove this comment?"),
  removeDetail: msg("Its words and files will be hidden from everyone."),
  talk: msg("Ask an agent"),
  talkPlaceholder: msg("What do you want to work through?"),
  talkSend: msg("Start chat"),
  talkNoAgent: msg("No agent is available right now."),
  talkWho: msg("Choose an agent"),
  paused: msg("This Space is paused. You can read comments, but can't add or remove them."),
  offline: msg("Reconnect to post a comment."),
  loadFailed: msg("Comments didn't load."),
} as const;

/** Merges older pages with the newest page in ascending sequence order, deduplicated by id. */
export function avalonRecordNotesJoined(
  newest: ReadonlyArray<AvalonEngineRecordNote>,
  older: ReadonlyArray<AvalonEngineRecordNote>,
): ReadonlyArray<AvalonEngineRecordNote> {
  const byId = new Map<string, AvalonEngineRecordNote>();
  for (const note of older) byId.set(note.noteId, note);
  for (const note of newest) byId.set(note.noteId, note);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** Converts record viewers into `@mention` autocomplete targets for the shared mention picker. */
export function avalonNoteMentionTargets(
  mentionable: ReadonlyArray<AvalonEngineNoteMention>,
  viewerPersonId: string | null,
): ReadonlyArray<AvalonMentionTarget> {
  const byName = new Map<string, Array<AvalonEngineNoteMention>>();
  for (const person of mentionable) {
    const key = person.name.trim().toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), person]);
  }
  const targets: Array<AvalonMentionTarget> = [];
  for (const [key, sharing] of byName) {
    const others = sharing.filter((person) => person.personId !== viewerPersonId);
    const [first] = others;
    if (first === undefined) continue;
    if (sharing.length === 1) {
      targets.push({
        key: first.personId,
        name: first.name,
        insert: first.name,
        handle: null,
        names: 1,
        also: first.handle ?? null,
        avatar: { kind: "person", seed: `person:${first.personId}`, name: first.name },
      });
      continue;
    }
    targets.push({
      key: `all:${key}`,
      name: first.name,
      insert: first.name,
      handle: null,
      names: sharing.length,
      also: null,
      avatar: { kind: "group", seed: `mention:${key}` },
    });
    for (const person of others) {
      const handle = person.handle?.trim() ?? "";
      if (handle === "" || byName.has(handle.toLowerCase())) continue;
      targets.push({
        key: person.personId,
        name: person.name,
        insert: handle,
        handle,
        names: 1,
        also: null,
        avatar: { kind: "person", seed: `person:${person.personId}`, name: person.name },
      });
    }
  }
  return [...targets].sort((a, b) => Number(b.names > 1) - Number(a.names > 1));
}

/** Every name the host reads `@` against in a comment (`mentionCandidatesOf` on the server). */
export function avalonNoteMentionNames(
  mentions: ReadonlyArray<AvalonEngineNoteMention>,
): ReadonlyArray<AvalonMentionName> {
  const out: Array<AvalonMentionName> = [];
  for (const person of mentions) {
    out.push({ memberId: person.personId, name: person.name });
    if (person.handle !== undefined && person.handle.toLowerCase() !== person.name.toLowerCase()) {
      out.push({ memberId: person.personId, name: person.handle });
    }
  }
  return out;
}

/** Highlights confirmed mentions as Markdown bold using the shared mention formatter. */
export function avalonNoteBodyMarkdown(
  note: Pick<AvalonEngineRecordNote, "body" | "mentions">,
): string {
  if (note.mentions.length === 0) return note.body;
  return avalonMentionMarkdown(
    note.body,
    avalonNoteMentionNames(note.mentions),
    note.mentions.map((person) => person.personId),
  );
}

/** Splits a comment into plain and highlighted `@mention` runs for native text rendering. */
export function avalonNoteBodyRuns(
  note: Pick<AvalonEngineRecordNote, "body" | "mentions">,
): ReadonlyArray<{ readonly offset: number; readonly text: string; readonly mention: boolean }> {
  if (note.mentions.length === 0) return [{ offset: 0, text: note.body, mention: false }];
  const marked = avalonNoteBodyMarkdown(note);
  const runs: Array<{ readonly offset: number; readonly text: string; readonly mention: boolean }> =
    [];
  const pattern = /\*\*(@[^*\n]+)\*\*/g;
  let cursor = 0;
  for (const match of marked.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor)
      runs.push({ offset: cursor, text: marked.slice(cursor, start), mention: false });
    runs.push({ offset: start, text: match[1]!, mention: true });
    cursor = start + match[0].length;
  }
  if (cursor < marked.length)
    runs.push({ offset: cursor, text: marked.slice(cursor), mention: false });
  return runs.length === 0 ? [{ offset: 0, text: note.body, mention: false }] : runs;
}

export interface AvalonKeptRequest {
  readonly about: string;
  readonly requestId: string;
}

/** The same words about the same thing go again under the request they first went under. */
export const avalonKeptRequest = (
  held: AvalonKeptRequest | null,
  about: string,
  newId: () => string,
): AvalonKeptRequest => (held?.about === about ? held : { about, requestId: newId() });

interface NotesAsk {
  readonly orgId: AvalonOrgId;
  readonly recordId: string;
  readonly viewer: string;
}

function makeAvalonEngineNotesClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  const readNotes = avalonGuardedRead(
    createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:list",
      tag: "avalon.engine.notes.list",
    }),
  );
  return {
    notesList: createAvalonQueryAtomFamily(runtime, {
      label: "avalon:engine:notes:list",
      execute: ({ orgId, recordId }: NotesAsk) => readNotes({ orgId, recordId }),
      staleTimeMs: FRESH_MS,
    }),
    notesEarlier: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:earlier",
      tag: "avalon.engine.notes.list",
    }),
    notesAdd: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:add",
      tag: "avalon.engine.notes.add",
    }),
    notesRemove: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:remove",
      tag: "avalon.engine.notes.remove",
    }),
    notesTalk: createAvalonRpcCommand(runtime, {
      label: "avalon:engine:notes:talk",
      tag: "avalon.engine.notes.talk",
    }),
  };
}

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const noRecordAtom: Read<never> = Atom.make(AsyncResult.initial<never, unknown>());

interface OlderState {
  readonly key: string;
  readonly notes: ReadonlyArray<AvalonEngineRecordNote>;
  readonly next?: number | undefined;
}

export function makeAvalonEngineNotesHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const client = makeAvalonEngineNotesClient(app.runtime);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  /** Without a record it asks for nothing. */
  function useAvalonEngineNotes(target: AvalonScreenTarget, about: string | null) {
    const recordId = about ?? "";
    const { environmentId, orgId } = target;
    const scope = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineNotesListResult> =
      about === null
        ? noRecordAtom
        : scope.viewer === null
          ? scope.atom
          : client.notesList({ environmentId, input: { orgId, recordId, viewer: scope.viewer } });
    const state = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    const mayAdd = useAtomValue(client.notesAdd.permissionAtom(environmentId));
    const mayRemove = useAtomValue(client.notesRemove.permissionAtom(environmentId));
    const mayTalk = useAtomValue(client.notesTalk.permissionAtom(environmentId));

    const draftKey =
      about === null || scope.viewer === null
        ? null
        : avalonRecordNoteDraftKey(target, scope.me.personId, about);
    const ownsDraft = () =>
      draftKey !== null &&
      app.registry.get(app.avalonClient.liveViewer(target)).viewer === scope.viewer;
    const scopeKey = JSON.stringify([environmentId, orgId, recordId, scope.viewer]);
    const [older, setOlder] = useState<OlderState | null>(null);
    const [loadingEarlier, setLoadingEarlier] = useState(false);
    const [posting, setPosting] = useState(false);
    const [removingId, setRemovingId] = useState<string | null>(null);
    const [talking, setTalking] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const pendingAddRef = useRef<AvalonKeptRequest | null>(null);
    const pendingTalkRef = useRef<AvalonKeptRequest | null>(null);

    const activeOlder = older?.key === scopeKey ? older : null;
    const ready = state._tag === "ready" ? state.value : null;
    const notes =
      ready === null ? [] : avalonRecordNotesJoined(ready.notes, activeOlder?.notes ?? []);
    const nextBefore = activeOlder !== null ? activeOlder.next : ready?.next;

    const loadEarlier = async () => {
      if (nextBefore === undefined || loadingEarlier) return;
      setLoadingEarlier(true);
      setProblem(null);
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.notesEarlier, {
            environmentId,
            input: { orgId, recordId, before: nextBefore },
          }),
      });
      setLoadingEarlier(false);
      if (!result.ok) {
        setProblem(result.problem);
        return;
      }
      setOlder({
        key: scopeKey,
        notes: avalonRecordNotesJoined(activeOlder?.notes ?? [], result.value.notes),
        next: result.value.next,
      });
    };

    const add = async (
      body: string,
      files: ReadonlyArray<AvalonAttachment> = [],
    ): Promise<AvalonEngineRecordNote | null> => {
      if (posting || !ownsDraft()) return null;
      const trimmed = body.trim();
      if (trimmed === "" && files.length === 0) return null;
      const { requestId } = (pendingAddRef.current = avalonKeptRequest(
        pendingAddRef.current,
        JSON.stringify([scopeKey, trimmed, files.map((file) => `${file.id}:${file.name}`)]),
        app.newId,
      ));
      setPosting(true);
      setProblem(null);
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.notesAdd, {
            environmentId,
            input: {
              orgId,
              recordId,
              requestId,
              body: trimmed,
              ...(files.length === 0 ? {} : { files: [...files] }),
            },
          }),
      });
      setPosting(false);
      if (!result.ok) {
        setProblem(result.problem);
        return null;
      }
      pendingAddRef.current = null;
      refresh();
      return result.value;
    };

    const remove = async (noteId: string): Promise<boolean> => {
      if (removingId !== null) return false;
      setRemovingId(noteId);
      setProblem(null);
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.notesRemove, {
            environmentId,
            input: { orgId, recordId, noteId },
          }),
      });
      setRemovingId(null);
      if (!result.ok) {
        setProblem(result.problem);
        return false;
      }
      if (activeOlder !== null) {
        setOlder({
          ...activeOlder,
          notes: activeOlder.notes.map((note) => (note.noteId === noteId ? result.value : note)),
        });
      }
      refresh();
      return true;
    };

    const talk = async (
      agentId: AvalonAgentId,
      message?: string,
    ): Promise<AvalonEngineNoteTalkResult | null> => {
      if (talking) return null;
      setTalking(true);
      setProblem(null);
      const trimmed = message?.trim() ?? "";
      const { requestId } = (pendingTalkRef.current = avalonKeptRequest(
        pendingTalkRef.current,
        JSON.stringify([scopeKey, agentId, trimmed]),
        app.newId,
      ));
      const result = await avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () =>
          runAvalonCommand(app.registry, client.notesTalk, {
            environmentId,
            input: {
              orgId,
              recordId,
              agentId,
              ...(trimmed === "" ? {} : { message: trimmed }),
              requestId,
            },
          }),
      });
      setTalking(false);
      if (!result.ok) {
        setProblem(result.problem);
        return null;
      }
      pendingTalkRef.current = null;
      return result.value;
    };

    return {
      state,
      draftKey,
      ownsDraft,
      notes,
      count: ready?.count ?? 0,
      mentionable: ready?.mentionable ?? [],
      canPost: (ready?.canPost ?? false) && mayAdd,
      canRemove: mayRemove,
      canTalk: mayTalk,
      hasEarlier: nextBefore !== undefined,
      loadingEarlier,
      posting,
      removingId,
      talking,
      problem,
      clearProblem: () => setProblem(null),
      refresh,
      loadEarlier,
      add,
      remove,
      talk,
    };
  }

  return { useAvalonEngineNotes };
}
