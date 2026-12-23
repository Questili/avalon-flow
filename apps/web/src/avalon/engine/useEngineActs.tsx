import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import {
  avalonFormCommand,
  avalonRefusal,
  avalonRowCurrency,
  avalonUndo,
  type AvalonRefusal,
} from "@t3tools/client-runtime/avalon/engine/forms";
import type {
  AvalonAttachment,
  AvalonEngineColumn,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { AvalonSettingsDialog } from "../settings/AvalonSettingsControls";
import { toastAvalonDone, toastAvalonUndo } from "../avalonUndoToast";
import { UNDO_FOR } from "../space/kit";
import { EngineFormDialog, Refusal } from "./EngineFormDialog";
import type { EngineHost } from "./engineHost";

interface Asking {
  readonly can: AvalonEngineDoable;
  readonly row: AvalonEngineRow | undefined;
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
}) {
  const { host } = input;
  const gt = useGT();
  const m = useMessages();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [refused, setRefused] = useState<{
    readonly title: string;
    readonly answer: AvalonRefusal;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Once it is saved, the keyboard goes back to the record it was on, wherever that is now. */
  const refocus = (id: string) =>
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body && document.activeElement !== null) return;
      document.querySelector<HTMLElement>(`[data-avalon-row="${CSS.escape(id)}"]`)?.focus();
    });
  const { page } = input;
  /** Says what became of the record, with the way back where there is one. */
  const saved = (
    answer: AvalonEngineAnswer,
    commands: ReadonlyArray<AvalonEngineCommand>,
    row: AvalonEngineRow | undefined,
    ran?: AvalonEngineDoable,
  ) => {
    const [command, another] = commands;
    if (answer._tag !== "done") return;
    if (command === undefined || another !== undefined) return;
    const back = async (undo: ReadonlyArray<AvalonEngineCommand>) => {
      const said = await host.act(undo);
      return said._tag === "refused" || said._tag === "unsent" ? said.say : null;
    };
    if (command.do === "add") {
      const made = answer.wrote.find((one) => one.kind === command.kind);
      if (made === undefined) return;
      toastAvalonUndo({
        title: gt`Added`,
        timeout: UNDO_FOR,
        undone: gt`Removed`,
        undo: () => back([{ do: "reverse", id: made.id }]),
      });
      return;
    }
    if (row === undefined) return;
    if (command.do === "reverse") {
      if (page.about?.row.id === row.id) host.open(null);
      toastAvalonDone(gt`Removed`, null);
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
    const undo = avalonUndo({
      command,
      row,
      rev: answer.wrote.find((one) => one.id === row.id)?.rev,
      move,
      can,
      fields:
        form?.asks.map((one) => ({ ...one, start: one.start ?? null })) ??
        input.columns(row.kind).filter((one) => one.editable),
    });
    const stage = page.space.kinds
      .find((one) => one.kind === row.kind)
      ?.stages.find((one) => one.id === move?.to)?.label;
    toastAvalonUndo({
      title: stage === undefined ? gt`Saved` : `${stage}: ${row.title}`,
      timeout: UNDO_FOR,
      undone: gt`Put back`,
      undo: undo === null ? null : () => back(undo),
    });
  };
  const send = async (
    commands: ReadonlyArray<AvalonEngineCommand>,
    row: AvalonEngineRow,
    ran?: AvalonEngineDoable,
    uploads?: ReadonlyArray<AvalonAttachment>,
  ) => {
    setBusy(row.id);
    const answer = await host.act(commands, uploads);
    setBusy(null);
    saved(answer, commands, row, ran);
    if (answer._tag === "refused")
      setRefused({ title: row.title, answer: avalonRefusal(answer, undefined, m) });
    if (answer._tag === "unsent") toastAvalonDone("", answer.say);
    refocus(row.id);
    return answer._tag === "done";
  };
  const run = (can: AvalonEngineDoable, row: AvalonEngineRow | undefined): Promise<boolean> => {
    if (can.id === "edit" && can.asks.length === 0 && row !== undefined) {
      const asks = input
        .columns(row.kind)
        .filter((one) => one.editable && !one.worked)
        .map((one) => ({ name: one.name, label: one.label, type: one.type, need: false }));
      setAsking({ can: { ...can, asks }, row });
      return Promise.resolve(true);
    }
    if (row !== undefined && !can.confirm && can.asks.length === 0 && can.id !== "add") {
      const made = avalonFormCommand(can, {}, row);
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
          currency={avalonRowCurrency(asking.row ?? input.about) ?? host.currency}
          onDone={(answer, commands) => saved(answer, commands, asking.row, asking.can)}
          onClose={() => setAsking(null)}
        />
      )}
      {refused === null ? null : (
        <AvalonSettingsDialog title={refused.title} onClose={() => setRefused(null)}>
          <Refusal
            answer={refused.answer}
            onOpen={(row) => {
              setRefused(null);
              host.open(row);
            }}
          />
        </AvalonSettingsDialog>
      )}
    </>
  );
  return { run, send, busy, dialog };
}
export type EngineActs = ReturnType<typeof useEngineActs>;
