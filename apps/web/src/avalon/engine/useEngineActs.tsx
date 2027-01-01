import {
  avalonAdded,
  avalonAlso,
  avalonUndoSays,
  avalonUndoUnanswered,
} from "@t3tools/client-runtime/avalon/engine/added";
import {
  avalonActIdle,
  avalonActLooks,
  avalonStagesOf,
  type AvalonEngineAnswer,
} from "@t3tools/client-runtime/avalon/engine/act";
import {
  avalonFormCommand,
  avalonMadeBy,
  avalonRefusal,
  avalonRowCurrency,
  avalonUndo,
  type AvalonEngineDraft,
  type AvalonRefusal,
} from "@t3tools/client-runtime/avalon/engine/forms";
import {
  makeAvalonStepSend,
  type AvalonStepUndo,
} from "@t3tools/client-runtime/avalon/engine/many";
import type { AvalonLanded } from "@t3tools/client-runtime/avalon/engine/tabHooks";
import { useAvalonTaskAccess } from "@t3tools/client-runtime/avalon/engine/taskAccess";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { useGT, useLocale, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { randomUUID } from "../../lib/utils";
import { AvalonSettingsDialog } from "../settings/AvalonSettingsControls";
import { avalonHoldPlace } from "../avalonFocus";
import { avalonRowActs } from "../avalonRowMotion";
import { closeAvalonUndo, toastAvalonDone, toastAvalonUndo } from "../avalonUndoToast";
import { ENGINE_UNDO_FOR, engineTakeBack, engineUndoHow, engineUndoPlace } from "./engineAddUndo";
import { useEngineAhead, type EngineAhead } from "./engineAhead";
import { EngineFormDialog, Refusal, type EngineFormBegun } from "./EngineFormDialog";
import { EngineGiveAccessDialog } from "./EngineGiveAccessDialog";
import type { EngineHost } from "./engineHost";
import { manyCalls, stepNow } from "./engineManyCalls";

/** What a save left a record at; none when it wasn't changed. */
const revOf = (answer: AvalonEngineAnswer, id: string) =>
  answer._tag === "done" ? answer.wrote.find((one) => one.id === id)?.rev : undefined;

/** Calls `end` once the record is saved or not, with what it was left at: none when nothing was. */
const ending = async (
  saving: Promise<AvalonEngineAnswer>,
  id: string,
  end: (rev: number | undefined) => void,
) => {
  let rev: number | undefined;
  try {
    const answer = await saving;
    rev = revOf(answer, id);
    return answer;
  } finally {
    end(rev);
  }
};

interface Asking {
  readonly can: AvalonEngineDoable;
  readonly row: AvalonEngineRow | undefined;
  /** Said under the form's title. */
  readonly says?: string | undefined;
  readonly begun?: EngineFormBegun | undefined;
}

interface SendHow {
  /** The step it was, when it was one. */
  readonly ran?: AvalonEngineDoable | undefined;
  readonly uploads?: ReadonlyArray<AvalonAttachment> | undefined;
  /** What was put in one detail where it stands, for the whole form to start with if that needs more. */
  readonly typed?: AvalonEngineDraft | undefined;
  /** What the page shows from the tap on. Without it the record waits for its answer. */
  readonly ahead?: EngineAhead | undefined;
}

/**
 * Everything a person does on a page goes through here: at once when nothing has to be asked, in a
 * form when it does. A refusal says why and shows the records that would fix it.
 */
export function useEngineActs(input: {
  readonly host: EngineHost;
  readonly space: string;
  readonly columns: (kind: string) => ReadonlyArray<AvalonEngineColumn>;
  readonly page: AvalonEnginePageView;
  /** The record this page is about, whose currency a new record's amounts are read in. */
  readonly about: AvalonEngineRow | undefined;
  /** A record was added. */
  readonly onLanded: (made: Omit<AvalonLanded, "at">) => void;
}) {
  const { host } = input;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refused, setRefused] = useState<Array<{ title: string; answer: AvalonRefusal }>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const ahead = useEngineAhead(host);
  const place = engineUndoPlace({ target: host.target, me: host.undoPersonId ?? host.me });
  const access = useAvalonTaskAccess(host.letIn, host.me);

  const { page } = input;
  const isLive = host.saved !== undefined;
  const visit = host.visit ?? input.space;
  const may = host.online && host.may && host.made !== true && !page.space.paused;
  const stageOf = (row: AvalonEngineRow) => {
    const stood =
      (page.about?.row.id === row.id ? page.about.stage : undefined) ??
      row.stage ??
      row.cells.stage;
    return typeof stood === "string" ? stood : undefined;
  };
  const { environmentId, orgId } = host.target;
  const [takeStep] = useState(() =>
    makeAvalonStepSend({ calls: manyCalls(environmentId), orgId, newId: randomUUID }),
  );
  const stepUndo = useRef<AvalonStepUndo | null>(null);
  /** Sends what a person does. A step that adds many keeps the one way back for all of them. */
  const act: EngineHost["act"] = async (commands, uploads) => {
    const [command] = commands;
    if (!isLive || command?.do !== "move" || !host.online) return host.act(commands, uploads);
    const { answer, undo } = await takeStep(command);
    stepUndo.current = undo;
    if (answer._tag === "done") host.saved?.();
    return answer;
  };
  /** Where a step takes a record, to show it there at once. A step that adds others waits for them. */
  const aheadOf = (can: AvalonEngineDoable, row: AvalonEngineRow): EngineAhead | undefined => {
    if (can.adds !== undefined || can.makes !== undefined || can.id === "reverse") return undefined;
    if (can.to === undefined && row.done !== true) return undefined;
    const list = page.blocks.find((one) => one._tag === "list" && one.kind === row.kind);
    const stages = avalonStagesOf(page.space, row.kind, list?._tag === "list" ? list : undefined);
    const done = stages.find((one) => one.id === can.to)?.done === true;
    return { stage: can.to, ...(done === (row.done === true) ? {} : { done }) };
  };
  /** Says what became of the record, with the way back where there is one. */
  const saved = (
    answer: AvalonEngineAnswer,
    commands: ReadonlyArray<AvalonEngineCommand>,
    row: AvalonEngineRow | undefined,
    ran?: AvalonEngineDoable,
    toastSpace: string = visit,
  ) => {
    const [command, another] = commands;
    if (answer._tag !== "done") return;
    if (command === undefined || another !== undefined) return;
    // A step that leaves it where it was has only been saved: naming the stage would say nothing.
    const stageAt = (to: string | undefined) =>
      row === undefined || to === undefined || to === stageOf(row)
        ? undefined
        : page.space.kinds.find((one) => one.kind === row.kind)?.stages.find((one) => one.id === to)
            ?.label;
    if (ran?.adds !== undefined) {
      const undo = isLive ? stepUndo.current : null;
      const stage = stageAt(ran.to);
      return toastAvalonUndo({
        space: toastSpace,
        title: stage === undefined ? gt`Added` : `${stage}: ${row?.title}`,
        timeout: ENGINE_UNDO_FOR,
        place,
        undone: stage === undefined ? gt`Removed` : gt`Put back`,
        undo:
          undo &&
          (async () => {
            const said = await undo(m);
            host.saved?.();
            return said;
          }),
      });
    }
    const takeBack = (undo: ReadonlyArray<AvalonEngineCommand>) =>
      host.act(undo, undefined, answer.seq);
    const stood = row === undefined ? undefined : stageOf(row);
    const added = avalonMadeBy(ran, answer, stood);
    if (added?.alone === true) return host.open(added);
    if (command.do === "add") {
      const made = answer.wrote.find((one) => one.kind === command.kind);
      if (made === undefined) return;
      const back = avalonAdded(command, answer);
      input.onLanded({ id: made.id, kind: made.kind, seq: answer.seq });
      if (ran?.holds !== undefined) return host.open(made);
      toastAvalonUndo({
        space: toastSpace,
        title: gt`Added`,
        timeout: ENGINE_UNDO_FOR,
        place,
        undone: gt`Removed`,
        undo:
          back === undefined
            ? null
            : async () => engineUndoHow(await engineTakeBack(host, back, m)),
      });
      return;
    }
    if (row === undefined) return;
    if (command.do === "reverse") {
      if (page.about?.row.id === row.id) host.open(null);
      toastAvalonDone(gt`Removed`, null, avalonAlso(answer, m) ?? "");
      return;
    }
    const can = [
      ...(ran === undefined ? [] : [ran]),
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((one) => (one._tag === "list" ? one.can : [])),
    ];
    const move =
      command.do === "move"
        ? can.find((one) => one.kind === row.kind && one.id === command.by)
        : undefined;
    // A record's own page keeps what it holds on its edit form, not in its row.
    const form =
      page.about?.row.id === row.id ? page.about.can.find((one) => one.id === "edit") : undefined;
    const fields: ReadonlyArray<
      Pick<AvalonEngineColumn, "name" | "type"> & { readonly start?: AvalonEngineCell }
    > =
      form?.asks.map((one) => ({ ...one, start: one.start ?? null })) ??
      input.columns(row.kind).filter((one) => one.editable);
    const undo = avalonUndo({ command, row, rev: revOf(answer, row.id), move, can, fields });
    const went = move === undefined ? undefined : aheadOf(move, row);
    const turned = went === undefined ? command.do === "move" : went.done !== undefined;
    /** The record as it was, in the lane it stood in. */
    const before: EngineAhead = {
      stage: stood,
      ...(turned ? { done: row.done === true } : {}),
      cells: {
        ...(command.do === "move" && stood !== undefined ? { stage: stood } : {}),
        ...Object.fromEntries(
          Object.keys(command.with ?? {}).map((name) => [
            name,
            fields.find((one) => one.name === name)?.start ?? row.cells[name] ?? null,
          ]),
        ),
      },
    };
    const stage = stageAt(move?.to);
    // The page shows what it holds now, so with no way back there is nothing to say.
    if (undo === null && stage === undefined) return;
    toastAvalonUndo({
      space: toastSpace,
      title: stage === undefined ? gt`Saved` : `${stage}: ${row.title}`,
      timeout: ENGINE_UNDO_FOR,
      place,
      undone: gt`Put back`,
      undo:
        undo === null
          ? null
          : async () => {
              const commands =
                added === undefined ? undo : [...undo, { do: "reverse" as const, id: added.id }];
              const settle = avalonRowActs(row.id, { beat: false });
              const shown = ahead.begin(row.id, before);
              const refocus = avalonHoldPlace(row.id);
              const going = inTurn(row.id, () => takeBack(commands));
              const said = await ending(going, row.id, (rev) => {
                shown(rev);
                settle();
                refocus();
              });
              ownSaved(commands, said);
              return engineUndoHow({
                why: avalonUndoSays(said, m),
                also: avalonAlso(said, m),
                again: avalonUndoUnanswered(said),
              });
            },
    });
  };
  // A record's saves go one after another. The next may have been made on the page from before the
  // last one landed: what this person just saved is not somebody else's change.
  const { saving, own } = ahead.saves;
  const over = useRef(new Map<string, number>());
  const overKey = (c: AvalonEngineCommand) => {
    if (c.do !== "edit") return "";
    const names = Object.keys(c.with);
    return names.length === 1 ? `${c.id}:${names[0]}` : "";
  };
  const inTurn = <A,>(id: string, run: () => Promise<A>): Promise<A> => {
    const before = saving.get(id);
    const sent = before === undefined ? run() : before.then(run);
    const settled = sent.then(
      () => undefined,
      () => undefined,
    );
    saving.set(id, settled);
    void settled.then(() => {
      if (saving.get(id) === settled) saving.delete(id);
    });
    return sent;
  };
  const ownSaved = (commands: ReadonlyArray<AvalonEngineCommand>, answer: AvalonEngineAnswer) => {
    for (const command of commands) {
      if ((command.do !== "edit" && command.do !== "move") || command.rev === undefined) continue;
      const rev = revOf(answer, command.id);
      if (rev !== undefined && rev === command.rev + 1)
        own.set(`${command.id}@${command.rev}`, rev);
      if (answer._tag === "done") over.current.delete(overKey(command));
    }
  };
  const sinceOwn = (command: AvalonEngineCommand): AvalonEngineCommand => {
    if ((command.do !== "edit" && command.do !== "move") || command.rev === undefined)
      return command;
    const told = over.current.get(overKey(command));
    let rev = told !== undefined && told > command.rev ? told : command.rev;
    for (let next; (next = own.get(`${command.id}@${rev}`)) !== undefined;) rev = next;
    return rev === command.rev ? command : { ...command, rev };
  };
  const send = (
    commands: ReadonlyArray<AvalonEngineCommand>,
    row: AvalonEngineRow,
    how: SendHow = {},
  ): Promise<boolean> => {
    const { id } = row;
    // One at a time to a record: what its row offers is from before the last one.
    if (how.ahead !== undefined && ahead.waits(row)) return Promise.resolve(false);
    // Not shown as done to who may not do it: it is sent, and the answer says why not.
    const shown = how.ahead === undefined || !may ? undefined : ahead.begin(id, how.ahead);
    const settle = avalonRowActs(id, { beat: how.ran !== undefined && how.ahead?.done === true });
    return inTurn(id, async () => {
      const answer = await ending(sendNow(commands, row, how), id, (rev) => {
        shown?.(rev);
        settle();
      });
      return answer._tag === "done";
    });
  };
  const sendNow = async (
    made: ReadonlyArray<AvalonEngineCommand>,
    row: AvalonEngineRow,
    { ran, uploads, typed, ahead: isShown }: SendHow,
  ) => {
    const commands = made.map(sinceOwn);
    const refocus = avalonHoldPlace(row.id);
    // What is shown at once needs no waiting look, and leaves the other rows' buttons alone.
    if (isShown === undefined) setBusy(row.id);
    // It may change place before it is saved, as a card does, and takes the keyboard along.
    else refocus();
    const toastSpace = visit;
    const answer = await (ran?.adds === undefined ? host.act : act)(commands, uploads);
    if (isShown === undefined) setBusy(null);
    ownSaved(commands, answer);
    saved(answer, commands, row, ran, toastSpace);
    void access.saved(answer, commands);
    if (answer._tag === "refused") {
      const { over: hit } = answer;
      if (hit)
        for (const name of Object.keys(hit.cells)) over.current.set(`${row.id}:${name}`, hit.rev);
      if (!(typed !== undefined && askWhole(row, 1, { typed, answer }))) {
        const look = { now: host.now, zone: host.zone, locale, m };
        const fields = hit && { asks: input.columns(row.kind) };
        const refusal = avalonRefusal(answer, fields, m, row.id, look);
        setRefused((h) => [...h, { title: row.title, answer: refusal }]);
      }
    }
    if (answer._tag === "unsent") toastAvalonDone("", answer.say);
    refocus();
    return answer;
  };
  const ask = (next: Asking) => {
    closeAvalonUndo();
    setAsking(next);
  };
  /** A detail may only be right together with another, so the whole form opens to take both. */
  const askWhole = (row: AvalonEngineRow | undefined, asked: number, begun: EngineFormBegun) => {
    const { field, over } = begun.answer;
    if (field === undefined || over !== undefined) return false;
    const whole =
      row !== undefined && page.about?.row.id === row.id
        ? page.about.can.find((one) => one.id === "edit")
        : undefined;
    if (whole === undefined || whole.asks.length <= asked) return false;
    if (!whole.asks.some((one) => one.name === field)) return false;
    ask({ can: whole, row, begun });
    return true;
  };
  const run = async (
    can: AvalonEngineDoable,
    row: AvalonEngineRow | undefined,
    says?: string,
  ): Promise<boolean> => {
    if (isLive && avalonActLooks(can) && row !== undefined) {
      setBusy(row.id);
      const now = await stepNow(
        environmentId,
        { orgId, space: input.space, record: row.id },
        can.id,
        m,
      );
      setBusy(null);
      if (now.ok) ask({ can: now.can, row });
      else toastAvalonDone("", now.problem);
      return now.ok;
    }
    if (can.id === "edit" && can.asks.length === 0 && row !== undefined) {
      const asks = input
        .columns(row.kind)
        .filter((one) => one.editable && !one.worked)
        .map((one) => ({ name: one.name, label: one.label, type: one.type, need: false }));
      ask({ can: { ...can, asks }, row });
      return true;
    }
    if (row !== undefined && !can.confirm && can.asks.length === 0 && can.id !== "add") {
      const made = avalonFormCommand(can, {}, row);
      if (ahead.waits(row)) return false;
      if (made.ok && made.command !== null)
        return send([made.command], row, { ran: can, ahead: aheadOf(can, row) });
    }
    ask({ can, row, says });
    return true;
  };
  const formAct: EngineHost["act"] = async (commands, uploads, undoes) => {
    const send = asking?.can.adds === undefined ? host.act : act;
    const answer = await send(commands, uploads, undoes);
    void access.saved(answer, commands);
    return answer;
  };
  const dialog = (
    <>
      {asking === null ? null : (
        <EngineFormDialog
          key={`${asking.can.id}:${asking.row?.id ?? ""}:${asking.begun === undefined ? "" : "whole"}`}
          can={asking.can}
          row={asking.row}
          host={{ ...host, act: formAct }}
          idle={asking.row !== undefined && avalonActIdle(asking.can, stageOf(asking.row))}
          space={input.space}
          about={input.about}
          description={asking.says}
          begun={asking.begun}
          onRefused={(begun) =>
            asking.can.id === "edit" && askWhole(asking.row, asking.can.asks.length, begun)
          }
          currency={avalonRowCurrency(asking.row ?? input.about) ?? host.currency}
          onDone={(answer, commands) => saved(answer, commands, asking.row, asking.can, visit)}
          onClose={() => setAsking(null)}
        />
      )}
      {/* Asked once the form is gone: it may stay for another. */}
      {asking === null ? <EngineGiveAccessDialog access={access} /> : null}
      {refused[0] === undefined ? null : (
        <AvalonSettingsDialog
          title={refused[0].title}
          onClose={() => setRefused((h) => h.slice(1))}
        >
          <Refusal
            answer={refused[0].answer}
            onOpen={(row) => {
              setRefused([]);
              host.open(row);
            }}
          />
        </AvalonSettingsDialog>
      )}
    </>
  );
  return { run, send, busy, may, ahead: ahead.of, dialog };
}
export type EngineActs = ReturnType<typeof useEngineActs>;
