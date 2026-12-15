import { useGT } from "gt-react";

import { KIN_TOUCH_HIT } from "./kinTouchHit";

// Always the hosted app, so every host shows the same current text.
const KIN_PRIVACY_POLICY_URL = "https://app.avalonflow.app/privacy-policy";
const KIN_TERMS_URL = "https://app.avalonflow.app/terms-of-service";

/** The privacy policy and terms, as small links: in Get help and on the join page. */
export function KinLegalLinks() {
  const gt = useGT();
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground pointer-coarse:py-2.5">
      <a
        className={`${KIN_TOUCH_HIT} underline-offset-4 hover:underline`}
        href={KIN_PRIVACY_POLICY_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Privacy policy`}
      </a>
      <a
        className={`${KIN_TOUCH_HIT} underline-offset-4 hover:underline`}
        href={KIN_TERMS_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Terms`}
      </a>
    </p>
  );
}
