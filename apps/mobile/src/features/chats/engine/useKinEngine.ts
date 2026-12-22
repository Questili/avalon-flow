import { makeKinEngineHooks } from "@t3tools/client-runtime/kin/engine/hooks";
import { createKinRpcCommand } from "@t3tools/client-runtime/kin/kinAccess";
import { kinListSend } from "@t3tools/client-runtime/kin/kinLists";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";
import type { KinEngineCommand } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { kinHookApp } from "../state/kinHookApp";
import { useKinWorkDirectory, type KinWorkTarget } from "../state/useKinWork";
import type { EngineChoices } from "./EngineFormFields";
import { engineEditBack, engineMoveBack, type EngineBefore } from "./engineUndo";
import type { EngineSend } from "./useEngineActs";

const { kinHostConnected, registry, runtime } = kinHookApp;

const hooks = makeKinEngineHooks(kinHookApp);
export const {
  engineDefinitions,
  kinEngineShownAtom,
  useKinEngineDraft,
  useKinEngineList,
  useKinEnginePage,
  useKinEngineSpaces,
} = hooks;

const recordRead = createKinRpcCommand(runtime, {
  label: "kin:engine:moved",
  tag: "kin.engine.page",
});
const listRead = createKinRpcCommand(runtime, {
  label: "kin:engine:choice",
  tag: "kin.engine.list",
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

/** What a form's field can point at: this company's people, or the records of whichever Space has them. */
export function useKinEngineChoices(target: KinWorkTarget, space: string): EngineChoices {
  const { environmentId, orgId } = target;
  const { people } = useKinWorkDirectory(target, true);
  return async (field, text) => {
    if (field.type._tag === "person") {
      const words = text.toLocaleLowerCase();
      return (
        people
          ?.filter((person) => person.displayName.toLocaleLowerCase().includes(words))
          .map((person) => ({ id: person.personId, text: person.displayName })) ?? null
      );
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
    return found.ok ? found.value.rows.map((row) => ({ id: row.id, text: row.title })) : null;
  };
}

/** The last change that can be taken back, for whichever page is in front once a form has closed. */
export const kinEngineDoneAtom = Atom.make<
  | (KinWorkTarget & {
      readonly text: string;
      /** Null once taking it back was refused; `text` then says why. */
      readonly back: ReadonlyArray<KinEngineCommand> | null;
      readonly at: number;
    })
  | null
>(null).pipe(Atom.keepAlive);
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
  const send: EngineSend = async (commands, before) => {
    const said = await act(commands);
    const [command] = commands;
    if (said._tag !== "done" || before === undefined || command === undefined) return said;
    dismissKinEngineDone();
    // The change is saved either way, so nothing waits for its way back to be worked out.
    void backOf(command, before, said).then((back) => {
      if (back === null) return;
      registry.set(kinEngineDoneAtom, {
        ...target,
        text: `${before.title}: ${before.label}`,
        back: [back],
        at: Date.now(),
      });
    });
    return said;
  };
  return {
    send,
    undo: async (back: ReadonlyArray<KinEngineCommand>) => {
      const said = await act(back);
      if (said._tag === "done") return dismissKinEngineDone();
      registry.set(kinEngineDoneAtom, {
        ...target,
        text: said._tag === "same" ? "" : said.say,
        back: null,
        at: Date.now(),
      });
    },
  };
}
