import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import { useGT } from "gt-react-native";

import { useLanguagePreference } from "../../../i18n/I18nProvider";
import { SUPPORTED_LOCALES } from "../../../i18n/locales";
import { SettingsRow } from "../../settings/components/SettingsRow";

/** The phone's language, on the page and in the words the coding app's General uses. */
export function AvalonLanguageRow() {
  const gt = useGT();
  const language = useLanguagePreference();
  return (
    <SettingsRow
      labelWholeWords
      icon="globe"
      label={gt`Language`}
      value={
        SUPPORTED_LOCALES.includes(language) ? nativeLanguageName(language) : gt`System default`
      }
      target="SettingsLanguage"
    />
  );
}
