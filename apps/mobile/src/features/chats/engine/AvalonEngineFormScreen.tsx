import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonPickAdded,
  avalonPickAddForm,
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
import { useAvalonCompanyCountry, useAvalonHomeCurrency } from "../state/useAvalonMoney";
import { useAvalonWorkZone, type AvalonWorkTarget } from "../state/useAvalonWork";
import { awaitEngineAdd, settleEngineAdd } from "./engineAdds";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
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
  const now = useNowMinuteMs();
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const leave = useAvalonAskBeforeDiscard(typed && !busy);
  const saved = useRef(false);
  // A save is only known to be over at the next render, after the form asks to close.
  useAvalonPreventRemove(busy, ({ data }) => {
    if (saved.current) navigation.dispatch(data.action);
  });
  useHardwareBack(busy, () => true);
  const home = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const { zone } = useAvalonWorkZone(target);
  const { send, sayAdded } = useAvalonEngineSend(target, params.space);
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
      about={params.about}
      stage={params.stage}
      became={params.became}
      currency={params.currency ?? home ?? null}
      country={country}
      context={{ now, zone: zone ?? undefined, locale: engineLocale(locale), m }}
      choices={choices}
      files={avalonEngineFileChoices(target)}
      uploadFile={uploads.upload}
      send={async (commands, before, files) => {
        const said = await send(commands, before, files);
        const [added, another] = commands;
        if (into === undefined && added?.do === "add" && another === undefined)
          sayAdded(added, said);
        if (said._tag === "done" && into !== undefined)
          give(avalonPickAdded(into.add, said, commands, m));
        return said;
      }}
      onAdd={(add, words, picked) => {
        awaitEngineAdd(key, picked);
        navigation.dispatch(
          StackActions.push("AvalonEngineForm", {
            ...target,
            space: params.space,
            doable: avalonPickAddForm(add, words),
            row: null,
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
        navigation.goBack();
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
