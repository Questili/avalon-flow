import type { AuthClientMetadata } from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";

const KIND = {
  browser: msg("Browser"),
  app: msg("Desktop app"),
  desktop: msg("Computer"),
  mobile: msg("Phone"),
  tablet: msg("Tablet"),
  bot: msg("App"),
} as const;

/**
 * What kind of client a session is, in the words a person picks a session to revoke by. A web
 * page on a computer reports the computer's form factor ("desktop"), so a known browser that is
 * not the desktop app's own shell is called a browser.
 */
export function kinClientKindLabel(
  client: Pick<AuthClientMetadata, "deviceType" | "browser">,
  resolve: MessageResolver = m,
): string | null {
  if (client.browser === "Electron") return resolve(KIND.app);
  if (client.browser !== undefined && client.deviceType !== "bot") return resolve(KIND.browser);
  return client.deviceType === "unknown" ? null : resolve(KIND[client.deviceType]);
}
