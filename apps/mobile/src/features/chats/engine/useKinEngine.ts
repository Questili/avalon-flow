import { makeKinBarOrder } from "@t3tools/client-runtime/kin/engine/barOrder";
import { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";
import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import { kinPicked } from "@t3tools/client-runtime/kin/engine/picks";
import { createKinRpcCommand } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_FILES, kinFilesRefusal } from "@t3tools/client-runtime/kin/kinFiles";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { KinEngineCommand } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { getMessages } from "gt-react-native";

import { kinHookApp } from "../state/kinHookApp";
import {
  kinFiles,
  kinFilesPick,
  kinFilesReleaseUploads,
  kinFilesUploadDrafts,
} from "../state/useKinFiles";
import { useKinWorkDirectory, type KinWorkTarget } from "../state/useKinWork";
import type { EngineChoices, EngineFileUpload } from "./EngineFormFields";
import { engineEditBack, engineMoveBack, type EngineBefore } from "./engineUndo";
import type { EngineSend } from "./useEngineActs";

const { kinClient, kinHostConnected, registry, runtime } = kinHookApp;

const hooks = makeKinEngineHooks(kinHookApp);
export const {
  engineDefinitions,
  kinEngineShownAtom,
  useKinEngineDraft,
  useKinEngineList,
  useKinEnginePage,
  useKinEngineSpaces,
} = hooks;
export const kinBarOrderAtom = makeKinBarOrder(kinClient, kinEngineShownAtom);

const recordRead = createKinRpcCommand(runtime, {
  label: "kin:engine:moved",
  tag: "kin.engine.page",
});
const listRead = createKinRpcCommand(runtime, {
  label: "kin:engine:choice",
  tag: "kin.engine.list",
});
const filesListRead = createKinRpcCommand(runtime, {
  label: "kin:engine:files",
  tag: "kin.files.list",
});

/** The Space that shows a kind of record: the one being looked at when it can, else whichever does. */
export function useKinEngineSpaceOf(target: KinWorkTarget, space: string) {
  const spaces = useKinEngineSpaces(target);
  const cards = spaces._tag === "ready" ? spaces.value.spaces : [];
  return (kind: string) => {
    const holding = cards.filter((card) => card.kinds.some((one) => one.kind === kind));
    return (holding.find((card) => card.space === space) ?? holding[0])?.space ?? space;
  };
}

/** What a form's field can point at: this company's people, files, or records of whichever Space has them. */
export function useKinEngineChoices(target: KinWorkTarget, space: string): EngineChoices {
  const { environmentId, orgId } = target;
  const { people } = useKinWorkDirectory(target, true);
  return async (field, text) => {
    if (field.type._tag === "person") {
      const words = text.toLocaleLowerCase();
      if (people == null) return null;
      return {
        options: people
          .filter((person) => person.displayName.toLocaleLowerCase().includes(words))
          .map((person) => ({ id: person.personId, text: person.displayName })),
      };
    }
    if (field.type._tag === "file") {
      const options = new Map<string, KinCellPart>();
      let ok = false;
      if (text === "") {
        const listed = await kinListSend({
          online: () => kinHostConnected(environmentId),
          send: () =>
            runKinCommand(registry, filesListRead, {
              environmentId,
              input: { orgId, view: "recent" },
            }),
        });
        if (listed.ok) {
          ok = true;
          for (const item of listed.value.items)
            if (item.kind === "file") options.set(item.id, { id: item.id, text: item.name });
        }
      } else {
        const searched = await kinListSend({
          online: () => kinHostConnected(environmentId),
          send: () =>
            runKinCommand(registry, kinFiles.search, {
              environmentId,
              input: { orgId, query: text, limit: 30 },
            }),
        });
        if (searched.ok) {
          ok = true;
          for (const hit of searched.value.hits)
            if (hit.item.kind === "file")
              options.set(hit.item.id, { id: hit.item.id, text: hit.item.name });
        }
      }
      const chatFiles = await runKinCommand(registry, kinClient.workFiles, {
        environmentId,
        input: { orgId, limit: 25, ...(text === "" ? {} : { text }) },
      });
      if (chatFiles._tag === "Success")
        for (const one of chatFiles.value.files)
          if (!options.has(one.attachmentId))
            options.set(one.attachmentId, { id: one.attachmentId, text: one.name });
      return ok || chatFiles._tag === "Success" ? { options: [...options.values()] } : null;
    }
    if (field.type._tag !== "link") return null;
    const { kind } = field.type;
    const found = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () =>
        runKinCommand(registry, listRead, {
          environmentId,
          input: {
            orgId,
            space,
            screen: "home",
            // Every record of a kind this person may open, whichever Space shows it.
            block: `pick.${kind}`,
            ...(text === "" ? {} : { search: text }),
          },
        }),
    });
    if (!found.ok) return null;
    const { options, add, none } = kinPicked(found.value);
    return { options: options.map((one) => ({ id: one.id, text: one.name })), add, none };
  };
}

