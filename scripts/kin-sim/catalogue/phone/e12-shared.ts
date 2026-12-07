import type { CatalogueEntry } from "../../types.ts";
import { A, O, NT, screen } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const st = screen(
    out,
    "t3.settings",
    "Settings (root, Kin-only)",
    "Settings route; Kin-home shows Avalon Flow settings",
    A,
    "features/settings/SettingsRouteScreen.tsx",
  );
  st(
    "kin-override",
    "ready",
    44,
    "Kin is home: useKinSettingsOverride renders KinSettings in place of the coding settings",
  );
  st(
    "kin-rows-in-coding",
    "many",
    192,
    "coding app with a Kin host: Kin rows inside T3 settings (non-Kin-only build)",
    { roles: O, reach: "coding app Settings" },
  );
  const leave = screen(
    out,
    "settings.leaving",
    "Leaving a team",
    "Settings → This phone → Sign out",
    A,
    "features/chats/notifications/installKinNotifications.ts",
  );
  leave(
    "push-unconfirmed",
    "failed:push-unconfirmed",
    250,
    'kin.push.unregisterDevice could not be confirmed while leaving: "<team> may still notify this phone" alert',
  );

  const ap = screen(
    out,
    "t3.appearance",
    "Appearance (T3 page)",
    "Settings → Appearance",
    A,
    "features/settings/SettingsAppearanceRouteScreen.tsx",
  );
  ap(
    "ready",
    "ready",
    14,
    "theme list without the T3 Chat theme, T3 Code renamed Avalon Flow (kinOnlyThemeOptions)",
  );
  const ab = screen(
    out,
    "t3.about",
    "About",
    "Settings → This phone → About",
    A,
    "features/settings/SettingsAboutRouteScreen.tsx",
  );
  ab("ready", "ready", 126, "version and build, update status label");
  ab("kin-only-hidden-row", "refused:kin-only", 135, "Kin-only build: T3-only row hidden");
  ab("update-check", "ready:update", 151, "update check available: Check for updates");
  ab("update-failed", "failed:update", 79, 'over-the-air update fails: "Update failed" alert');
  const li = screen(
    out,
    "t3.licenses",
    "Open source licenses",
    "About → Licenses",
    A,
    "features/settings/SettingsOpenSourceLicensesRouteScreen.tsx",
  );
  li("list", "huge", 51, "every bundled package's license");
  li("one", "one", 122, "one license notice");
  screen(
    out,
    "t3.legal",
    "Legal",
    "About → Legal",
    A,
    "features/settings/SettingsLegalRouteScreen.tsx",
  )("ready", "ready", 5, "legal links");

  const CN = "features/connection/ConnectionsNewRouteScreen.tsx";
  const cn = screen(
    out,
    "connect",
    "Connect to your team (pairing)",
    "Welcome → Set up Avalon Flow for my team, or a no-host state → Connect",
    O,
    CN,
  );
  cn(
    "empty",
    "empty:first-run",
    216,
    "Kin-only copy (kinOnlyConnectCopy): scan or type host and code",
  );
  cn("from-link", "one", 87, "opened from a pairing link: host and code pre-filled");
  cn("typed", "ready", 268, "host and code typed");
  cn("connecting", "pending:connect", 224, "pairing in flight: Connect shows loading, disabled");
  cn("disabled", "disabled", 227, "nothing typed: Connect disabled");
  cn(
    "error",
    "failed:pairing",
    291,
    "pairing fails (bad code, unreachable host, refused): danger outline + error text",
  );
  cn("camera", "recording:camera", 344, "scan card with camera live");
  cn("camera-off", "ready", 378, "scan card before camera starts");
  cn("camera-denied", "refused:camera", 139, "camera permission denied: alert");
  cn(
    "scan-bad",
    "failed:invalid-link",
    170,
    "scanned code is not a pairing link: alert with the error",
  );
  cn("scan-join-link", "one:join-link", 158, "scanned a join link: opens Join your team instead", {
    roles: NT,
  });
  cn("linked", "one", 297, 'reconnecting a known environment: "Create a pairing code on …" footer');

  const AF = "features/files/AttachmentFileScreen.tsx";
  const af = screen(
    out,
    "attachment",
    "Attachment viewer",
    "Chat → tap a document attachment (ThreadAttachment)",
    A,
    AF,
  );
  af("table", "one:table", 119, "CSV / table file rendered as a table, toggle Source");
  af("source", "one:source", 131, "Source mode with word-wrap toggle");
  af("truncated", "huge", 148, "file larger than preview: Copy preview");
  af("sharing", "pending:share", 157, 'Save or share in flight: "Opening share sheet…"');
  af("native-viewer", "sheet:viewer", 166, "Open in file viewer (Quick Look / intent)");
  af("native-error", "failed:viewer", 101, "native viewer could not open the file: error");
  af("draft", "one:draft", 178, "attachment still in the draft: Remove from draft");

  const RE = screen(
    out,
    "render-error",
    "Something went wrong (render error)",
    "any screen that throws while drawing",
    A,
    "components/RenderErrorBoundary.tsx",
  );
  RE(
    "failed",
    "failed:render",
    81,
    "a component throws during render: failure view with details and Try again (reported via Observe)",
  );
  RE("failed-exit", "failed:render", 125, "render failure with an exit action (back to Home)");

  const CC = screen(
    out,
    "component-catalog",
    "UI components (developer)",
    "Settings → developer → UI components (dev builds)",
    O,
    "features/development/ComponentCatalogScreen.tsx",
  );
  CC("ready", "ready", 38, "component catalog incl. KinChatsCatalog fixtures");

  const NT_ = "features/chats/notifications/installKinNotifications.ts";
  const nt = screen(
    out,
    "notification",
    "Push notification (OS banner / lock screen)",
    "OS notification from the Kin host",
    A,
    NT_,
  );
  for (const [k, what] of [
    ["message", "a chat message"],
    ["approval", "kin.approval: Review"],
    ["choice", "a question with Answer 1 / Answer 2"],
    ["deferral", "come back later: Start now / Monday / Cancel"],
    ["coalesced", "several messages coalesced into one"],
  ] as const)
    nt(k, `notification:${k}`, 84, `kin.push payload for ${what} (kinPushPayload / kinCategories)`);
  nt(
    "action-refused",
    "refused:action",
    119,
    "a notification action the host refuses: kinRefusedActionAlert on open",
  );
  nt(
    "open-routes",
    "one:deep-link",
    355,
    "tapping a notification opens its route (chat, task, ask)",
  );
  nt(
    "cleared",
    "empty",
    "features/chats/notifications/kinBackgroundClear.ts:20",
    "background clear when read elsewhere (kinBackgroundClear)",
    { reach: "OS notification centre" },
  );

  const SH = screen(
    out,
    "share-in",
    "Share a file into Avalon Flow",
    "OS share sheet → Avalon Flow",
    A,
    "features/chats/kinSharedFileInbox.ts",
  );
  SH(
    "no-kin",
    "refused:no-host",
    72,
    "no host / no org when a file is shared: KIN_SHARED_FILE_NO_KIN alert",
  );
  SH("landing", "one", 78, "file shared with a host: landing screen pushed with the file");
}
