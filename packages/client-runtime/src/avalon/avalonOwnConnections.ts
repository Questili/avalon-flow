import type {
  AvalonOwnKeyConnection,
  AvalonPersonKeyConnection,
} from "@t3tools/contracts/avalonConnections";
import { msg, type M } from "gt-i18n";

/**
 * Settings → Connections, on web and phone: a service someone connected as their own. Only their
 * own agents use it, in their own direct chat; the owner level sees that it exists and may remove
 * it, never use it or read its key.
 */
export const AVALON_OWN_CONNECTIONS_COPY = {
  title: msg("Your own connections"),
  none: msg(
    "Connect a service of your own, such as your own analytics or a courier portal. Only your agents use it, and only in your own chat with them.",
  ),
  reads: msg(
    "Only your agents use these, and only in your own chat with them: never in a group or anyone else's chat. Owners can see each one and remove it, never its key.",
  ),
  add: msg("Add a connection"),
  addTitle: msg("Add a connection of your own"),
  yours: msg("Yours"),
  replaceKey: msg("Replace key"),
  remove: msg("Remove"),
  removeDetail: msg(
    "Its key is deleted and your agents stop using it. Anything waiting on your Confirm from it closes unsent.",
  ),
  loadFailed: msg("Couldn't load your connections"),
  addFailed: msg("Couldn't add this connection."),
  replaceKeyFailed: msg("Couldn't replace the key."),
  removeFailed: msg("Couldn't remove this connection."),
  teammatesTitle: msg("Teammates' connections"),
  teammatesDetail: msg(
    "Services each person connected as their own. Only their agents use one, in their own chat. You can remove one; you never see or use its key.",
  ),
  theirsRemoveDetail: msg(
    "Its key is deleted and their agents stop using it. Anything waiting on their Confirm from it closes unsent.",
  ),
  cancel: msg("Cancel"),
} as const;

export const avalonOwnConnectionRemoveTitle = (label: string, resolve: M) =>
  resolve(msg`Remove ${{ label }}?`);

/** Whose it is and where it reaches, under a teammate's connection. */
export const avalonTheirConnectionDetail = (
  connection: Pick<AvalonPersonKeyConnection, "host">,
  name: string,
  resolve: M,
) => resolve(msg`${{ name }}'s own, on ${{ host: connection.host }}`);

/** Where one's own connection reaches, under its name. */
export const avalonOwnConnectionDetail = (
  connection: Pick<AvalonOwnKeyConnection, "host">,
  resolve: M,
) => resolve(msg`Yours, on ${{ host: connection.host }}`);
