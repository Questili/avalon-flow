import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useMessages } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { EngineChangeNotice, GovernNotice } from "./EngineGovernParts";
import { governBlocked } from "./governState";
import { useAvalonEngineNewer, useOpenEngineChange } from "./useAvalonEngineGovern";

/** What this release's ready-made Space has that this one doesn't: one row, which opens it as the change that waits. */
export function EngineNewerReady(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly online: boolean;
  readonly onProblem: () => void;
}) {
  const { target, space, online } = props;
  const update = useAvalonEngineNewer(target, space);
  return (
    <EngineNewerOffer target={target} online={online} update={update} onProblem={props.onProblem} />
  );
}

export function EngineNewerOffer(props: {
  readonly target: AvalonWorkTarget;
  readonly online: boolean;
  readonly update: ReturnType<typeof useAvalonEngineNewer>;
  readonly onProblem?: () => void;
}) {
  const { target, online, update } = props;
  const m = useMessages();
  const { name, space, may, busy, problem, clear, take, lines, dismiss, pending } = update;
  const openChange = useOpenEngineChange(target, update.onPage);
  const review = async (overDraft: boolean) => {
    const done = await take(overDraft);
    if (done === "waits")
      return void Dialog.confirm({
        title: m(AVALON_ENGINE_MANAGE_COPY.newerReplaceAsk),
        message: m(AVALON_ENGINE_MANAGE_COPY.newerReplaceDetail),
        confirmText: m(AVALON_ENGINE_MANAGE_COPY.newerReplace),
        onConfirm: () => void review(true),
      });
    if (done === null) {
      avalonHaptics.error();
      return props.onProblem?.();
    }
    if (space !== undefined) openChange(space, done);
  };
  if (pending) return <EngineChangeNotice review={() => openChange(pending)} />;
  const notice = <GovernNotice online may problem={problem} onDismiss={clear} />;
  if (name === undefined) return notice;
  return (
    <>
      {notice}
      {update.onPage ? (
        <EngineChangeNotice
          undo={!!update.undo}
          message={
            update.undo
              ? m(AVALON_ENGINE_MANAGE_COPY.automatic(name))
              : m(AVALON_ENGINE_MANAGE_COPY.newFor(name, lines.map((line) => m(line)).join(" ")))
          }
          busy={busy || !online || !may}
          review={update.undo ?? (() => void review(false))}
          dismiss={busy ? undefined : dismiss}
        />
      ) : (
        <ListSection>
          <ListActionRow
            label={m(AVALON_ENGINE_MANAGE_COPY.newerReady(name))}
            description={[
              ...lines.map((line) => m(line)),
              m(AVALON_ENGINE_MANAGE_COPY.newerDetail),
            ].join(" ")}
            detail={m(AVALON_ENGINE_MANAGE_COPY.newerReview)}
            disabled={governBlocked({ online, may, busy })}
            loading={busy}
            onPress={() => void review(false)}
          />
        </ListSection>
      )}
    </>
  );
}