/** Uploads a file or photo from this phone into company Files and returns its file ids for the form. */
export function kinEngineFileUpload(target: KinWorkTarget): EngineFileUpload {
  const { environmentId, orgId } = target;
  return async (from) => {
    const picked = await kinFilesPick(from);
    if (picked.error !== null) return { ok: false, problem: picked.error };
    if (picked.drafts.length === 0) return { ok: true, files: [] };
    const m = await getMessages();
    const top = await runKinCommand(registry, filesListRead, {
      environmentId,
      input: { orgId },
    });
    if (top._tag !== "Success")
      return {
        ok: false,
        problem: kinFilesRefusal(squashAtomCommandFailure(top), m(KIN_FILES.uploadFailed)),
      };
    const folder =
      top.value.items.find((item) => item.role === "unfiled") ??
      top.value.folder ??
      top.value.items.find((item) => item.kind === "folder");
    if (folder === undefined) return { ok: false, problem: m(KIN_FILES.uploadFailed) };
    const sent = await kinFilesUploadDrafts(environmentId, picked.drafts);
    if (sent._tag === "failed") return { ok: false, problem: sent.text };
    const claimed = await runKinCommand(registry, kinFiles.upload, {
      environmentId,
      input: { orgId, parentId: folder.id, attachments: sent.attachments },
    });
    if (claimed._tag !== "Success") {
      await kinFilesReleaseUploads(environmentId, sent.attachments);
      return {
        ok: false,
        problem: kinFilesRefusal(squashAtomCommandFailure(claimed), m(KIN_FILES.uploadFailed)),
      };
    }
    if (claimed.value._tag !== "changed") {
      await kinFilesReleaseUploads(environmentId, sent.attachments);
      return { ok: false, problem: m(KIN_FILES.uploadFailed) };
    }
    return {
      ok: true,
      files: claimed.value.items.map((item) => ({ id: item.id, text: item.name })),
    };
  };
}

/** The last change that can be taken back, for whichever page is in front once a form has closed. */
export const kinEngineDoneAtom = Atom.make<
  | (KinWorkTarget & {
      readonly text: string;
      /** Null once taking it back was refused; `text` then says why. */
      readonly back: (() => void) | null;
      readonly at: number;
    })
  | null
>(null).pipe(Atom.keepAlive);
/** Says what was just done, and offers the way back when there is one. */
export const sayKinEngineDone = (target: KinWorkTarget, text: string, back: (() => void) | null) =>
  registry.set(kinEngineDoneAtom, { ...target, text, back, at: Date.now() });
export const dismissKinEngineDone = () => registry.set(kinEngineDoneAtom, null);

/** Sends what a person does, and keeps the way back for the page to offer. */
export function useKinEngineSend(target: KinWorkTarget, space: string) {
  const { environmentId, orgId } = target;
  const { act } = hooks.useKinEngineAct(target);
  const backOf = async (
    command: KinEngineCommand,
    before: EngineBefore,
    done: Parameters<typeof engineEditBack>[2],
  ): Promise<KinEngineCommand | null> => {
    if (command.do === "edit") return engineEditBack(command, before, done);
    if (command.do !== "move") return null;
    const page = await kinListSend({
      online: () => kinHostConnected(environmentId),
      send: () =>
        runKinCommand(registry, recordRead, {
          environmentId,
          input: { orgId, space, record: command.id },
        }),
    });
    return page.ok ? engineMoveBack(before.stage, page.value) : null;
  };
  const undo = async (back: ReadonlyArray<KinEngineCommand>) => {
    const said = await act(back);
    if (said._tag === "done") return dismissKinEngineDone();
    sayKinEngineDone(target, said._tag === "same" ? "" : said.say, null);
  };
  const send: EngineSend = async (commands, before) => {
    const said = await act(commands);
    const [command] = commands;
    if (said._tag !== "done" || before === undefined || command === undefined) return said;
    dismissKinEngineDone();
    // The change is saved either way, so nothing waits for its way back to be worked out.
    void backOf(command, before, said).then((back) => {
      if (back === null) return;
      sayKinEngineDone(target, `${before.title}: ${before.label}`, () => void undo([back]));
    });
    return said;
  };
  return { send };
}
