import type { SimScenario } from "../../types.ts";
import {
  as,
  at,
  button,
  css,
  defect,
  fail,
  hang,
  hostRoute,
  older,
  phoneHost,
  replace,
  scenario,
  tap,
  wait,
} from "./fixtures.ts";

const status = "kin.host.status";
const statusList = "kin.host.statusList";
const handled = "kin.host.restartHandled";
const free = "kin.host.freeSpace";
const open = { web: hostRoute, phone: phoneHost };
const rows = (ids: ReadonlyArray<string>) =>
  ids.map((id) => `web.avalon-flow-s-computer-status.${id}`);
const page = (ids: ReadonlyArray<string>) =>
  ids.map((id) => `web.settings-avalon-flow-s-computer.${id}`);
const ok = {
  area: "memory_online",
  state: "ok",
  since: at,
  checkedAt: at,
  sentence: "The studio's online memory copy is current.",
  action: null,
};
const restart = {
  ...ok,
  area: "last_restart",
  state: "needs_attention",
  sentence: "Two studio checks were skipped while Avalon Flow restarted.",
  action: "Open the affected chat to try the work again.",
  episode: "studio-restart-1",
};
const connection = {
  ...ok,
  area: "connections",
  state: "failing",
  sentence: "The studio mailbox needs signing in again.",
  action: "Sign the mailbox in from Connections.",
};
const disk = {
  ...ok,
  area: "disk_space",
  state: "needs_attention",
  sentence: "Only a little space remains on the studio disk.",
  action: "Clear temporary files.",
};

export const hostStatus = {
  host: true,
  space: {
    freeBytes: 900_000_000,
    totalBytes: 24_000_000_000,
    level: "low",
    usage: {
      temporary: 500_000_000,
      builds: 600_000_000,
      backups: 800_000_000,
      data: 2_100_000_000,
      measuredAt: at,
    },
  },
  backup: { configured: true, lastGoodAt: null, lastTriedAt: at, failed: null },
  agents: { running: 1, held: 2, troubles: [] },
  version: "26.12.6-sim",
  startedAt: at,
};

const healthyHost = replace(status, {
  ...hostStatus,
  host: false,
  space: { ...hostStatus.space, freeBytes: 17_400_000_000, level: "ok" },
  backup: null,
  agents: { running: 0, held: 0, troubles: [] },
});

const host = (
  name: string,
  title: string,
  covers: string[],
  options: Parameters<typeof scenario>[4],
) => {
  const rules = options?.rules ?? [];
  const expected = rules.find(
    (rule) => rule.match.method === status || rule.match.method === statusList,
  );
  return scenario(`host-${name}`, title, covers, open, {
    ...options,
    rules: [
      ...rules,
      ...(rules.some((rule) => rule.match.method === status) ? [] : [healthyHost]),
      ...(rules.some((rule) => rule.match.method === statusList)
        ? []
        : [replace(statusList, [ok])]),
    ],
    ...(expected ? { expectedRules: rules.map(({ id }) => id) } : {}),
  });
};
const onlyPhone = (name: string, title: string, cover: string, rule: ReturnType<typeof fail>) =>
  scenario(`host-${name}`, title, [cover], { phone: phoneHost }, { rules: [rule] });

