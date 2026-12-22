import { AvalonDealStagesSettings } from "../AvalonDealsSetting";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Settings → Deals. */
export function AvalonDealsPage(props: AvalonSettingsTarget) {
  return <AvalonDealStagesSettings {...props} />;
}
