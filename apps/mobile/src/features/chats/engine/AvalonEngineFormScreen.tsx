import { avalonEngineNow } from "@t3tools/client-runtime/avalon/engine/cells";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonAddUndo, avalonMadeBy } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonPickAdded, type AvalonPickAdd } from "@t3tools/client-runtime/avalon/engine/picks";
import { useAvalonTaskAccess } from "@t3tools/client-runtime/avalon/engine/taskAccess";
import type { AvalonEngineDoable, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import { useLocale, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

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
import {
  useAvalonWorkDirectory,
  useAvalonWorkZone,
  type AvalonWorkTarget,
} from "../state/useAvalonWork";
import { cancelEngineAdd, createEngineLinkedAddController, settleEngineAdd } from "./engineAdds";
import { EngineForm } from "./EngineForm";
import { engineLocale } from "./enginePage";
import { avalonStepBecame } from "./engineUndo";
import { EngineGiveAccess } from "./govern/EngineGiveAccess";
import { useAvalonEngineOwner, useAvalonTaskAccessCalls } from "./govern/useAvalonEngineGovern";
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
  readonly from?: string | undefined;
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
  const [adding, setAdding] = useState(false);
  const screenBusy = busy || adding;
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const leave = useAvalonAskBeforeDiscard(typed && !screenBusy);
  const saved = useRef(false);
  /** What was made, when its own page is what comes next: that page takes this form's place. */
  const made = useRef<{ readonly id: string; readonly kind: string }>(undefined);
  // A save is only known to be over at the next render, after the form asks to close.
  useAvalonPreventRemove(screenBusy, ({ data }) => {
    if (saved.current) navigation.dispatch(data.action);
  });
  useHardwareBack(screenBusy, () => true);
  const home = useAvalonHomeCurrency(target);
  const country = useAvalonCompanyCountry(target);
  const closed = useAvalonClosedDays(target);
  const { zone } = useAvalonWorkZone(target);
  const now = avalonEngineNow(params.today, useNowMinuteMs(), zone ?? undefined);
  const { send, sendStep, sayAdded, takeBack } = useAvalonEngineSend(target, params.from);
  const spaceOf = useAvalonEngineSpaceOf(target, params.space);
  const choices = useAvalonEngineChoices(target, params.space);
  const uploads = useAvalonEngineUploads(target);
  const { names } = useAvalonWorkDirectory(target, true);
  const owner = useAvalonEngineOwner(target.environmentId);
  /** Asked over this form, which waits for the answer before it leaves. */
  const access = useAvalonTaskAccess(useAvalonTaskAccessCalls(target, owner), names.me ?? null);
  const key = useId();
  const { into } = params;
  const give = (made: AvalonCellPart | null) => {
    if (into !== undefined && made !== null) settleEngineAdd(into.key, made);
  };
  const sendLinked = useEffectEvent((commands: Parameters<typeof send>[0]) => send(commands));
  const pushLinked = useEffectEvent(
    (next: {
      readonly doable: AvalonEngineDoable;
      readonly token: string;
      readonly add: AvalonPickAdd;
    }) => {
      navigation.dispatch(
        StackActions.push("AvalonEngineForm", {
          ...target,
          space: params.space,
          from: params.from,
          doable: next.doable,
          row: null,
          today: params.today,
          into: { key: next.token, add: next.add },
        }),
      );
    },
  );
  const isFocused = useEffectEvent(() => navigation.isFocused());
  const readMessages = useEffectEvent(() => m);
  const linkedAddRef = useRef<ReturnType<typeof createEngineLinkedAddController> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mounted lifecycle and disposes pending nested linked-add callbacks on unmount
  useEffect(() => {
    mountedRef.current = true;
    const controller = createEngineLinkedAddController({
      owner: key,
      isBusy: () => busyRef.current,
      isMounted: () => mountedRef.current,
      isFocused: () => isFocused(),
      onPendingChange: (pending) => {
        if (mountedRef.current) setAdding(pending);
      },
      send: (commands) => sendLinked(commands),
      pushForm: (next) => pushLinked(next),
      getM: () => readMessages(),
    });
    linkedAddRef.current = controller;
    return () => {
      mountedRef.current = false;
      controller.dispose();
      if (linkedAddRef.current === controller) linkedAddRef.current = null;
    };
  }, [key]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the parent's retained callback if this nested form is cancelled or dismissed
  useEffect(() => {
    const token = into?.key;
    if (token === undefined) return;
    return () => {
      cancelEngineAdd(token);
    };
  }, [into?.key]);
  return (
    <>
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
        onReleaseUploads={uploads.release}
        adding={adding}
        takeBack={takeBack}
        send={async (commands, before, files, stays) => {
          const [added, another] = commands;
          if (params.doable.adds !== undefined && added?.do === "move")
            return sendStep(added, avalonStepBecame(params.doable, before));
          const said = await access.save(commands, () => send(commands, before, files));
          if (said._tag === "done") uploads.claimed(files ?? [], stays);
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
          await linkedAddRef.current?.run(add, words, picked);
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
        onBusy={(next) => {
          busyRef.current = next;
          setBusy(next);
        }}
        onClose={() => navigation.goBack()}
        onSaved={() =>
          access.leave(() => {
            uploads.claimed([], true);
            saved.current = true;
            leave();
            if (made.current === undefined) return navigation.goBack();
            const { id, kind } = made.current;
            navigation.dispatch(
              StackActions.replace("AvalonEngineRecord", {
                ...target,
                space: spaceOf(kind),
                from: params.from ?? null,
                record: id,
              }),
            );
          })
        }
        onOpen={(row) =>
          navigation.dispatch(
            StackActions.replace("AvalonEngineRecord", {
              ...target,
              space: spaceOf(row.kind),
              from: params.from ?? null,
              record: row.id,
            }),
          )
        }
      />
      {access.offer === null ? null : (
        <EngineGiveAccess
          key={access.offer.person.id}
          offer={access.offer}
          busy={access.busy}
          problem={access.problem}
          give={access.give}
          onClosed={access.close}
        />
      )}
    </>
  );
}
