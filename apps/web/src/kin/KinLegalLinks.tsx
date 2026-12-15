import { useGT } from "gt-react";

// Always the hosted app, so every host shows the same current text.
export const KIN_PRIVACY_POLICY_URL = "https://app.avalonflow.app/privacy-policy";
export const KIN_TERMS_URL = "https://app.avalonflow.app/terms-of-service";

/** The privacy policy and terms, as small links: in Get help and on the join page. */
export function KinLegalLinks() {
  const gt = useGT();
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <a
        className="underline-offset-4 hover:underline"
        href={KIN_PRIVACY_POLICY_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Privacy policy`}
      </a>
      <a
        className="underline-offset-4 hover:underline"
        href={KIN_TERMS_URL}
        target="_blank"
        rel="noreferrer noopener"
      >
        {gt`Terms`}
      </a>
    </p>
  );
}
