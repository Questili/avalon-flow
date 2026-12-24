import { makeAvalonCompanyHooks } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonOpenChat } from "./useAvalonOpenChat";

export type { AvalonPreviewFile } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";

export const {
  useAvalonAskAgent,
  useAvalonCompanyProfile,
  useAvalonBillSenders,
  useAvalonHomeCurrency,
  useAvalonCountryNeeded,
  useAvalonCountryFirst,
  useAvalonCompanyCountry,
  useAvalonRecipes,
  useAvalonTemplatePreview,
} = makeAvalonCompanyHooks(avalonHookApp, { useAvalonOpenChat });
