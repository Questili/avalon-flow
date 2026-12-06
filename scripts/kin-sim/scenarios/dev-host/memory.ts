import { chatHintRules, chiefChat } from "./chat-fixture.ts";
import type { SimScenario } from "../../types.ts";
import {
  as,
  at,
  button,
  css,
  defect,
  fail,
  hang,
  memoryRoute,
  phoneMemory,
  replace,
  role,
  scenario,
  tap,
  type,
} from "./fixtures.ts";

const list = "kin.memory.list";
const restore = "kin.memory.restore";
const team = "kin.memory.setTeamMemory";
const visibility = "kin.memory.setVisibility";
const title = "Keep the studio swatches in the blue drawer";
const teamLabel = "Use team memory in teammates' chats";
const searchLabel = "Search what they remember";
const open = { web: memoryRoute, phone: phoneMemory };

const item = (index: number, state: "team" | "only_owner" | "suggested" = "only_owner") => ({
  itemId: `swatch-${index}`,
  kind: "decision",
  title: index === 1 ? title : `Studio sample ${index}`,
  preview: "Keep paper samples away from direct sunlight so the colours stay stable.",
  visibility: state,
  from: null,
  version: `revision-${index}`,
  provenance: {
    saidBy: "Ambermill Studio",
    trust: "owner",
    recordedAt: at,
    saidAt: at,
    quote: "Let's put the studio swatches in the blue drawer.",
  },
});
const forgotten = (count: number) =>
  replace(
    list,
    { items: Array.from({ length: count }, (_, index) => item(index + 1)) },
    { forgotten: true },
  );
const items = (
  entries: ReadonlyArray<
    ReturnType<typeof item> & {
      readonly provenance: ReturnType<typeof item>["provenance"] & {
        readonly message?: { readonly chatId: string; readonly messageId: string };
      };
    }
  >,
  teamMemory = true,
) => replace(list, { items: entries, teamMemory });
const rows = (ids: ReadonlyArray<string>) => ids.map((id) => `web.memory.${id}`);
const memory = (
  name: string,
  title: string,
  covers: string[],
  options: Parameters<typeof scenario>[4],
) => scenario(`memory-${name}`, title, covers, open, options);
const onlyPhone = (name: string, title: string, cover: string, rule: ReturnType<typeof fail>) =>
  scenario(`memory-${name}`, title, [cover], { phone: phoneMemory }, { rules: [rule] });
const openItem = tap(button(`Open memory: ${title}`));

