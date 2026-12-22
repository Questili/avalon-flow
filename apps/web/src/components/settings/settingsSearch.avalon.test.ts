import { expect, it } from "vite-plus/test";

import { avalonSettingsShown } from "../../avalon/avalonNoCode";
import {
  avalonSettingsPageHolding,
  avalonSettingsSearchHidden,
} from "../../avalon/avalonSettingsSearch";
import { SPLIT_SETTINGS_PATHS as LAZY_SETTINGS_PATHS } from "../../avalon/settingsScopeRouteSearch";
import {
  filterAvailableSettingsSearchItems,
  searchSettings,
  SPLIT_SETTINGS_PATHS,
} from "./settingsSearch";

it("loads settings redirects for exactly the paths that can move", () => {
  expect(LAZY_SETTINGS_PATHS).toEqual(SPLIT_SETTINGS_PATHS);
});

it("finds Avalon's own Profile settings only where a host runs Avalon", () => {
  const availability = {
    hasCloudPublicConfig: false,
    hasEnvironment: true,
    hasProviderSettingsEnvironment: true,
    canManageLocalBackend: false,
    isWslSettingsRowVisible: false,
    hasThreadAutoSettlement: false,
  };
  const first = (
    query: string,
    hasAvalonHost: boolean,
    avalonSectionsOff: ReadonlyArray<string> = [],
  ) =>
    searchSettings(
      query,
      filterAvailableSettingsSearchItems({
        ...availability,
        isHidden: avalonSettingsSearchHidden(
          { host: hasAvalonHost, dealsOn: !avalonSectionsOff.includes("deals") },
          false,
        ),
      }),
    )[0];
  expect(first("quiet", true)).toMatchObject({
    id: "avalon-quiet-hours",
    to: "/settings/avalon-profile",
  });
  expect(first("working hours", true)?.id).toBe("avalon-working-hours");
  expect(first("away", true)?.id).toBe("avalon-away");
  expect(first("quiet", false)?.id).not.toBe("avalon-quiet-hours");
  expect(first("legal name", true)?.id).toBe("company-details");
  expect(first("legal name", false)?.id).not.toBe("company-details");
  expect(first("bank alert address", true)).toMatchObject({
    id: "avalon-bank-senders",
    to: "/settings/avalon-connections",
  });
  expect(first("bank alert address", false)?.id).not.toBe("avalon-bank-senders");
  // Mail rules and the sender lists live under What agents do with company mail on Connections.
  expect(first("mail rules", true)).toMatchObject({
    id: "avalon-mail-rules",
    to: "/settings/avalon-connections",
  });
  expect(first("mail rules", false)?.id).not.toBe("avalon-mail-rules");
  expect(first("billing sender", true)).toMatchObject({
    id: "avalon-bill-senders",
    to: "/settings/avalon-connections",
  });
  expect(first("billing sender", false)?.id).not.toBe("avalon-bill-senders");
  // Pipeline stages go with Prospects, and remain searchable by prospects, deals, or pipeline stages.
  expect(first("pipeline stages", true)?.id).toBe("avalon-deals");
  expect(first("prospects", true)?.id).toBe("avalon-deals");
  expect(first("deals", true)?.id).toBe("avalon-deals");
  expect(first("deal stages", true)?.id).toBe("avalon-deals");
  expect(first("pipeline stages", true, ["deals"])?.id).not.toBe("avalon-deals");
  expect(first("deal stages", true, ["deals"])?.id).not.toBe("avalon-deals");
  // The Avalon web app hides General's thread notifications; the search finds Avalon's own instead.
  const avalonWeb = avalonSettingsShown(
    filterAvailableSettingsSearchItems({
      ...availability,
      isHidden: avalonSettingsSearchHidden({ host: true, dealsOn: true }, false),
    }),
    true,
  );
  const notifications = searchSettings("notifications", avalonWeb)[0];
  expect(notifications).toMatchObject({
    id: "avalon-notifications",
    to: "/settings/avalon-profile",
  });
  expect(avalonSettingsPageHolding("profile", notifications!.targetId!)).toBe("notifications");
});
