import type { SimScenario, Step, WebAction, WebAnchor } from "../types.ts";
import { backlogScene, sendSteps } from "../scenarios/chat-messages/fixtures.ts";
import { statementScene } from "../scenarios/chat-messages/statement-fixtures.ts";

const tasks = "/kin/$environmentId/$orgId/tasks";
const chatTrigger = 'css:a[data-active][aria-label^="Chief of staff, agent."]';
const chatDetails = "role:button:Chief of staff: open details";
const newTask = "role:button:New task";
const taskName = "role:textbox:What needs doing";
const openSearch = "role:button:Search Work";
const tap = (target: string): Step => ({ do: "tap", target });
const wait = (target: string): Step => ({ do: "wait", target });
const absent = (target: string) => ({ do: "check", anchor: { target, hidden: true } }) as const;

function scene(
  suffix: string,
  title: string,
  web: string,
  steps: readonly WebAction[],
  witness: readonly WebAnchor[],
): SimScenario {
  return {
    id: `review.motion.${suffix}`,
    title,
    as: "owner",
    covers: [],
    open: { web },
    motion: true,
    settle: "idle",
    webProof: { steps, witness },
  };
}

const taskTitle = "Design the booking flow screens";
const taskRow = `css:[data-kin-row]:has-text("${taskTitle}")`;
const recordPane = "role:region:W-1";
const closeRecord = scene(
  "close-record",
  "Dismiss W-1 and return to the Tasks list",
  tasks,
  [tap(taskRow), tap("role:button:Close task")],
  [{ target: newTask }, { target: recordPane, hidden: true }],
);
const search = "role:searchbox:Search tasks, clients, docs and money";
const send = "Leave the paper proofs by the front desk.";
const scrollRoot = "css:main .scrollbar-gutter-both";
const longFeed = backlogScene("motion-scroll", "Scroll backwards through the chat history", {
  covers: [],
  messages: Array.from({ length: 200 }, (_, i) => ({
    body: `Proof ${i + 1}: Confirm the layout of the intake slips.`,
  })),
  settle: "idle",
});

export const reviewScenarios: readonly SimScenario[] = [
  scene(
    "open-chat",
    "Open Chief of staff from Chats",
    "home",
    [wait(chatTrigger), absent(chatDetails), tap(chatTrigger)],
    [
      { target: chatDetails },
      { target: "role:textbox:Message Chief of staff" },
      { target: "css:main article" },
    ],
  ),
  scene(
    "open-task-form",
    "Open the task creation sheet",
    tasks,
    [wait(newTask), absent(taskName), tap(newTask)],
    [{ target: taskName }],
  ),
  scene(
    "close-task-form",
    "Dismiss the task creation sheet",
    tasks,
    [tap(newTask), wait(taskName), tap('css:[role=dialog] button:has-text("Cancel")')],
    [{ target: newTask }, { target: taskName, hidden: true }],
  ),
  {
    ...longFeed,
    id: "review.motion.scroll-chat",
    open: { web: "/kin/$environmentId/$orgId/$chiefChat?message=sim-motion-scroll-170" },
    motion: true,
    settle: "idle",
    webProof: {
      ...longFeed.webProof,
      steps: [
        wait("text:Proof 170: Confirm the layout of the intake slips."),
        { do: "scroll", target: scrollRoot, value: "-900" },
      ],
      witness: [{ target: chatDetails }],
      preparePage: async (page) => {
        await page.waitForFunction(() => {
          const el = document.querySelector("main .scrollbar-gutter-both");
          return (
            el && el.scrollTop > 1000 && el.scrollHeight - el.clientHeight - el.scrollTop > 100
          );
        });
      },
      check: async (page) => {
        await page.waitForFunction(
          () => {
            const probe = Reflect.get(window, "kinSimMotion").observations;
            return probe.scroll.length > 1 && probe.scroll[0].y - probe.scroll.at(-1).y > 50;
          },
          undefined,
          { timeout: 3000 },
        );
      },
    },
  },
  scene(
    "switch-tasks",
    "Switch from Chats to Tasks",
    "home",
    [tap("role:link:Tasks")],
    [{ target: newTask }],
  ),
  scene(
    "open-record",
    "Open W-1 from the Tasks list",
    tasks,
    [absent(recordPane), tap(taskRow)],
    [{ target: recordPane }, { target: `text:${taskTitle}`, within: recordPane }],
  ),
  {
    ...closeRecord,
    webProof: {
      ...closeRecord.webProof,
      narrowSteps: [tap(taskRow), tap("role:button:Back to Tasks")],
    },
  },
  scene(
    "done-task",
    "Mark W-1 done from the Tasks list",
    tasks,
    [absent("role:button:Undo"), tap(`role:button:Mark done: ${taskTitle}`)],
    [{ target: "role:button:Undo" }],
  ),
  scene(
    "open-search",
    "Open Work search from Tasks",
    tasks,
    [tap(openSearch)],
    [{ target: search }],
  ),
  scene(
    "send-message",
    "Send a message to the scripted Chief of staff",
    "chat:chief",
    [absent(`text:${send}`), ...sendSteps(send)],
    [{ target: `text:${send}` }],
  ),
  {
    ...statementScene("motion-confirm", "Confirm the staged bank statement card", "review", {
      covers: [],
      settle: "idle",
      steps: [tap("role:button:Confirm all 1")],
      rules: [
        {
          id: "review-confirm-pending",
          match: { method: "kin.work.statementApply" },
          action: { kind: "hang" },
        },
      ],
    }),
    id: "review.motion.confirm-card",
    webProof: {
      expectedRules: ["review-confirm-pending"],
      witness: [{ target: "busy:Confirm all 1" }, { target: "November bank statement" }],
      steady: false,
    },
    motion: true,
  },
  {
    id: "review.motion.pull-refresh",
    title: "Pull down on the project page to refresh (phone)",
    covers: [],
    as: "owner",
    motion: true,
    open: { phone: "kin/{environmentId}/{orgId}/projects/P-1" },
    steps: [{ do: "scroll", value: "-420" }],
    settle: { text: "Lumen Grove patient booking app" },
  },
];

// Preserve the established fixtures/witnesses; these marks do not add catalogue claims.
export const adoptedMotion = [
  "chat-messages.phone-message-actions",
  "chat-messages.reaction-menu",
  "chat-messages.wait-choice-menu",
  "chat-messages.visual-full-screen",
  "chat-messages.send-mail-edit",
  "chat-messages.chart-as-table",
  "chat-shell.chat-earlier-available",
  "chat-shell.list-waiting-open",
  "chat-shell.list-settled-open",
  "chat-shell.list-new-person",
  "chat-shell.pin-strip-menu",
  "other.new-agent.dialog",
  "other.new-group.dialog",
  "other.agent-sheet.ready",
  "other.group-sheet.ready",
  "other.profile.chat-sheet",
  "other.profile.settings-dialog",
  "other.waiting.full-card",
  "other.receipts.new-dialog",
  "settings.team-invite-form",
  "settings.company-template-open",
  "money.invoice.new",
  "money.invoice.new-discard",
  "money.expense.new",
  "money.expense.discard",
  "work.client-page.edit",
  "work.project-page.edit",
  "work.new-task.picker-date",
] as const;

const marked = new Set<string>(adoptedMotion);
export function markForMotion(scenario: SimScenario): SimScenario {
  return marked.has(scenario.id) ? { ...scenario, motion: true } : scenario;
}
