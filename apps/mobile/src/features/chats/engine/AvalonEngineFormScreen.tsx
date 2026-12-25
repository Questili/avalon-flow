import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonAddUndo, avalonMadeBy } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonPickAdded,
  avalonPickAddForm,
  avalonPickAddNow,
  type AvalonPickAdd,
} from "@t3tools/client-runtime/avalon/engine/picks";
import type { AvalonEngineDoable, AvalonEngineRow } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";
import { useId, useRef, useState } from "react";

import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { useAvalonAskBeforeDiscard } from "../components/AvalonWorkPieces";
import { useAvalonPreventRemove } from "../avalonFormNavigation";
import { NO_LINK, targetOf } from "../components/AvalonFormShell";
import {
  useAvalonClosedDays,
  useAvalonCompanyCountry,
  useAvalonHomeCurrency,
} from "../state/useAvalonMoney";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { awaitEngineAdd, settleEngineAdd } from "./engineAdds";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
import { avalonStepBecame } from "./engineUndo";
import {
  avalonEngineFileChoices,
  useAvalonEngineChoices,
  useAvalonEngineSend,
  useAvalonEngineSpaceOf,
  useAvalonEngineUploads,
} from "./useAvalonEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly doable: AvalonEngineDoable;
  readonly row: AvalonEngineRow | null;
  /** Said under what it asks. */
  readonly says?: string;
  /** The company's day, as the page that opened this was told it. */
  readonly today?: string | undefined;
  /** The record whose page opened this form, so a new part doesn't re-ask its parent link. */
  readonly about?: AvalonEngineRow;
  /** Of the record this is about: a payment on a dollar invoice is typed in dollars. */
  readonly currency?: string;
  /** The stage the record is in, and what it is once this is saved, for the way back. */
  readonly stage?: string;
  readonly became?: string;
  /** The field in the form underneath that takes what is added here. */
  readonly into?: { readonly key: string; readonly add: AvalonPickAdd };
};

/** What a Space's page asks for before it saves. Opened only from that page, never by a link. */
export function AvalonEngineFormScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? NO_LINK : <Form target={target} params={route.params} />;
}

function Form(props: { readonly target: AvalonWorkTarget; readonly params: Params }) {
  const { target, params } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const locale = useLocale();
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const leave = useAvalonAskBeforeDiscard(typed && !busy);
  const saved = useRef(false);
  /** What was made, when its own page is what comes next: that page takes this form's place. */
  const made = useRef<{ readonly id: string; readonly kind: string }>(undefined);
  // A save is only known to be over at the next render, after the form asks to close.
  useAvalonPreventRemove(busy, ({ data }) => {
    if (saved.current) navigation.dispatch(data.action);
  });
  useHardwareBack(busy, () => true);
  const home = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const closed = useAvalonClosedDays(target);
  const { zone } = useAvalonWorkZone(target);
  const now = avalonEngineNow(params.today, useNowMinuteMs(), zone ?? undefined);
  const { send, sendStep, sayAdded, takeBack } = useAvalonEngineSend(target);
  const spaceOf = useAvalonEngineSpaceOf(target, params.space);
  const choices = useAvalonEngineChoices(target, params.space);
  const uploads = useAvalonEngineUploads(target);
  const key = useId();
  const { into } = params;
  const give = (made: AvalonCellPart | null) => {
    if (into !== undefined && made !== null) settleEngineAdd(into.key, made);
  };
  return (
    <EngineForm
      target={target}
      doable={params.doable}
      row={params.row}
      says={params.says}
      about={params.about}
      stage={params.stage}
      became={params.became}
      currency={params.currency ?? home ?? null}
      country={country}
      closed={closed}
      context={{ now, zone: zone ?? undefined, locale: engineLocale(locale), m }}
      choices={choices}
      files={avalonEngineFileChoices(target)}
      uploadFile={uploads.upload}
      takeBack={takeBack}
      send={async (commands, before, files, stays) => {
        const [added, another] = commands;
        if (params.doable.adds !== undefined && added?.do === "move")
          return sendStep(added, avalonStepBecame(params.doable, before));
        const said = await send(commands, before, files);
        const by = avalonMadeBy(params.doable, said, params.stage);
        made.current = by?.alone === true ? by : undefined;
        if (into === undefined && added?.do === "add" && another === undefined) {
          const row =
            said._tag === "done" ? said.wrote.find((one) => one.kind === added.kind) : undefined;
          if (params.doable.holds !== undefined) made.current = row;
          else if (!stays && row !== undefined && said._tag === "done")
            sayAdded({ id: row.id, kind: row.kind, seq: said.seq }, avalonAddUndo(added, said));
        }
        if (said._tag === "done" && into !== undefined)
          give(avalonPickAdded(into.add, said, commands, m));
        return said;
      }}
      onAdd={async (add, words, picked) => {
        const now = avalonPickAddNow(add, words);
        if (now !== null) {
          const said = await send([now]);
          const part = said._tag === "done" ? avalonPickAdded(add, said, [now], m) : null;
          if (part !== null) return picked(part);
        }
        awaitEngineAdd(key, picked);
        navigation.dispatch(
          StackActions.push("AvalonEngineForm", {
            ...target,
            space: params.space,
            doable: avalonPickAddForm(add, words),
            row: null,
            today: params.today,
            into: { key, add },
          }),
        );
      }}
      onChoose={
        into === undefined
          ? undefined
          : (row) => {
              give({ id: row.id, text: row.title });
              saved.current = true;
              leave();
              navigation.goBack();
            }
      }
      onTyped={setTyped}
      onBusy={setBusy}
      onClose={() => navigation.goBack()}
      onSaved={() => {
        uploads.saved();
        saved.current = true;
        leave();
        if (made.current === undefined) return navigation.goBack();
        const { id, kind } = made.current;
        navigation.dispatch(
          StackActions.replace("AvalonEngineRecord", {
            ...target,
            space: spaceOf(kind),
            record: id,
          }),
        );
      }}
      onOpen={(row) =>
        navigation.dispatch(
          StackActions.replace("AvalonEngineRecord", {
            ...target,
            space: spaceOf(row.kind),
            record: row.id,
          }),
        )
      }
    />
  );
}
