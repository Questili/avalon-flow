import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";

/**
 * The native bars still know Files by the name Docs had ("docs", with its icon), so the installed
 * app draws it without a new build; the title names it Files.
 */
export const kinDockNativeTitles = (titles: Readonly<Record<string, string>> | undefined) => ({
  docs: KIN_WORK_HOME.places.files,
  ...titles,
});
