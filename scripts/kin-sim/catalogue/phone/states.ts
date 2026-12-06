import type { CatalogueEntry, Role } from "../../types.ts";

export const A: readonly Role[] = ["owner", "co-owner", "lead", "teammate"];
export const O: readonly Role[] = ["owner", "co-owner"];
export const OL: readonly Role[] = ["owner", "co-owner", "lead"];
export const OW: readonly Role[] = ["owner"];
export const LT: readonly Role[] = ["lead", "teammate"];
export const T: readonly Role[] = ["teammate"];
export const NT: readonly Role[] = ["co-owner", "lead", "teammate"];

const M = "apps/mobile/src/";
export const at = (file: string) => (line: number) => `${M}${file}:${line}`;

/**
 * screen(prefix, name, reach, roles, file) → add(stateKey, state, line, cause, extra?)
 * stateKey is the id tail; state is the SPEC state word.
 */
export function screen(
  out: CatalogueEntry[],
  prefix: string,
  name: string,
  reach: string,
  roles: readonly Role[],
  file: string,
) {
  const src = at(file);
  return (
    key: string,
    state: string,
    line: number | string,
    cause: string,
    extra: Partial<Pick<CatalogueEntry, "screen" | "reach" | "roles">> = {},
  ) => {
    out.push({
      id: `phone.${prefix}.${key}`,
      surface: "phone",
      screen: extra.screen ?? name,
      reach: extra.reach ?? reach,
      state,
      roles: extra.roles ?? roles,
      source: typeof line === "string" ? `${M}${line}` : src(line),
      cause,
    });
  };
}

/** The shared KinScreenState / KinInboxPage table, drawn by every screen built on it. */
type AddState = ReturnType<typeof screen>;

export function screenStateTable(
  add: AddState,
  _line: number | string,
  readCause: string,
  opts: { loadingLine?: number | string; ownerRoles?: readonly Role[] } = {},
) {
  const S = "features/chats/components/KinScreenState.tsx:";
  add(
    "loading",
    "loading",
    opts.loadingLine ?? `${S}106`,
    `${readCause} not yet answered (request in flight); host probe still searching`,
  );
  add(
    "loading-slow",
    "loading:slow",
    `${S}202`,
    `${readCause} unanswered for KIN_SLOW_LOAD_MS (~10 s): spinner gives way to "taking long" + Try again (sim: hang or delay > 10000 ms)`,
  );
  add(
    "offline",
    "offline",
    `${S}108`,
    `device offline / socket refused with nothing cached for ${readCause} (sim: offline ms)`,
  );
  add(
    "offline-reconnect-failed",
    "offline:reconnect-failed",
    `${S}246`,
    `offline, person tapped Reconnect and the connect attempt ended without connecting (sim: offline then drop)`,
  );
  add(
    "offline-reconnecting",
    "reconnecting",
    `${S}255`,
    `offline, Reconnect tapped, supervisor connecting ("Reconnecting…")`,
  );
  add(
    "no-host",
    "refused:no-host",
    `${S}120`,
    "no saved host / no Kin on the paired environment (host probe answers no host)",
    { roles: opts.ownerRoles ?? O },
  );
  add(
    "no-host-unreachable",
    "failed:host-unreachable",
    `${S}122`,
    "saved host never answered (host probe unreachable)",
    { roles: opts.ownerRoles ?? O },
  );
  add(
    "no-host-teammate",
    "refused:no-host",
    `${S}111`,
    "teammate phone (chatOnly shell) with no reachable host: KIN_TEAMMATE_NO_HOST",
    { roles: ["lead", "co-owner", "teammate"] as const },
  );
  add(
    "no-host-teammate-unreachable",
    "failed:host-unreachable",
    `${S}114`,
    "teammate phone, host unreachable: KIN_TEAMMATE_UNREACHABLE with Join again",
    { roles: ["co-owner", "lead", "teammate"] },
  );
  add(
    "unauthorized",
    "refused:unauthorized",
    `${S}141`,
    `${readCause} fails with EnvironmentAuthorizationError (owner device)`,
    { roles: O },
  );
  add(
    "unauthorized-teammate",
    "refused:access-ended",
    `${S}132`,
    `${readCause} fails with EnvironmentAuthorizationError on a teammate device: access ended copy + Join again`,
    { roles: NT },
  );
  add(
    "no-identity",
    "refused:no-identity",
    `${S}154`,
    "kin.orgs.list answers with no person for this session (noIdentity)",
    { roles: O },
  );
  add(
    "no-identity-teammate",
    "refused:no-identity",
    `${S}147`,
    'teammate session with no person on the team: "You\'re not on this team yet"',
    { roles: NT },
  );
  add(
    "failed",
    "failed:error",
    `${S}157`,
    `${readCause} fails with KinChatError / defect: ErrorBanner with the message + Retry`,
  );
  add(
    "stale-offline",
    "offline:stale",
    `${S}377`,
    `cached answer shown while offline: "Offline. Last updated <time>." notice + Reconnect (inbox.live false, offline true)`,
  );
  add(
    "stale-disconnected",
    "reconnecting:stale",
    `${S}377`,
    "cached answer shown while socket reconnecting (connected false, not offline): stale notice without Reconnect",
  );
  add(
    "stand-in",
    "held:stand-in",
    `${S}299`,
    "another computer's Kin stands in for the usual host (host.standInFor set): \"Showing X. Y can't be reached.\" line with Try again / Use this one",
  );
}

