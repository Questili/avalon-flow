import { useGT } from "gt-react";

import { AVALON_TOUCH_HIT } from "./avalonTouchHit";

// Always the hosted app, so every host shows the same current text.
const AVALON_PRIVACY_POLICY_URL = "https://app.avalonflow.app/privacy-policy";
const AVALON_TERMS_URL = "https://app.avalonflow.app/terms-of-service";

/** The privacy policy and terms, as small links: in Get help and on the join page. */
export function AvalonLegalLinks() {
  const gt = useGT();
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground pointer-coarse:py-2.5">
      <a
        className={`${AVALON_TOUCH_HIT} underline-offset-4 hover:underline`}
        href={AVALON_PRIVACY_POLICY_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Privacy policy`}
      </a>
      <a
        className={`${AVALON_TOUCH_HIT} underline-offset-4 hover:underline`}
        href={AVALON_TERMS_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Terms`}
      </a>
    </p>
  );
}
