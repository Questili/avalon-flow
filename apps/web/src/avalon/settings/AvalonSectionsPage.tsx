import { useMessages } from "gt-react";
import { AVALON_SECTIONS_PAGE } from "@t3tools/client-runtime/avalon/avalonShell";

import { AvalonGuideLink } from "../AvalonGuideLink";
import { avalonNewLeadTarget } from "../AvalonNewLeadButton";
import { useAvalonHost } from "../useAvalonHost";
import { AvalonSectionsSettings } from "./AvalonSectionSwitch";
import { AvalonSettingsPage } from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Settings › Sections: which parts of Avalon the company uses, and Clients' own name. Settings passes
 * its company, kept while the host is offline; the old address finds the connected one.
 */
export function AvalonSectionsPage(props: { readonly target?: AvalonSettingsTarget }) {
  const m = useMessages();
  const connected = avalonNewLeadTarget(useAvalonHost());
  const target = props.target ?? connected;
  return target === null ? null : (
    <AvalonSettingsPage
      purpose={
        <>
          <span>{m(AVALON_SECTIONS_PAGE.intro)}</span> <AvalonGuideLink context="spaces" />
        </>
      }
    >
      <AvalonSectionsSettings {...target} />
    </AvalonSettingsPage>
  );
}
