import { makeKinCompanyHooks } from "@t3tools/client-runtime/kin/react/kinCompanyHooks";

import { kinHookApp } from "./kinHookApp";
import { useKinOpenChat } from "./useKinOpenChat";

export type { KinPreviewFile } from "@t3tools/client-runtime/kin/react/kinCompanyHooks";

export const {
  useKinAskAgent,
  useKinCompanyProfile,
  useKinBillSenders,
  useKinHomeCurrency,
  useKinCountryNeeded,
  useKinCountryFirst,
  useKinCompanyCountry,
  useKinRecipes,
  useKinTemplatePreview,
} = makeKinCompanyHooks(kinHookApp, { useKinOpenChat });
