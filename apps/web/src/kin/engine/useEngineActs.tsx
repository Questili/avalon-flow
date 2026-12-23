import type { KinEngineAnswer } from "@t3tools/client-runtime/kin/engine/act";
import {
  kinFormCommand,
  kinMadeBy,
  kinRefusal,
  kinRowCurrency,
  kinUndo,
  type KinRefusal,
} from "@t3tools/client-runtime/kin/engine/forms";
import type {
  KinAttachment,
  KinEngineColumn,
  KinEngineCommand,
  KinEngineDoable,
  KinEnginePageView,
  KinEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { KinSettingsDialog } from "../settings/KinSettingsControls";
import { toastKinDone, toastKinUndo } from "../kinUndoToast";
import { EngineFormDialog, Refusal } from "./EngineFormDialog";
import type { EngineHost } from "./engineHost";

const UNDO_FOR = 10_000;

interface Asking {
  readonly can: KinEngineDoable;
  readonly row: KinEngineRow | undefined;
}

/**
 * Everything a person does on a page goes through here: at once when nothing has to be asked, in a
 * form when it does. A refusal says why and shows the records that would fix it.
 */
export function useEngineActs(input: {
  readonly host: EngineHost;
  readonly space: string;
  readonly columns: (kind: string) => ReadonlyArray<KinEngineColumn>;
  readonly page: KinEnginePageView;
  /** The record this page is about, whose currency a new record's amounts are read in. */
  readonly about: KinEngineRow | undefined;
  /** A record was added and stays on this page. */
  readonly onLanded: (made: { readonly id: string; readonly kind: string }) => void;
}) {
  const { host } = input;
  const gt = useGT();
  const m = useMessages();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refused, setRefused] = useState<{
    readonly title: string;
    readonly answer: KinRefusal;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Once it is saved, the keyboard goes back to the record it was on, wherever that is now. */
  const refocus = (id: string) =>
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      document.querySelector<HTMLElement>(`[data-kin-row="${CSS.escape(id)}"]`)?.focus();
    });
  const { page } = input;
  /** Says what became of the record, with the way back where there is one. */
  const saved = (
    answer: KinEngineAnswer,
    commands: ReadonlyArray<KinEngineCommand>,
    row: KinEngineRow | undefined,
    ran?: KinEngineDoable,
  ) => {
    const [command, another] = commands;
    if (answer._tag !== "done") return;
    if (command === undefined || another !== undefined) return;
    const back = async (undo: ReadonlyArray<KinEngineCommand>) => {
      const said = await host.act(undo);
      return said._tag === "refused" || said._tag === "unsent" ? said.say : null;
    };
    const stood =
      row === undefined
        ? undefined
        : ((page.about?.row.id === row.id ? page.about.stage : undefined) ??
          row.stage ??
          row.cells.stage);
    const added = kinMadeBy(ran, answer, typeof stood === "string" ? stood : undefined);
    if (added?.alone === true) return host.open(added);
    if (command.do === "add") {
      const made = answer.wrote.find((one) => one.kind === command.kind);
      if (made === undefined) return;
      if (ran?.holds !== undefined) return host.open(made);
      input.onLanded(made);
      toastKinUndo({
        title: gt`Added`,
        timeout: UNDO_FOR,
        undone: gt`Removed`,
        undo: async () => {
          const said = await back([{ do: "reverse", id: made.id }]);
          if (said === null) host.leave?.(made.id);
          return said;
        },
      });
      return;
    }
    if (row === undefined) return;
    if (command.do === "reverse") {
      if (page.about?.row.id === row.id) host.open(null);
      toastKinDone(gt`Removed`, null);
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
    const undo = kinUndo({
      command,
      row,
      rev: answer.wrote.find((one) => one.id === row.id)?.rev,
      move,
      can,
      fields:
        form?.asks.map((one) => ({ ...one, start: one.start ?? null })) ??
        input.columns(row.kind).filter((one) => one.editable),
    });
    // A step that leaves it where it was has only been saved: naming the stage would say nothing.
    const stage =
      move?.to === undefined || move.to === stood
        ? undefined
        : page.space.kinds
            .find((one) => one.kind === row.kind)
            ?.stages.find((one) => one.id === move.to)?.label;
    // The page shows what it holds now, so with no way back there is nothing to say.
    if (undo === null && stage === undefined) return;
    toastKinUndo({
      title: stage === undefined ? gt`Saved` : `${stage}: ${row.title}`,
      timeout: UNDO_FOR,
      undone: gt`Put back`,
      undo:
        undo === null
          ? null
          : () => back(added === undefined ? undo : [...undo, { do: "reverse", id: added.id }]),
    });
  };
  const send = async (
    commands: ReadonlyArray<KinEngineCommand>,
    row: KinEngineRow,
    ran?: KinEngineDoable,
    uploads?: ReadonlyArray<KinAttachment>,
  ) => {
    setBusy(row.id);
    const answer = await host.act(commands, uploads);
    setBusy(null);
    saved(answer, commands, row, ran);
    if (answer._tag === "refused")
      setRefused({ title: row.title, answer: kinRefusal(answer, undefined, m) });
    if (answer._tag === "unsent") toastKinDone("", answer.say);
    refocus(row.id);
    return answer._tag === "done";
  };
  const run = (can: KinEngineDoable, row: KinEngineRow | undefined): Promise<boolean> => {
    if (can.id === "edit" && can.asks.length === 0 && row !== undefined) {
      const asks = input
        .columns(row.kind)
        .filter((one) => one.editable && !one.worked)
        .map((one) => ({ name: one.name, label: one.label, type: one.type, need: false }));
      setAsking({ can: { ...can, asks }, row });
      return Promise.resolve(true);
    }
    if (row !== undefined && !can.confirm && can.asks.length === 0 && can.id !== "add") {
      const made = kinFormCommand(can, {}, row);
      if (made.ok && made.command !== null) return send([made.command], row, can);
    }
    setAsking({ can, row });
    return Promise.resolve(true);
  };
  const dialog = (
    <>
      {asking === null ? null : (
        <EngineFormDialog
          key={`${asking.can.id}:${asking.row?.id ?? ""}`}
          can={asking.can}
          row={asking.row}
          host={host}
          space={input.space}
          about={input.about}
          currency={kinRowCurrency(asking.row ?? input.about) ?? host.currency}
          onDone={(answer, commands) => saved(answer, commands, asking.row, asking.can)}
          onClose={() => setAsking(null)}
        />
      )}
      {refused === null ? null : (
        <KinSettingsDialog title={refused.title} onClose={() => setRefused(null)}>
          <Refusal
            answer={refused.answer}
            onOpen={(row) => {
              setRefused(null);
              host.open(row);
            }}
          />
        </KinSettingsDialog>
      )}
    </>
  );
  return { run, send, busy, dialog };
}
export type EngineActs = ReturnType<typeof useEngineActs>;
