import { AvalonProfileBody } from "../AvalonProfileSheet";
import { useAvalonMe } from "../useAvalonMe";
import {
  AvalonSettingsLoading,
  AvalonSettingsPage,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Settings → Profile: who you are to your team and its agents. */
export function AvalonProfilePage(props: AvalonSettingsTarget) {
  const me = useAvalonMe(props.environmentId, props.orgId);
  return (
    <AvalonSettingsPage>
      {me === null ? (
        <AvalonSettingsSection>
          <AvalonSettingsLoading rows={6} />
        </AvalonSettingsSection>
      ) : (
        <AvalonProfileBody {...props} personId={me} />
      )}
    </AvalonSettingsPage>
  );
}
