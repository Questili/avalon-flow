import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const rows: Array<{ readonly label: string; readonly value?: string; readonly target?: string }> =
  [];

vi.mock("../../settings/components/SettingsRow", () => ({
  SettingsRow: (props: {
    readonly label: string;
    readonly value?: string;
    readonly target?: string;
  }) => {
    rows.push(props);
    return null;
  },
}));
vi.mock("../../../i18n/I18nProvider", () => ({ useLanguagePreference: () => "de" }));
vi.mock("../../../i18n/locales", () => ({ SUPPORTED_LOCALES: ["en", "de"] }));

import { AVALON_ONLY_SHARED_ROUTES } from "../../../lib/avalonOnlyRoutes";
import { AvalonLanguageRow } from "./AvalonLanguageRow";

it("opens the phone's language picker from the company's Settings", () => {
  renderToStaticMarkup(<AvalonLanguageRow />);
  expect(rows).toEqual([
    expect.objectContaining({ label: "Language", value: "Deutsch", target: "SettingsLanguage" }),
  ]);
  // The company-only app registers only the shared pages it lists; a row to any other goes nowhere.
  expect(AVALON_ONLY_SHARED_ROUTES).toContain(rows[0]?.target);
});
