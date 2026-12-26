import {
  AVALON_ENGINE_CHANGE_COPY as COPY,
  avalonUpdateAsk,
  avalonOfferProblem,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_ENGINE_MANAGE_COPY as MANAGE } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_RETRY, AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useMessages } from "gt-react-native";
import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListSection } from "../../../../components/ui/ListSection";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { useEngineAskChief } from "../useEngineBuild";
import { useAvalonEngineNewer, useOpenEngineChange } from "./useAvalonEngineGovern";

export function EngineNewerReady(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly online: boolean;
}) {
  const m = useMessages();
  const { reviews } = useAvalonEngineNewer(props.target, props.space);
  const open = useOpenEngineChange(props.target);
  if (!reviews.length) return null;
  return (
    <ListSection>
      {reviews.map((one) => (
        <ListActionRow
          key={one.made}
          label={m(one.update ? COPY.reviewUpdate : COPY.reviewDraft)}
          disabled={!props.online}
          onPress={() => open(one.space, one.made)}
        />
      ))}
    </ListSection>
  );
}

export function EngineNewerOffer(props: {
  readonly target: AvalonWorkTarget;
  readonly name: string;
  readonly online: boolean;
  readonly update: ReturnType<typeof useAvalonEngineNewer>;
  readonly onTaken: (made: number) => void;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { read, may, busy, problem, conflict, lines, take, refresh } = props.update;
  const loading = read._tag === "loading";
  const failed = read._tag !== "ready" && !loading;
  const reason = problem ?? avalonOfferProblem(m, read);
  const retry = reason !== null;
  const blocked = busy || !may || !props.online || loading;
  const chief = useEngineAskChief(props.target);
  const review = async (overDraft = false) => {
    if (failed) return refresh();
    const done = await take(overDraft);
    if (done === "waits")
      return void Dialog.confirm({
        title: m(MANAGE.newerReplaceAsk),
        message: m(MANAGE.newerReplaceDetail),
        confirmText: m(MANAGE.newerReplace),
        onConfirm: () => void review(true),
      });
    if (done !== null) props.onTaken(done);
  };
  return (
    <>
      {loading ? <Text>{m(AVALON_READ_COPY.loading)}</Text> : null}
      {reason ? <Text>{reason}</Text> : lines.map((line) => <Text key={line}>{m(line)}</Text>)}
      <Button
        tone="primary"
        label={m(retry ? AVALON_RETRY : COPY.reviewUpdate)}
        disabled={blocked}
        loading={busy}
        onPress={() => void review()}
      />
      {conflict && chief ? (
        <Button
          tone="outline"
          label={m(COPY.workOut)}
          loading={chief.busy}
          onPress={() => chief.ask(avalonUpdateAsk(m, props.name, conflict))}
        />
      ) : null}
      {chief?.problem ? <Text>{chief.problem}</Text> : null}
      <Button
        tone="outline"
        label={m(retry ? AVALON_SPACE_COPY.close : MANAGE.notNow)}
        onPress={props.onClose}
      />
    </>
  );
}
