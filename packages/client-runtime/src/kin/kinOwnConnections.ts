import type { KinOwnKeyConnection, KinPersonKeyConnection } from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";

/**
 * Settings → Connections, on web and phone: a service someone connected with a key of their own.
 * Only their own agents use it, in their own direct chat; the owner level sees that it exists and
 * may switch it off or remove it, never its key.
 */
export const KIN_OWN_CONNECTIONS_COPY = {
  title: msg("Your own connections"),
  none: msg(
    "Connect a service with a key of your own, such as your own analytics or a courier portal. Only your agents use it, and only in your own chat with them.",
  ),
  reads: msg(
    "Only your agents use these, and only in your own chat with them: never in a group or anyone else's chat. The owner and co-owners can see each one and switch it off or remove it, never its key.",
  ),
  add: msg("Add a connection"),
  addTitle: msg("Add a connection of your own"),
  keyNeeded: msg("Paste the key to connect. A connection of your own always has one."),
  yours: msg("Yours"),
  off: msg("Off"),
  replaceKey: msg("Replace key"),
  remove: msg("Remove"),
  removeDetail: msg(
    "Its key is deleted and your agents stop using it. Anything waiting on your Confirm from it closes unsent.",
  ),
  loadFailed: msg("Couldn't load your connections"),
  teammatesTitle: msg("Teammates' connections"),
  teammatesDetail: msg(
    "Services each person connected with a key of their own. Only their agents use one, in their own chat. You can switch one off or remove it; you never see or use its key.",
  ),
  theirsRemoveDetail: msg(
    "Its key is deleted and their agents stop using it. Anything waiting on their Confirm from it closes unsent.",
  ),
  switchOff: msg("Switch off"),
  cancel: msg("Cancel"),
  offByTeammate: msg("Off. Only its person can switch it back on."),
} as const;

/** "Use PostHog": the switch beside one's own connection. */
export const kinOwnConnectionUse = (label: string, resolve: M) => resolve(msg`Use ${{ label }}`);

export const kinOwnConnectionRemoveTitle = (label: string, resolve: M) =>
  resolve(msg`Remove ${{ label }}?`);

/** Whose it is and where it reaches, under a teammate's connection. */
export const kinTheirConnectionDetail = (
  connection: Pick<KinPersonKeyConnection, "host">,
  name: string,
  resolve: M,
) => resolve(msg`${{ name }}'s own, on ${{ host: connection.host }}`);

/** Where one's own connection reaches, under its name. */
export const kinOwnConnectionDetail = (connection: Pick<KinOwnKeyConnection, "host">, resolve: M) =>
  resolve(msg`Yours, on ${{ host: connection.host }}`);
