import { expect, it } from "vite-plus/test";

import { kinSettingsShown } from "../../kin/kinNoCode";
import { kinSettingsPageHolding, kinSettingsSearchHidden } from "../../kin/kinSettingsSearch";
import { SPLIT_SETTINGS_PATHS as LAZY_SETTINGS_PATHS } from "../../kin/settingsScopeRouteSearch";
import {
  filterAvailableSettingsSearchItems,
  searchSettings,
  SPLIT_SETTINGS_PATHS,
} from "./settingsSearch";

it("loads settings redirects for exactly the paths that can move", () => {
  expect(LAZY_SETTINGS_PATHS).toEqual(SPLIT_SETTINGS_PATHS);
});

it("finds Kin's own Profile settings only where a host runs Kin", () => {
  const availability = {
    hasCloudPublicConfig: false,
    hasEnvironment: true,
    hasProviderSettingsEnvironment: true,
    canManageLocalBackend: false,
    isWslSettingsRowVisible: false,
    hasThreadAutoSettlement: false,
  };
  const first = (query: string, hasKinHost: boolean, kinSectionsOff: ReadonlyArray<string> = []) =>
    searchSettings(
      query,
      filterAvailableSettingsSearchItems({
        ...availability,
        isHidden: kinSettingsSearchHidden(
          { host: hasKinHost, dealsOn: !kinSectionsOff.includes("deals") },
          false,
        ),
      }),
    )[0];
  expect(first("quiet", true)).toMatchObject({
    id: "kin-quiet-hours",
    to: "/settings/kin-profile",
  });
  expect(first("working hours", true)?.id).toBe("kin-working-hours");
  expect(first("away", true)?.id).toBe("kin-away");
  expect(first("quiet", false)?.id).not.toBe("kin-quiet-hours");
  expect(first("legal name", true)?.id).toBe("company-details");
  expect(first("legal name", false)?.id).not.toBe("company-details");
  expect(first("bank alert address", true)).toMatchObject({
    id: "kin-bank-senders",
    to: "/settings/kin-connections",
  });
  expect(first("bank alert address", false)?.id).not.toBe("kin-bank-senders");
  // Mail rules and the sender lists live under What agents do with company mail on Connections.
  expect(first("mail rules", true)).toMatchObject({
    id: "kin-mail-rules",
    to: "/settings/kin-connections",
  });
  expect(first("mail rules", false)?.id).not.toBe("kin-mail-rules");
  expect(first("billing sender", true)).toMatchObject({
    id: "kin-bill-senders",
    to: "/settings/kin-connections",
  });
  expect(first("billing sender", false)?.id).not.toBe("kin-bill-senders");
  // Pipeline stages go with Prospects, and remain searchable by prospects, deals, or pipeline stages.
  expect(first("pipeline stages", true)?.id).toBe("kin-deals");
  expect(first("prospects", true)?.id).toBe("kin-deals");
  expect(first("deals", true)?.id).toBe("kin-deals");
  expect(first("deal stages", true)?.id).toBe("kin-deals");
  expect(first("pipeline stages", true, ["deals"])?.id).not.toBe("kin-deals");
  expect(first("deal stages", true, ["deals"])?.id).not.toBe("kin-deals");
  // The Kin web app hides General's thread notifications; the search finds Kin's own instead.
  const kinWeb = kinSettingsShown(
    filterAvailableSettingsSearchItems({
      ...availability,
      isHidden: kinSettingsSearchHidden({ host: true, dealsOn: true }, false),
    }),
    true,
  );
  const notifications = searchSettings("notifications", kinWeb)[0];
  expect(notifications).toMatchObject({ id: "kin-notifications", to: "/settings/kin-profile" });
  expect(kinSettingsPageHolding("profile", notifications!.targetId!)).toBe("notifications");
});
