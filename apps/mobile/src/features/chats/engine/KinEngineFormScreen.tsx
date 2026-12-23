import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import {
  kinPickAdded,
  kinPickAddForm,
  type KinPickAdd,
} from "@t3tools/client-runtime/kin/engine/picks";
import type { KinEngineDoable, KinEngineRow } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useId, useRef, useState } from "react";

import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { useKinAskBeforeDiscard } from "../components/KinWorkPieces";
import { useKinPreventRemove } from "../kinFormNavigation";
import { NO_LINK, targetOf } from "../KinWorkFormScreens";
import { useKinHomeCurrency } from "../state/useKinMoney";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { awaitEngineAdd, settleEngineAdd } from "./engineAdds";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
import {
  kinEngineFileChoices,
  sayKinEngineDone,
  useKinEngineChoices,
  useKinEngineSend,
  useKinEngineSpaceOf,
  useKinEngineUploads,
} from "./useKinEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly doable: KinEngineDoable;
  readonly row: KinEngineRow | null;
  /** The record whose page opened this form, so a new part doesn't re-ask its parent link. */
  readonly about?: KinEngineRow;
  /** Of the record this is about: a payment on a dollar invoice is typed in dollars. */
  readonly currency?: string;
  /** The stage the record is in, and what it is once this is saved, for the way back. */
  readonly stage?: string;
  readonly became?: string;
  /** The field in the form underneath that takes what is added here. */
  readonly into?: { readonly key: string; readonly add: KinPickAdd };
};

/** What a Space's page asks for before it saves. Opened only from that page, never by a link. */
export function KinEngineFormScreen({ route }: StaticScreenProps<Params>) {
  const target = targetOf(route.params);
  return target === null ? NO_LINK : <Form target={target} params={route.params} />;
}

function Form(props: { readonly target: KinWorkTarget; readonly params: Params }) {
  const { target, params } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const now = useNowMinuteMs();
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const leave = useKinAskBeforeDiscard(typed && !busy);
  const saved = useRef(false);
  // A save is only known to be over at the next render, after the form asks to close.
  useKinPreventRemove(busy, ({ data }) => {
    if (saved.current) navigation.dispatch(data.action);
  });
  useHardwareBack(busy, () => true);
  const home = useKinHomeCurrency(target);
  const { zone } = useKinWorkZone(target);
  const { send, sayAdded } = useKinEngineSend(target, params.space);
  const spaceOf = useKinEngineSpaceOf(target, params.space);
  const choices = useKinEngineChoices(target, params.space);
  const uploads = useKinEngineUploads(target);
  const key = useId();
  const { into } = params;
  const give = (made: KinCellPart | null) => {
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
      context={{ now, zone: zone ?? undefined, locale: engineLocale(locale), m }}
      choices={choices}
      files={kinEngineFileChoices(target)}
      uploadFile={uploads.upload}
      send={async (commands, before, files) => {
        const said = await send(commands, before, files);
        const [added, another] = commands;
        if (into === undefined && added?.do === "add" && another === undefined)
          sayAdded(added, said);
        if (said._tag === "done" && params.doable.id === "reverse")
          sayKinEngineDone(target, gt`Removed`, null);
        if (said._tag === "done" && into !== undefined)
          give(kinPickAdded(into.add, said, commands, m));
        return said;
      }}
      onAdd={(add, words, picked) => {
        awaitEngineAdd(key, picked);
        navigation.dispatch(
          StackActions.push("KinEngineForm", {
            ...target,
            space: params.space,
            doable: kinPickAddForm(add, words),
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
        // The page underneath was about the record that is gone now.
        const isGone = params.doable.id === "reverse" && params.about?.id === params.row?.id;
        navigation.dispatch(StackActions.pop(isGone ? 2 : 1));
      }}
      onOpen={(row) =>
        navigation.dispatch(
          StackActions.replace("KinEngineRecord", {
            ...target,
            space: spaceOf(row.kind),
            record: row.id,
          }),
        )
      }
    />
  );
}
