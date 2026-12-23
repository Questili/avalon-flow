import { KIN_STOP, KIN_STOP_RETRY, kinStillRunningLine } from "@t3tools/client-runtime/kin/kinStop";
import { useLocale, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { useKinStop } from "./state/useKinStop";
import type { KinWorkTarget } from "./state/useKinWork";

/** The company stop switch, for an owner or co-owner; a teammate is told in the chat instead. */
export function KinStopRows(props: KinWorkTarget) {
  const { row, canAct, refresh, stop, retry, resume } = useKinStop(props);
  const locale = useLocale();
  const m = useMessages();
  if (!canAct) return null;
  if (row._tag === "loading")
    return (
      <ListSection title={KIN_STOP.title}>
        <ListRowLayout label={row.detail} />
      </ListSection>
    );
  if (row._tag === "failed")
    return (
      <ListSection title={KIN_STOP.title}>
        <ListRowLayout label={row.detail} />
        {row.retry === null ? null : (
          <ListActionRow label={row.retry} icon="arrow.clockwise" onPress={refresh} />
        )}
      </ListSection>
    );
  const [state, ...rest] = row.lines;
  const description = [...rest, ...(row.reason === null ? [] : [row.reason])].join("\n");
  const action = row.action;
  // A pause that left work running must not read as all stopped.
  const left = row._tag === "stopped" ? row.stillRunning : null;
  const again = row._tag === "stopped" ? row.retry : null;
  const label = left === null ? (state ?? "") : kinStillRunningLine(left, locale, m);
  return (
    <ListSection title={KIN_STOP.title}>
      {label === "" ? null : (
        <ListRowLayout label={label} {...(description === "" ? {} : { description })} />
      )}
      {again === null ? null : (
        <ListActionRow
          label={m(again.trying ? KIN_STOP_RETRY.busy : KIN_STOP_RETRY.label)}
          icon="arrow.clockwise"
          tone="danger"
          loading={again.trying}
          disabled={again.busy}
          onPress={() => void retry()}
        />
      )}
      {action === null ? null : (
        <ListActionRow
          label={action.label}
          icon={action.kind === "stop" ? "pause" : "play"}
          tone={action.kind === "stop" ? "danger" : "default"}
          loading={action.busy && again?.trying !== true}
          disabled={action.busy}
          onPress={() =>
            action.kind === "resume"
              ? void resume()
              : Dialog.prompt({
                  title: KIN_STOP.ask.title,
                  message: `${KIN_STOP.ask.detail}\n\n${KIN_STOP.ask.reasonHint}`,
                  placeholder: KIN_STOP.ask.reasonLabel,
                  initialValue: "",
                  cancelText: KIN_STOP.ask.cancel,
                  confirmText: KIN_STOP.ask.confirm,
                  onConfirm: (typed) => void stop(typed),
                })
          }
        />
      )}
      {row.problem === null ? null : <Notice message={row.problem} tone="danger" />}
    </ListSection>
  );
}