/**
 * KinLoadFailed / KinLoadFailedRow drawn for one read: kinFailure's seven kinds
 * (client-runtime kin/kinAnswers.ts:83). Retry shows only for offline and busy.
 */
export function loadFailedTable(
  add: AddState,
  key: string,
  line: number | string,
  method: string,
  opts: { what?: string; extra?: Parameters<AddState>[4] } = {},
) {
  const rows = [
    [
      "offline",
      "failed:no-answer",
      `${method} fails with a non-KinChatError (transport failure / defect / socket closed mid-request): "<title> Check your connection" + Retry`,
    ],
    [
      "busy",
      "failed:busy",
      `${method} fails with KinChatError reason "unavailable" or "disabled": busy text + Retry`,
    ],
    [
      "device-refused",
      "refused:device",
      `${method} fails with EnvironmentAuthorizationError: "This device isn't allowed to do that.", no Retry`,
    ],
    [
      "not-allowed",
      "refused:not-allowed",
      `${method} fails with KinChatError reason "not_allowed": host's words or "You can't do that here.", no Retry`,
    ],
    [
      "gone",
      "failed:not-found",
      `${method} fails with KinChatError reason "not_found": "That isn't there any more.", no Retry`,
    ],
    [
      "conflict",
      "failed:conflict",
      `${method} fails with KinChatError reason "conflict": changed-meanwhile text, no Retry`,
    ],
    [
      "invalid",
      "failed:invalid",
      `${method} fails with KinChatError of any other reason: host's words or "Check the details.", no Retry`,
    ],
  ] as const;
  for (const [k, state, cause] of rows)
    add(`${key}-failed-${k}`, state, line, cause, opts.extra ?? {});
}

/** KinGateView (components/KinWorkPieces.tsx:1055): the page's permission gate before its reads. */
export function gateTable(
  add: AddState,
  key: string,
  line: number | string,
  refusedRoles: readonly Role[],
  opts: { refusedCause?: string } = {},
) {
  const P = "features/chats/components/KinWorkPieces.tsx:";
  add(
    `${key}gate-loading`,
    "loading:gate",
    `${P}1066`,
    "kin.access.me (session grants) not yet answered: spinner",
  );
  add(
    `${key}gate-offline`,
    "offline",
    `${P}1064`,
    "permission unknown and host link offline: offline page copy",
  );
  add(
    `${key}gate-failed`,
    "failed:gate",
    `${P}1065`,
    'kin.access.me / session read failed by transport: "Couldn\'t load this page" + Retry',
  );
  add(
    `${key}gate-refused`,
    "refused:not-allowed",
    line,
    opts.refusedCause ?? "session lacks the scope this page needs: the page's own refusal copy",
    { roles: refusedRoles },
  );
}

/** KinMissingLink (components/KinWorkPieces.tsx:1082): a link that names no record, or a gone record. */
export function missingLinkTable(add: AddState, key: string, line: number | string, what: string) {
  add(
    `${key}bad-link`,
    "refused:bad-link",
    line,
    `deep link without a valid ${what} key / environment: names a place this viewer can open`,
  );
  add(
    `${key}gone`,
    "failed:not-found",
    line,
    `link with a valid ${what} key whose record is gone or hidden from this viewer (kinWorkGone)`,
  );
}
