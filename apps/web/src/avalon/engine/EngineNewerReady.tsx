import {
  AVALON_ENGINE_CHANGE_COPY as COPY,
  avalonUpdateAsk,
  avalonOfferProblem,
} from "@t3tools/client-runtime/avalon/engine/changeCopy";
import { AVALON_ENGINE_MANAGE_COPY as MANAGE } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { AVALON_RETRY, AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { useAvalonAskChief } from "../avalonNavSpaces";
import { toastManager } from "../../components/ui/toast";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineNewer } from "./avalonEngineGovernHooks";
import type { EngineManagePartProps } from "./engineHost";
import { useOpenEngineChange } from "./engineSettingsDraft";

export function EngineNewerReady(props: EngineManagePartProps) {
  const m = useMessages();
  const { reviews } = useAvalonEngineNewer(props.target, props.space.space);
  const open = useOpenEngineChange(props.target);
  return reviews.map((one) => (
    <Button
      key={one.made}
      size="sm"
      variant="outline"
      disabled={!props.online}
      onClick={() => {
        props.onLeaveManage?.();
        open(one.space, one.made);
      }}
    >
      {m(one.update ? COPY.reviewUpdate : COPY.reviewDraft)}
    </Button>
  ));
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
  const chief = useAvalonAskChief(props.target);
  const [asking, setAsking] = useState(false);
  const review = async (overDraft = false) => {
    if (failed) return refresh();
    const done = await take(overDraft);
    if (done === "waits") setAsking(true);
    else if (done !== null) props.onTaken(done);
  };
  return (
    <>
      {loading ? <p role="status">{m(AVALON_READ_COPY.loading)}</p> : null}
      {reason ? (
        <p role="alert">{reason}</p>
      ) : (
        lines.map((line) => (
          <p key={line} className="text-sm">
            {m(line)}
          </p>
        ))
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={blocked} aria-busy={busy} onClick={() => void review()}>
          {m(retry ? AVALON_RETRY : COPY.reviewUpdate)}
        </Button>
        {conflict && chief ? (
          <Button
            variant="outline"
            onClick={async () => {
              const why = await chief(avalonUpdateAsk(m, props.name, conflict));
              if (why) toastManager.add({ type: "error", title: why });
            }}
          >
            {m(COPY.workOut)}
          </Button>
        ) : null}
        <Button variant="outline" onClick={props.onClose}>
          {m(retry ? AVALON_SPACE_COPY.close : MANAGE.notNow)}
        </Button>
      </div>
      <AvalonConfirm
        ask={
          asking
            ? {
                title: m(MANAGE.newerReplaceAsk),
                detail: m(MANAGE.newerReplaceDetail),
                action: m(MANAGE.newerReplace),
              }
            : null
        }
        onConfirm={() => void review(true)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
