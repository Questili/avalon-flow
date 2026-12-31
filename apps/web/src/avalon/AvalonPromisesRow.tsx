import { AVALON_PROMISES, avalonPromisesLine } from "@t3tools/client-runtime/avalon/avalonPromises";
import { useNavigate } from "@tanstack/react-router";
import { useLocale, useMessages } from "gt-react";

import { useSearchableSetting } from "../components/settings/settingsSearch";
import { useAvalonEnginePage } from "./engine/engineHost";
import { AvalonSettingsRow } from "./settings/AvalonSettingsLayout";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Settings → Company → Promises and dates: how many are open, and the way in. */
export function AvalonPromisesRow(props: AvalonWorkTarget) {
  const m = useMessages();
  const locale = useLocale();
  const navigate = useNavigate();
  const searchableSetting = useSearchableSetting();
  const page = useAvalonEnginePage(props, { space: AVALON_PROMISES.space });
  // An older host has no such list.
  if (page._tag !== "ready") return null;
  return (
    <AvalonSettingsRow
      title={m(AVALON_PROMISES.title)}
      detail={m(avalonPromisesLine(page.value, locale))}
      wrap
      searchId={searchableSetting("avalon-promises").id}
      onOpen={() =>
        void navigate({
          to: "/avalon/$environmentId/$orgId/engine/$space",
          params: {
            environmentId: props.environmentId,
            orgId: props.orgId,
            space: AVALON_PROMISES.space,
          },
        })
      }
    />
  );
}
