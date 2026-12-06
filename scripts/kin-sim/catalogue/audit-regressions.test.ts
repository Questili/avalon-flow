import { describe, expect, it } from "vite-plus/test";
import { readAliases, readCatalogue, resolveCover } from "./index.ts";

const entries = new Map(readCatalogue().map((entry) => [entry.id, entry]));
const ids = new Set(entries.keys());
const aliases = readAliases();
const resolve = (id: string) => resolveCover(id, ids, aliases);

describe("independent catalogue audit regressions", () => {
  it.each([
    "web.app-components.empty-providers-length-0-acp.one",
    "web.app-components.empty-providers-length-0-acp.huge",
    "web.browser-panel.variant-canvas-viewport-canvas-width-1-canvas-height-1-2",
    "web.chat-list-kin-sidebar.empty-agents-length-0.huge",
    "web.issues.variant-rightpanelref-null",
    "web.kin-chat.empty.one",
    "web.kin-chat.empty.huge",
    "web.kin-overlay-parts.dialog",
    "web.kin-settings-view-narrow.loading-section-null",
    "web.money-estimate.loading-allowed-first-undefined",
    "web.money.empty-empty.huge",
    "web.new-agent-button.loading-target-null",
    "web.one-list.variant-column-id-title",
    "web.pull-requests.many-item-kind-thread-item-replies-length-0",
    "web.pull-requests.empty-items-length-0.one",
    "web.settings-connections-bank-alert-addresses.empty-rows-length-0.one",
    "web.settings-environments.loading-pendingtailscaleservebaseurl",
    "web.settings-general.variant-lane-line-hidden-tokenid-title",
    "web.settings-providers.failed-result-tag-failure-isatomcommandinterrupted-result-2",
    "web.thread-composer.empty-props-count-0",
    "web.thread-details.loading-group-null",
    "web.thread-details.many-description-length-0",
    "web.thread-timeline.empty-2.huge",
    "web.thread-timeline.failed-summary-active-text-info-summary-failed-text-destruct",
    "web.thread-timeline.empty-nonemptyentries-length-0.one",
    "web.thread-view.failed-result-tag-failure-6",
    "web.thread-view.failed-result-tag-failure-2",
    "web.work-shared-parts-notices-load-failed.failed-failure-retry",
    "phone.money.outlook.outlook-failed-not-allowed",
    "phone.settings.appearance-hidden-coding",
    "phone.host.status-failed-not-allowed",
  ])("does not count %s as a visible state", (id) => {
    expect(resolve(id).status).toBe("excluded");
  });

  it.each([
    ["web.connection-page.loading-detail-null", "loading", /kin\.connections\.get/],
    ["web.ask-card-blocks.variant-href-null", "variant", /renders the label as text/],
    [
      "web.diff-panel.many-renderablepatch-toolcallpreview-toolcallpreview-content",
      "variant",
      /toolCallPreview/,
    ],
    ["web.new-task-dialog.popover", "popover", /^Open this overlay/],
    ["web.new-agent-button.role-canaddteammate", "role", /kin\.people\.createInvite/],
    ["web.project-page.pending-more", "pending", /busy/],
    ["web.project-page.variant-props-pagestale", "offline", /cached page/],
    ["web.receipts.pending-kin-work-copy-cancel-2", "pending", /kin\.work\.makeReceipt/],
    ["web.settings-check-ins.failed-asyncresult-isfailure-result", "failed", /kin\.checkIns\.list/],
    ["web.settings-check-ins.pending-2", "pending", /busy/],
    [
      "web.settings-connections-billing-senders.pending-kin-bill-senders-action",
      "pending",
      /props\.busy/,
    ],
    ["web.settings-connections-github.variant-row-pickable", "variant", /row\.pickable/],
    ["web.settings-connections-social-accounts.pending-6", "pending", /busy/],
    [
      "web.settings-diagnostics.failed-data-data-latestwarninganderrorlogs-length-0",
      "variant",
      /latestWarningAndErrorLogs/,
    ],
    [
      "web.settings-environments.loading-pendingwslchange-kind-enable",
      "pending:wsl-change",
      /Confirm the WSL backend change/,
    ],
    [
      "web.settings-environments.loading-needsaddress-through-null-address-trim",
      "variant",
      /needsAddress/,
    ],
    ["web.settings-sharing-access.first-run-needstailscalesetup-isdefault", "variant", /isDefault/],
    ["web.thread-view.failed-failure-null", "loading", /failure === null/],
    ["web.who-can-message.pending", "pending", /kin\.reach\.set|busy/],
    [
      "web.your-own-mailbox.failed-asyncresult-isfailure-result",
      "failed",
      /kin\.connections\.mine/,
    ],
    ["phone.host.status.mark-handled", "ready", /unresolved issue/],
    ["phone.docs.one", "one", /kin\.docs\.list/],
    ["phone.import.checked", "ready", /kin\.import\.check/],
    ["phone.watches.list-failed-offline", "failed:no-answer", /kin\.watches\.log/],
  ] as const)("corrects the outcome/cause of %s", (id, state, cause) => {
    const result = resolve(id);
    expect(result.status).not.toBe("unknown");
    expect(entries.get(result.id)?.state).toBe(state);
    expect(entries.get(result.id)?.cause).toMatch(cause);
  });

  it("merges the same action flag and doesn't add the removed duplicates to coverage", () => {
    const notNow = resolve("web.country-question-card.pending-kin-country-ask-notnow");
    expect(notNow.status).toBe("alias");
    expect(entries.get(notNow.id)?.cause).toMatch(/kin\.work\.answerCountryCard/);
    const busy = resolve("web.one-list.pending-9");
    expect(busy.status).toBe("alias");
    expect(entries.get(busy.id)?.state).toBe("pending");
  });
});

it.each([
  ["web.clients.role-can-owner", ["owner", "co-owner"]],
  ["web.project-page.sheet-kin-clients-history", ["owner", "co-owner"]],
  ["web.money.notice-kin-money-onlyowner", ["lead", "teammate"]],
] as const)("derives the server-backed role boundary for %s", (id, roleList) => {
  expect(entries.get(resolve(id).id)?.roles).toEqual(roleList);
});

it.each(["About", "Diagnostics", "Providers", "Usage"])(
  "catalogues shipped %s separately from T3 coding",
  (screen) => {
    const included = [...entries.values()].filter(
      (entry) => entry.screen === screen || entry.screen === `Settings › ${screen}`,
    );
    expect(
      included.some(
        (entry) => entry.product === "avalon-flow" && entry.builds?.includes("web-kin-only"),
      ),
    ).toBe(true);
  },
);

it("rejects the invented Money outlook read-conflict state", () => {
  expect(resolve("phone.money.outlook.outlook-failed-conflict").status).toBe("excluded");
});