export const memories = {
  loading: memory("loading", "Memory is waiting for the first read", ["phone.memory.loading"], {
    rules: [hang(list)],
    expect: css('[role="status"][aria-busy="true"]'),
  }),
  failed: memory(
    "failed",
    "The remembered items cannot load",
    [...rows(["failed-asyncresult-isfailure-result"]), "phone.memory.list-failed-offline"],
    {
      rules: [defect(list)],
      expect: "Couldn't load what your agents remember.",
    },
  ),
  empty: memory(
    "empty",
    "Nothing is remembered or forgotten",
    [
      ...rows(["empty-groups-length-0", "empty-items-null-items-length-0"]),
      "phone.memory.empty",
      "phone.memory.empty-team-switch",
      "phone.memory.empty-forgotten",
    ],
    {
      rules: [forgotten(0), items([])],
      expect: "What your agents learn while working with you shows up here.",
    },
  ),
  one: memory("one", "One private memory", rows(["empty-groups-length-0.one"]), {
    rules: [forgotten(0), items([item(1)])],
    expect: title,
  }),
  huge: memory(
    "huge",
    "A large memory library can be expanded",
    [...rows(["empty-groups-length-0.huge"]), "phone.memory.huge"],
    {
      rules: [forgotten(0), items(Array.from({ length: 240 }, (_, index) => item(index + 1)))],
      expect: button("Show all 240"),
    },
  ),
  mixed: memory(
    "mixed",
    "Private, shared, and suggested memories have separate sections",
    [
      ...rows(["status-group-row-state-suggested-view-confirmall-null"]),
      "phone.memory.sections",
      "phone.memory.suggested-confirm-all",
      "phone.memory.team-switch",
    ],
    {
      rules: [
        forgotten(0),
        items([item(1), item(2, "team"), item(3, "suggested"), item(4, "suggested")]),
      ],
      expect: button("Let the team know all 2"),
    },
  ),
  searchable: memory(
    "searchable",
    "A populated memory library offers search",
    [...rows(["variant-view-searchable"]), "phone.memory.searchable"],
    {
      rules: [forgotten(0), items(Array.from({ length: 12 }, (_, index) => item(index + 1)))],
      expect: role("searchbox", searchLabel),
    },
  ),
  searchEmpty: memory(
    "search-empty",
    "A memory search finds no matches",
    ["phone.memory.search-no-match"],
    {
      rules: [forgotten(0), items(Array.from({ length: 30 }, (_, index) => item(index + 1)))],
      steps: [type(role("searchbox", searchLabel), "zebra workshop")],
      expect: "Nothing matches “zebra workshop”.",
    },
  ),
  switchPending: memory(
    "team-switch-pending",
    "The switch waits for the new team memory setting",
    [...rows(["pending"]), "phone.memory.team-switch-disabled"],
    {
      rules: [forgotten(0), items([item(1, "team")]), hang(team)],
      steps: [tap(role("switch", teamLabel))],
      expect: css(`[role="switch"][aria-label="${teamLabel}"][data-disabled]`),
    },
  ),
  switchFailed: memory(
    "team-switch-failed",
    "The team memory change failed",
    ["phone.memory.problem"],
    {
      rules: [
        forgotten(0),
        items([]),
        fail(team, "invalid_state", "Team memory could not be changed."),
      ],
      steps: [tap(role("switch", teamLabel))],
      expect: "Team memory could not be changed.",
    },
  ),
  private: memory(
    "private",
    "A private memory shows its original words",
    [
      ...rows(["loading-origin-opens-null"]),
      "phone.memory.item-private",
      "phone.memory.item-origin-quote",
    ],
    {
      rules: [forgotten(0), items([item(1)])],
      steps: [openItem],
      expect: "“Let's put the studio swatches in the blue drawer.”",
    },
  ),
  originLink: memory(
    "origin-link",
    "A memory links to the chat where it was said",
    ["phone.memory.item-origin-opens"],
    {
      steps: [openItem],
      expect: css('a[href*="message="]'),
    },
  ),
  team: memory("team", "A memory is available to the team", ["phone.memory.item-team"], {
    rules: [forgotten(0), items([item(1, "team")])],
    steps: [openItem],
    expect: "Your agents can use this when they work with teammates.",
  }),
  forget: memory(
    "forget-confirm",
    "Forgetting a memory needs confirmation",
    ["phone.memory.forget-confirm"],
    {
      rules: [forgotten(0), items([item(1)])],
      steps: [openItem, tap(button("Forget"))],
      expect: "Forget this?",
    },
  ),
  oneForgotten: memory(
    "forgotten-one",
    "One forgotten memory offers Restore",
    [...rows(["empty-items-null-items-length-0.one"]), "phone.memory.forgotten-restore"],
    {
      rules: [forgotten(1), items([])],
      expect: button(`Restore ${title}`),
    },
  ),
  hugeForgotten: memory(
    "forgotten-many",
    "The forgotten list offers to reveal older memories",
    rows(["empty-items-null-items-length-0.huge"]),
    {
      rules: [forgotten(240), items([])],
      expect: button("Show all 240"),
    },
  ),
  restoring: memory(
    "restoring",
    "A forgotten memory is waiting to be restored",
    [...rows(["pending-kin-memory-forgotten-restore"]), "phone.memory.forgotten-restoring"],
    {
      rules: [forgotten(1), items([]), hang(restore)],
      steps: [tap(button(`Restore ${title}`))],
      expect: css(`button[aria-label="Restore ${title}"]:disabled`),
    },
  ),
  restoreFailed: memory(
    "restore-failed",
    "The forgotten memory could not be restored",
    ["phone.memory.forgotten-restore-failed"],
    {
      rules: [
        forgotten(1),
        items([]),
        fail(restore, "invalid_state", "That memory could not be restored."),
      ],
      steps: [tap(button(`Restore ${title}`))],
      expect: "That memory could not be restored.",
    },
  ),
  itemBusy: scenario(
    "memory-phone-item-pending",
    "Saving a private memory for the team is pending",
    ["phone.memory.item-busy"],
    { phone: phoneMemory },
    {
      rules: [forgotten(0), items([item(1)]), hang(visibility)],
      steps: [tap(title), tap("Let the team know")],
    },
  ),
  entry: scenario(
    "memory-phone-entry",
    "Memory appears in Chats for the owner level",
    ["phone.memory.entry-row"],
    { phone: "kin" },
  ),
  hidden: scenario(
    "memory-phone-entry-hidden",
    "Memory is absent from a teammate's Chats list",
    ["phone.memory.entry-hidden"],
    { phone: "kin" },
  ),
  badLink: scenario(
    "memory-phone-bad-link",
    "The Memory link is invalid",
    ["phone.memory.bad-link"],
    { phone: "kin/%20/:orgId/memory" },
  ),
  busy: onlyPhone(
    "phone-busy",
    "Memory is busy",
    "phone.memory.list-failed-busy",
    fail(list, "unavailable", "Memory is busy."),
  ),
  device: onlyPhone(
    "phone-device",
    "The device is refused memory access",
    "phone.memory.list-failed-device-refused",
    fail(list, "device", "This device cannot read memory."),
  ),
  refused: onlyPhone(
    "phone-refused",
    "The memory read is refused",
    "phone.memory.list-failed-not-allowed",
    fail(list, "not_allowed", "That memory is only for the owner."),
  ),
  missing: onlyPhone(
    "phone-missing",
    "The memory read found nothing to load",
    "phone.memory.list-failed-gone",
    fail(list, "not_found", "That memory is gone."),
  ),
  conflict: onlyPhone(
    "phone-conflict",
    "Memory changed before it could load",
    "phone.memory.list-failed-conflict",
    fail(list, "conflict", "Memory changed."),
  ),
  invalid: onlyPhone(
    "phone-invalid",
    "The memory read was invalid",
    "phone.memory.list-failed-invalid",
    fail(list, "invalid_state", "Memory could not be read in that state."),
  ),
} satisfies Record<string, SimScenario>;

export function memoryAs(name: keyof typeof memories, person: SimScenario["as"]) {
  const scene = as(memories[name], person);
  if (name !== "originLink") return scene;
  return {
    ...scene,
    webProof: { ...scene.webProof, expectedRules: [items([]).id] },
    setup: async (sim: Parameters<NonNullable<SimScenario["setup"]>>[0]) => {
      const { chatId } = await chiefChat(sim, person);
      const one = item(1);
      await chatHintRules("reply", [
        forgotten(0),
        items([
          {
            ...one,
            provenance: {
              ...one.provenance,
              message: { chatId, messageId: "studio-sample-question" },
            },
          },
        ]),
      ])(sim);
    },
  };
}
