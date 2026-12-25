import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { avalonUndoLeft } from "@t3tools/client-runtime/avalon/engine/copy";
import { makeAvalonBarOrder } from "@t3tools/client-runtime/avalon/engine/barOrder";
import { makeAvalonEngineHooks } from "@t3tools/client-runtime/avalon/engine/hooks";
import { avalonPickedPart, avalonUploadPart } from "@t3tools/client-runtime/avalon/engine/files";
import { makeAvalonEngineViewsHooks } from "@t3tools/client-runtime/avalon/engine/views";
import { avalonMadeBy } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonLanded } from "@t3tools/client-runtime/avalon/engine/tabHooks";
import {
  makeAvalonEngineMany,
  makeAvalonStepSend,
} from "@t3tools/client-runtime/avalon/engine/many";
import { avalonPicked, avalonPickRead } from "@t3tools/client-runtime/avalon/engine/picks";
import { createAvalonRpcCommand } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonListSend } from "@t3tools/client-runtime/avalon/avalonLists";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";
import type { AvalonAttachment, AvalonEngineCommand, AvalonFileItem } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import { avalonHookApp } from "../state/avalonHookApp";
import {
  avalonFiles,
  avalonFilesPick,
  avalonFilesReleaseUploads,
  avalonFilesUploadDrafts,
} from "../state/useAvalonFiles";
import {
  avalonSchedule,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "../state/useAvalonWork";
import type { EngineFileChoices, EngineFileUpload } from "./EngineFileField";
import type { EngineChoices } from "./EngineFormFields";
import { engineEditBack, engineMoveBack, type EngineBefore } from "./engineUndo";
import type { EngineSend } from "./useEngineActs";

const { avalonClient, avalonHostConnected, registry, runtime } = avalonHookApp;

const hooks = makeAvalonEngineHooks(avalonHookApp);
export const {
  engineDefinitions,
  avalonEngineShownAtom,
  useAvalonEngineAct,
  useAvalonEngineDraft,
  useAvalonEngineOptions,
  useAvalonEnginePage,
  useAvalonEngineSpaces,
  useAvalonEngineTold,
  useAvalonEngineUnseen,
} = hooks;
const { manyCalls } = makeAvalonEngineMany(avalonHookApp);
export const { useAvalonEngineViews } = makeAvalonEngineViewsHooks(avalonHookApp);
export const avalonBarOrderAtom = makeAvalonBarOrder(avalonClient, avalonEngineShownAtom);

const recordRead = createAvalonRpcCommand(runtime, {
  label: "avalon:engine:moved",
  tag: "avalon.engine.page",
});
const listRead = createAvalonRpcCommand(runtime, {
  label: "avalon:engine:choice",
  tag: "avalon.engine.list",
});
const filesListRead = createAvalonRpcCommand(runtime, {
  label: "avalon:engine:files",
  tag: "avalon.files.list",
});

/** The Space that shows a kind of record: the one being looked at when it can, else whichever does. */
export function useAvalonEngineSpaceOf(target: AvalonWorkTarget, space: string) {
  const spaces = useAvalonEngineSpaces(target);
  const cards = spaces._tag === "ready" ? spaces.value.spaces : [];
  return (kind: string) => {
    const holding = cards.filter((card) => card.kinds.some((one) => one.kind === kind));
    return (holding.find((card) => card.space === space) ?? holding[0])?.space ?? space;
  };
}

/** What a form's field can point at: this company's people, or records of whichever Space has them. */
export function useAvalonEngineChoices(target: AvalonWorkTarget, space: string): EngineChoices {
  const { environmentId, orgId } = target;
  const { people } = useAvalonWorkDirectory(target, true);
  return async (field, text, near = []) => {
    if (field.type._tag === "person") {
      const words = text.toLocaleLowerCase();
      if (people == null) return null;
      return {
        options: people
          .filter((person) => person.displayName.toLocaleLowerCase().includes(words))
          .map((person) => ({ id: person.personId, text: person.displayName })),
      };
    }
    if (field.type._tag !== "link") return null;
    const { kind } = field.type;
    const found = await avalonPickRead(
      (more) =>
        avalonListSend({
          online: () => avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(registry, listRead, {
              environmentId,
              input: {
                orgId,
                space,
                screen: "home",
                // Every record of a kind this person may open, whichever Space shows it.
                block: `pick.${kind}`,
                ...(text === "" ? {} : { search: text }),
                ...more,
              },
            }),
        }),
      near,
    );
    if (!found.ok) return null;
    const { options, add, none } = avalonPicked(found.value);
    return { options: options.map(({ name, ...one }) => ({ ...one, text: name })), add, none };
  };
}

/** The company's files a field can hold: the recent ones, or any found by name. */
export const avalonEngineFileChoices =
  (target: AvalonWorkTarget): EngineFileChoices =>
  async (text) => {
    const { environmentId, orgId } = target;
    const online = () => avalonHostConnected(environmentId);
    if (text === "") {
      const recent = await avalonListSend({
        online,
        send: () =>
          runAvalonCommand(registry, filesListRead, {
            environmentId,
            input: { orgId, view: "recent" },
          }),
      });
      return recent.ok ? pickable(recent.value.items) : null;
    }
    const found = await avalonListSend({
      online,
      send: () =>
        runAvalonCommand(registry, avalonFiles.search, {
          environmentId,
          input: { orgId, query: text, limit: 30 },
        }),
    });
    return found.ok ? pickable(found.value.hits.map((hit) => hit.item)) : null;
  };
const pickable = (items: ReadonlyArray<AvalonFileItem>) =>
  items.filter((item) => item.kind === "file" && item.doc === undefined).map(avalonPickedPart);

/** Uploads what is picked or photographed here; a save files it, and leaving lets it go. */
export function useAvalonEngineUploads(target: AvalonWorkTarget) {
  const { environmentId } = target;
  const held = useRef<Array<AvalonAttachment>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets go of uploads no save took when the form closes
  useEffect(() => {
    const mine = held.current;
    return () => {
      if (mine.length > 0) void avalonFilesReleaseUploads(environmentId, mine.splice(0));
    };
  }, [environmentId]);
  const upload: EngineFileUpload = async (from, many) => {
    const picked = await avalonFilesPick(from, many);
    if (picked.error !== null) return { ok: false, problem: picked.error };
    if (picked.drafts.length === 0) return { ok: true, files: [] };
    const sent = await avalonFilesUploadDrafts(environmentId, picked.drafts);
    if (sent._tag === "failed") return { ok: false, problem: sent.text };
    held.current.push(...sent.attachments);
    return { ok: true, files: sent.attachments.map(avalonUploadPart) };
  };
  return {
    upload,
    /** Saved: the host has filed them. */
    saved: () => void held.current.splice(0),
  };
}

/** The last change made here, for whichever page is in front once a form has closed. */
export const avalonEngineDoneAtom = Atom.make<
  | (AvalonWorkTarget & {
      readonly text: string;
      /** What was done, on one line. Why something couldn't be done is said whole. */
      readonly brief: boolean;
      /** Null when there is no way back, or once taking it back was refused; `text` then says why. */
      readonly back: (() => void) | null;
      readonly at: number;
      /** The record it added, so its page turns to the list that holds it. */
      readonly added?: Omit<AvalonLanded, "at"> | undefined;
    })
  | null
>(null).pipe(Atom.keepAlive);
let forget = () => {};
/** Says what was just done, `to` which record, and offers the way back when there is one. */
export const sayAvalonEngineDone = (
  target: AvalonWorkTarget,
  said: string | { readonly did: string; readonly to: string },
  back: (() => void) | null,
  added?: Omit<AvalonLanded, "at">,
) => {
  const at = Math.max(Date.now(), (registry.get(avalonEngineDoneAtom)?.at ?? 0) + 1);
  const text = typeof said === "string" ? said : `${said.did}: ${said.to}`;
  const brief = back !== null || typeof said !== "string";
  registry.set(avalonEngineDoneAtom, { ...target, text, brief, back, at, added });
  forget();
  // Its page may be gone before its own eight seconds start, and the next page would show it.
  forget = avalonSchedule(() => {
    if (registry.get(avalonEngineDoneAtom)?.at === at) dismissAvalonEngineDone();
  }, 2 * AVALON_UNDO_MS);
};
export const dismissAvalonEngineDone = () => registry.set(avalonEngineDoneAtom, null);

/** Sends what a person does, and keeps the way back for the page to offer. */
export function useAvalonEngineSend(target: AvalonWorkTarget, space: string) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, orgId } = target;
  const { act } = useAvalonEngineAct(target);
  const backOf = async (
    command: AvalonEngineCommand,
    before: EngineBefore,
    done: Parameters<typeof engineEditBack>[2],
  ): Promise<ReadonlyArray<AvalonEngineCommand> | null> => {
    if (command.do === "edit") {
      const edit = engineEditBack(command, before, done);
      return edit === null ? null : [edit];
    }
    if (command.do !== "move") return null;
    const page = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        runAvalonCommand(registry, recordRead, {
          environmentId,
          input: { orgId, space, record: command.id },
        }),
    });
    const move = page.ok ? engineMoveBack(before.stage, page.value) : null;
    if (!page.ok || move === null) return null;
    const ran = page.value.about?.can.find((one) => one.id === command.by);
    const added = avalonMadeBy(ran, done, before.stage);
    return added === undefined ? [move] : [move, { do: "reverse", id: added.id }];
  };
  const undo = async (back: ReadonlyArray<AvalonEngineCommand>, undoes?: number) => {
    const said = await act(back, undefined, undoes);
    if (said._tag === "done") {
      const left = avalonUndoLeft(said, m);
      return left === null ? dismissAvalonEngineDone() : sayAvalonEngineDone(target, left, null);
    }
    sayAvalonEngineDone(target, said._tag === "same" ? "" : said.say, null);
  };
  const send: EngineSend = async (commands, before, uploads) => {
    const said = await act(commands, uploads);
    const [command] = commands;
    if (said._tag !== "done" || before === undefined || command === undefined) return said;
    // The change is saved either way, so nothing waits for its way back to be worked out.
    void backOf(command, before, said).then((back) => {
      if (back === null) return dismissAvalonEngineDone();
      sayAvalonEngineDone(
        target,
        { did: before.label, to: before.title },
        () => void undo(back, said.seq),
      );
    });
    return said;
  };
  /** Says a record was added, with the way back while it is still just as it was added. */
  const sayAdded = (made: Omit<AvalonLanded, "at">) =>
    sayAvalonEngineDone(target, gt`Added`, () => void undo([{ do: "reverse", id: made.id }]), made);
  const [takeStep] = useState(() =>
    makeAvalonStepSend({
      calls: manyCalls(environmentId),
      orgId,
      newId: avalonHookApp.newId,
    }),
  );
  /** Takes a step that adds one for each of a list, with one way back for all it added. */
  const sendStep = async (command: Parameters<typeof takeStep>[0], became?: string) => {
    const { answer, undo } = await takeStep(command);
    if (answer._tag === "done")
      sayAvalonEngineDone(
        target,
        became ?? gt`Added`,
        undo &&
          (() =>
            void undo(m).then((why) =>
              why === null ? dismissAvalonEngineDone() : sayAvalonEngineDone(target, why, null),
            )),
      );
    return answer;
  };
  return { send, sendStep, sayAdded };
}
