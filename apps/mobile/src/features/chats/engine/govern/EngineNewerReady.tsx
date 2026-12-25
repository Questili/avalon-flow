import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useMessages } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListSection } from "../../../../components/ui/ListSection";
import { avalonHaptics } from "../../avalonHaptics";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { GovernNotice } from "./EngineGovernParts";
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
  const m = useMessages();
  const { name, may, busy, problem, clear, take } = useAvalonEngineNewer(target, space);
  const openChange = useOpenEngineChange(target);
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
      return props.onProblem();
    }
    openChange(space, done);
  };
  const notice = <GovernNotice online may problem={problem} onDismiss={clear} />;
  if (name === undefined) return notice;
  return (
    <>
      {notice}
      <ListSection>
        <ListActionRow
          label={m(AVALON_ENGINE_MANAGE_COPY.newerReady(name))}
          description={m(AVALON_ENGINE_MANAGE_COPY.newerDetail)}
          detail={m(AVALON_ENGINE_MANAGE_COPY.newerReview)}
          disabled={governBlocked({ online, may, busy })}
          loading={busy}
          onPress={() => void review(false)}
        />
      </ListSection>
    </>
  );
}