export const hosts = {
  statusEmpty: host(
    "status-empty",
    "The computer has reported no status",
    rows(["empty-view-rows-length-0"]),
    {
      rules: [replace(statusList, [])],
      expect: "Avalon Flow hasn't reported any status yet.",
    },
  ),
  statusHealthy: host(
    "status-healthy",
    "All computer checks are fine",
    ["phone.host.status.healthy"],
    {
      rules: [replace(statusList, [ok])],
      expect: css('[role="status"]:has-text("Everything is working.")'),
    },
  ),
  statusOne: host(
    "status-one",
    "A restart needs attention",
    [
      ...rows([
        "empty-view-rows-length-0.one",
        "variant-row-control-mark-handled",
        "variant-row-control-mark-handled-2",
      ]),
      "phone.host.status.trouble",
      "phone.host.status.row-mark-handled",
    ],
    {
      rules: [replace(statusList, [restart])],
      expect: button("Mark as handled"),
    },
  ),
  statusMixed: host(
    "status-mixed",
    "Failing, attention, and healthy areas appear together",
    rows(["variant-row-state-ok", "offline-row-control-null-row-control-open-connections"]),
    {
      rules: [replace(statusList, [ok, restart, connection])],
      expect: button("Open Connections"),
    },
  ),
  statusOlder: host(
    "status-older",
    "An older computer does not have the status list call",
    rows(["failed-asyncresult-isfailure-result", "failed-failure-retry"]),
    {
      rules: [older(statusList)],
      expect:
        "Couldn't read the status of Avalon Flow's computer. Check your connection to the server and try again.",
    },
  ),
  statusDenied: host(
    "status-refused",
    "The computer refuses to share its status",
    rows(["failed-asyncresult-isfailure-result"]),
    {
      rules: [fail(statusList, "not_allowed", "Only the owner can read that.")],
      expect: "Only the owner or a co-owner can see this status.",
    },
  ),
  statusDisconnected: host(
    "status-reconnecting",
    "The last computer status stays visible while reconnecting",
    ["phone.host.status.disconnected"],
    {
      rules: [replace(statusList, [restart])],
      steps: [wait(button("Mark as handled")), tap("sim=offline")],
      expect: "Reconnecting. These are from before the connection dropped.",
    },
  ),
  statusPending: host(
    "mark-pending",
    "Marking a restart as handled",
    ["phone.host.status.mark-handled"],
    {
      rules: [replace(statusList, [restart]), hang(handled)],
      steps: [tap(button("Mark as handled"))],
      expect: button("Marking…"),
    },
  ),
  statusActionFailed: host(
    "mark-failed",
    "Mark as handled could not save the restart",
    rows(["failed-asyncresult-isfailure-answer-squashatomcommandfailure"]),
    {
      rules: [
        replace(statusList, [restart]),
        fail(handled, "invalid_state", "That restart could not be marked."),
      ],
      steps: [tap(button("Mark as handled"))],
      expect: "That restart could not be marked.",
    },
  ),
  statusActionOlder: host(
    "mark-older",
    "An older computer cannot mark a restart as handled",
    rows(["older-server"]),
    {
      rules: [replace(statusList, [restart]), older(handled)],
      steps: [tap(button("Mark as handled"))],
      expect: "Avalon Flow couldn't do that. Check your connection to the server and try again.",
    },
  ),
  pageFailed: host(
    "page-failed",
    "The computer details cannot be read",
    page(["failed-asyncresult-isfailure-result"]),
    {
      rules: [defect(status)],
      expect: "Couldn't load how Avalon Flow's computer is doing.",
    },
  ),
  pageOlder: host("page-older", "An older computer cannot report its details", [], {
    rules: [older(status)],
    expect: "Couldn't load how Avalon Flow's computer is doing.",
  }),
  pageLoading: host(
    "page-loading",
    "The computer details are still loading",
    ["phone.host.loading"],
    {
      rules: [hang(status), replace(statusList, [])],
      expect: css('[role="status"][aria-busy="true"]'),
    },
  ),
  pageNoSpace: host(
    "page-no-space-reading",
    "The computer cannot read the disk",
    page(["loading-view-space-null"]),
    {
      rules: [replace(status, { ...hostStatus, space: null })],
      expect: "Avalon Flow couldn't read how much space is left.",
    },
  ),
  pageSpaceMeasuring: host(
    "page-measuring",
    "Disk size is known while usage is being measured",
    page(["empty-space-parts-length-0"]),
    {
      rules: [replace(status, { ...hostStatus, space: { ...hostStatus.space, usage: null } })],
      expect: "Avalon Flow is still measuring what uses the space.",
    },
  ),
  pageSpace: host(
    "page-space",
    "Low disk space with a three-part usage breakdown",
    page(["variant-view-canfreespace"]),
    {
      rules: [replace(status, hostStatus)],
      expect: "Temporary files",
    },
  ),
  pageBackup: host(
    "page-backup",
    "Backups are configured without a successful run yet",
    page(["variant-view-backup-canbackup"]),
    {
      rules: [replace(status, hostStatus)],
      expect: button("Back up now"),
    },
  ),
  pageRetry: host(
    "page-agents-waiting",
    "The owner can retry held agent work",
    page(["variant-view-canretry"]),
    {
      rules: [replace(status, hostStatus), replace(statusList, [])],
      expect: "2 things waiting to run",
    },
  ),
  pageFreePending: host("free-space-pending", "Free up space is still running", page(["pending"]), {
    rules: [replace(status, hostStatus), replace(statusList, []), hang(free)],
    steps: [tap(button("Free up space now"))],
    expect: button("Clearing…"),
  }),
  statusFreePending: host(
    "status-free-space-pending",
    "The Status row is clearing temporary files",
    rows(["pending"]),
    {
      rules: [replace(status, hostStatus), replace(statusList, [disk]), hang(free)],
      steps: [tap(button("Free up space now"))],
      expect: button("Clearing…"),
    },
  ),
  pageFreeFailed: host(
    "free-space-failed",
    "Free up space failed",
    page(["failed-asyncresult-isfailure-result-squashatomcommandfailure"]),
    {
      rules: [
        replace(status, hostStatus),
        replace(statusList, []),
        fail(free, "invalid_state", "Temporary files could not be cleared."),
      ],
      steps: [tap(button("Free up space now"))],
      expect: "Temporary files could not be cleared.",
    },
  ),
  pageFreeOlder: host(
    "free-space-older",
    "An older computer cannot run Free up space",
    page(["older-server", "older-server-2"]),
    {
      rules: [replace(status, hostStatus), replace(statusList, []), older(free)],
      steps: [tap(button("Free up space now")), wait(button("Free up space now"))],
      expect: "Avalon Flow couldn't do that. Check your connection to the server and try again.",
    },
  ),
  gateRefused: scenario(
    "host-gate-refused",
    "People outside the owner level cannot open the computer page",
    ["phone.host.gate-refused"],
    { phone: phoneHost },
  ),
  unreadable: scenario(
    "host-no-host",
    "The mobile computer link is invalid",
    ["phone.host.unreadable"],
    { phone: "kin/%20/:orgId/host" },
  ),
  listFailed: scenario(
    "host-phone-status-list-failed",
    "The mobile Status list failed with retry",
    ["phone.host.status.failed-retry", "phone.host.status-failed-offline"],
    { phone: phoneHost },
    { rules: [defect(statusList)] },
  ),
  busy: onlyPhone(
    "phone-busy",
    "The computer reports it is busy",
    "phone.host.status-failed-busy",
    fail(statusList, "unavailable", "The computer is busy."),
  ),
  device: onlyPhone(
    "phone-device-refused",
    "The device is refused the computer status",
    "phone.host.status-failed-device-refused",
    fail(statusList, "device", "This device was refused."),
  ),
  refused: onlyPhone(
    "phone-not-allowed",
    "The computer refuses the status read",
    "phone.host.status-failed-not-allowed",
    fail(statusList, "not_allowed", "This computer's details aren't shared."),
  ),
  gone: onlyPhone(
    "phone-gone",
    "The computer details are gone",
    "phone.host.status-failed-gone",
    fail(statusList, "not_found", "That status is gone."),
  ),
  conflict: onlyPhone(
    "phone-conflict",
    "The computer details changed in the meantime",
    "phone.host.status-failed-conflict",
    fail(statusList, "conflict", "The status changed."),
  ),
  invalid: onlyPhone(
    "phone-invalid",
    "The computer cannot read invalid details",
    "phone.host.status-failed-invalid",
    fail(statusList, "invalid_state", "The computer returned an invalid status."),
  ),
} satisfies Record<string, SimScenario>;

export const hostAs = (name: keyof typeof hosts, person: SimScenario["as"]) =>
  as(hosts[name], person);
