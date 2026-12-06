import { held, settings, skeleton, tap } from "./fixtures.ts";

export default settings({
  name: "mail-rules-removed-loading",
  title: "Mail rules: removed list still loading",
  page: "connections&at=kin-mail-rules",
  covers: [
    "web.mail-rules.loading-block-tag-loading-2",
    "phone.mail-rules.section.removed-loading",
  ],
  rules: [
    {
      ...held("kin.mailRules.list"),
      match: { method: "kin.mailRules.list", payloadContains: { removed: true } },
    },
  ],
  steps: [tap("Show removed rules"), skeleton("Removed")],
  phone: "Settings → Mail rules → Show removed rules",
});
