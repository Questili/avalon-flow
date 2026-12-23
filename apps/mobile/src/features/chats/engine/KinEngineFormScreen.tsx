import { kinEngineNow } from "@t3tools/client-runtime/kin/engine/cells";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { kinMadeBy } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinCellPart } from "@t3tools/client-runtime/kin/engine/lookTypes";
import {
  kinPickAdded,
  kinPickAddForm,
  kinPickAddNow,
  type KinPickAdd,
} from "@t3tools/client-runtime/kin/engine/picks";
import type { KinEngineDoable, KinEngineRow } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";
import { useId, useRef, useState } from "react";

import { useHardwareBack } from "../../../lib/backHandler";
import { useNowMinuteMs } from "../../../lib/clock";
import { useKinAskBeforeDiscard } from "../components/KinWorkPieces";
import { useKinPreventRemove } from "../kinFormNavigation";
import { NO_LINK, targetOf } from "../components/KinFormShell";
import { useKinCompanyCountry, useKinHomeCurrency } from "../state/useKinMoney";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { awaitEngineAdd, settleEngineAdd } from "./engineAdds";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
import { kinStepBecame } from "./engineUndo";
import {
  kinEngineFileChoices,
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
  /** The company's day, as the page that opened this was told it. */
  readonly today?: string | undefined;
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
  const m = useMessages();
  const locale = useLocale();
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const leave = useKinAskBeforeDiscard(typed && !busy);
  const saved = useRef(false);
  /** What was made, when its own page is what comes next: that page takes this form's place. */
  const made = useRef<{ readonly id: string; readonly kind: string }>(undefined);
  // A save is only known to be over at the next render, after the form asks to close.
  useKinPreventRemove(busy, ({ data }) => {
    if (saved.current) navigation.dispatch(data.action);
  });
  useHardwareBack(busy, () => true);
  const home = useKinHomeCurrency(target);
  const country = useKinCompanyCountry(target);
  const { zone } = useKinWorkZone(target);
  const now = kinEngineNow(params.today, useNowMinuteMs(), zone ?? undefined);
  const { send, sendStep, sayAdded } = useKinEngineSend(target, params.space);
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
      country={country}
      context={{ now, zone: zone ?? undefined, locale: engineLocale(locale), m }}
      choices={choices}
      files={kinEngineFileChoices(target)}
      uploadFile={uploads.upload}
      send={async (commands, before, files) => {
        const [added, another] = commands;
        if (params.doable.adds !== undefined && added?.do === "move")
          return sendStep(added, kinStepBecame(params.doable, before));
        const said = await send(commands, before, files);
        const by = kinMadeBy(params.doable, said, params.stage);
        made.current = by?.alone === true ? by : undefined;
        if (into === undefined && added?.do === "add" && another === undefined) {
          const row =
            said._tag === "done" ? said.wrote.find((one) => one.kind === added.kind) : undefined;
          if (params.doable.holds !== undefined) made.current = row;
          else if (row !== undefined) sayAdded(row);
        }
        if (said._tag === "done" && into !== undefined)
          give(kinPickAdded(into.add, said, commands, m));
        return said;
      }}
      onAdd={async (add, words, picked) => {
        const now = kinPickAddNow(add, words);
        if (now !== null) {
          const said = await send([now]);
          const part = said._tag === "done" ? kinPickAdded(add, said, [now], m) : null;
          if (part !== null) return picked(part);
        }
        awaitEngineAdd(key, picked);
        navigation.dispatch(
          StackActions.push("KinEngineForm", {
            ...target,
            space: params.space,
            doable: kinPickAddForm(add, words),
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
          StackActions.replace("KinEngineRecord", { ...target, space: spaceOf(kind), record: id }),
        );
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
