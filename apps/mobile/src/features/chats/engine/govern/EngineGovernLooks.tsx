import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { AVALON_LOOK_COPY } from "@t3tools/client-runtime/avalon/engine/prints";
import { useMessages } from "gt-react-native";
import { Fragment } from "react";

import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import { retryAvalonAccess } from "../../state/avalonClient";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { governBlocked } from "./governState";
import { useAvalonSpaceLooks } from "./useAvalonEngineGovern";

/** The pages this Space prints in a look of the company's own. Nothing when none ever had one. */
export function EngineGovernLooks(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly online: boolean;
}) {
  const m = useMessages();
  const { target, online } = props;
  const { pages, failed, refresh, may, busy, problem, setLook } = useAvalonSpaceLooks(
    target,
    props.space,
  );
  if (failed !== null)
    return (
      <ListSection title={m(AVALON_LOOK_COPY.title)}>
        <ListRowLayout
          label={m(
            online
              ? AVALON_ENGINE_MANAGE_COPY.loadFailed
              : AVALON_ENGINE_MANAGE_COPY.offlineOpensLater,
          )}
        />
        {online ? (
          <ListActionRow
            tone="accent"
            icon="arrow.clockwise"
            label={m(AVALON_RETRY)}
            onPress={() => {
              retryAvalonAccess(target.environmentId);
              refresh();
            }}
          />
        ) : null}
      </ListSection>
    );
  if (pages.length === 0) return null;
  return (
    <ListSection
      title={m(AVALON_LOOK_COPY.title)}
      {...(problem === null ? {} : { footer: problem })}
    >
      {pages.map(({ kind, label, on }) => (
        <Fragment key={kind}>
          <ListRowLayout
            label={label}
            description={m(on ? AVALON_LOOK_COPY.on : AVALON_LOOK_COPY.off)}
          />
          <ListActionRow
            tone="accent"
            icon={on ? "doc.text" : "arrow.uturn.backward"}
            label={m(on ? AVALON_LOOK_COPY.usePlain : AVALON_LOOK_COPY.bringBack)}
            disabled={governBlocked({ online, may, busy })}
            onPress={() => void setLook(kind, !on)}
          />
        </Fragment>
      ))}
    </ListSection>
  );
}
