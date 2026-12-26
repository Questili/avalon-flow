import { avalonMadeBy } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonLanded } from "@t3tools/client-runtime/avalon/engine/tabHooks";

import type { AvalonEnginePageProps } from "./AvalonEnginePage";
import { engineDoneHere, engineNoticeSpace } from "./engineDone";
import { avalonStepBecame } from "./engineUndo";
import type { EngineSend } from "./useEngineActs";
import type { useAvalonEngineSend } from "./useAvalonEngine";

type Page = AvalonEnginePageProps;
type Target = Page["target"];

/** Only the way back differs between the dock and the stack. */
export function enginePageActions(
  input: Pick<Page, "page" | "target" | "onBack"> & {
    readonly record?: string | undefined;
    readonly from?: string | null | undefined;
    readonly done:
      | (Target & {
          readonly space?: string | undefined;
          readonly added?: Omit<AvalonLanded, "at"> | undefined;
          readonly at: number;
        })
      | null;
    readonly send: EngineSend;
    readonly sendStep: ReturnType<typeof useAvalonEngineSend>["sendStep"];
    readonly open: Page["onOpen"];
    readonly mayExport: boolean;
    readonly mayImport: boolean;
    readonly onExport: NonNullable<Page["onExport"]>;
    readonly onImport: NonNullable<Page["onImport"]>;
    readonly onColumn: (column: ReactNavigation.RootParamList["AvalonEngineColumn"]) => void;
  },
) {
  const { page, target, record, done, send, sendStep, open } = input;
  const doneHere = engineDoneHere(done, target, engineNoticeSpace(page.space.space, input.from));
  /** A step that only makes a record opens it; any other leaves the reader where they are. */
  const sendHere: EngineSend = async (commands, before, uploads) => {
    const [command] = commands;
    if (command?.do !== "move" || before === undefined) return send(commands, before, uploads);
    const ran = [
      ...(page.about?.can ?? []),
      ...page.blocks.flatMap((block) => (block._tag === "list" ? block.can : [])),
    ].find((one) => one.kind === before.row.kind && one.id === command.by);
    if (ran?.adds !== undefined) return sendStep(command, avalonStepBecame(ran, before));
    const said = await send(commands, before, uploads);
    const made = avalonMadeBy(ran, said, before.stage);
    if (made?.alone !== true) return said;
    open(made);
    return said;
  };
  const onFill: NonNullable<Page["onFill"]> = (list, field) =>
    input.onColumn({
      ...target,
      ...list,
      field,
      space: page.space.space,
      screen: page.screen.id,
      ...(record === undefined ? {} : { record }),
      ...(input.from === undefined ? {} : { from: input.from }),
    });
  return {
    send: sendHere,
    onBack: input.onBack,
    onOpen: open,
    landed: doneHere?.added === undefined ? null : { ...doneHere.added, at: doneHere.at },
    onFill,
    onExport: input.mayExport ? input.onExport : undefined,
    onImport: input.mayImport ? input.onImport : undefined,
  };
}
