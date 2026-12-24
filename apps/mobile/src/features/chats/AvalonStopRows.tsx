import {
  AVALON_STOP,
  AVALON_STOP_RETRY,
  avalonStillRunningLine,
} from "@t3tools/client-runtime/avalon/avalonStop";
import { useLocale, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { useAvalonStop } from "./state/useAvalonStop";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** The company stop switch, for an owner or co-owner; a teammate is told in the chat instead. */
export function AvalonStopRows(props: AvalonWorkTarget) {
  const { row, canAct, refresh, stop, retry, resume } = useAvalonStop(props);
  const locale = useLocale();
  const m = useMessages();
  if (!canAct) return null;
  if (row._tag === "loading")
    return (
      <ListSection title={AVALON_STOP.title}>
        <ListRowLayout label={row.detail} />
      </ListSection>
    );
  if (row._tag === "failed")
    return (
      <ListSection title={AVALON_STOP.title}>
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
  const label = left === null ? (state ?? "") : avalonStillRunningLine(left, locale, m);
  return (
    <ListSection title={AVALON_STOP.title}>
      {label === "" ? null : (
        <ListRowLayout label={label} {...(description === "" ? {} : { description })} />
      )}
      {again === null ? null : (
        <ListActionRow
          label={m(again.trying ? AVALON_STOP_RETRY.busy : AVALON_STOP_RETRY.label)}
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
                  title: AVALON_STOP.ask.title,
                  message: `${AVALON_STOP.ask.detail}\n\n${AVALON_STOP.ask.reasonHint}`,
                  placeholder: AVALON_STOP.ask.reasonLabel,
                  initialValue: "",
                  cancelText: AVALON_STOP.ask.cancel,
                  confirmText: AVALON_STOP.ask.confirm,
                  onConfirm: (typed) => void stop(typed),
                })
          }
        />
      )}
      {row.problem === null ? null : <Notice message={row.problem} tone="danger" />}
    </ListSection>
  );
}
