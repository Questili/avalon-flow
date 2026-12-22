import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { KinEngineDoable, KinEngineRow } from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";

import { useNowMinuteMs } from "../../../lib/clock";
import { useKinAskBeforeDiscard } from "../components/KinWorkPieces";
import { NO_LINK, targetOf } from "../KinWorkFormScreens";
import { useKinHomeCurrency } from "../state/useKinMoney";
import { useKinWorkZone, type KinWorkTarget } from "../state/useKinWork";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
import { useKinEngineChoices, useKinEngineSend, useKinEngineSpaceOf } from "./useKinEngine";

type Params = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly space: string;
  readonly doable: KinEngineDoable;
  readonly row: KinEngineRow | null;
  /** Of the record this is about: a payment on a dollar invoice is typed in dollars. */
  readonly currency?: string;
  /** The stage the record is in, and what it is once this is saved, for the way back. */
  readonly stage?: string;
  readonly became?: string;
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
  const now = useNowMinuteMs();
  const [typed, setTyped] = useState(false);
  const leave = useKinAskBeforeDiscard(typed);
  const home = useKinHomeCurrency(target);
  const { zone } = useKinWorkZone(target);
  const { send } = useKinEngineSend(target, params.space);
  const spaceOf = useKinEngineSpaceOf(target, params.space);
  const choices = useKinEngineChoices(target, params.space);
  return (
    <EngineForm
      doable={params.doable}
      row={params.row}
      stage={params.stage}
      became={params.became}
      currency={params.currency ?? home ?? null}
      context={{ now, zone: zone ?? undefined, locale: engineLocale(locale), m }}
      choices={choices}
      send={send}
      onTyped={setTyped}
      onClose={() => navigation.goBack()}
      onSaved={() => {
        leave();
        navigation.goBack();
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
