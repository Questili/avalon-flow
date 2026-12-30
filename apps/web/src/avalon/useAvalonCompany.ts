import { makeAvalonCompanyHooks } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonOpenChat } from "./useAvalonOpenChat";

export type { AvalonPreviewFile } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";

export const {
  useAvalonAskAgent,
  useAvalonCompanyProfile,
  useAvalonCompanyFile,
  useAvalonCompanyHistory,
  useAvalonCompanyUndo,
  useAvalonCompanySave,
  useAvalonBillSenders,
  useAvalonHomeCurrency,
  useAvalonCountryNeeded,
  useAvalonCountryFirst,
  useAvalonCompanyCountry,
  useAvalonClosedDays,
  useAvalonRecipes,
  useAvalonTemplatePreview,
} = makeAvalonCompanyHooks(avalonHookApp, { useAvalonOpenChat });
