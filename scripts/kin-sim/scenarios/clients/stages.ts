import type { KinDealStagesResult } from "@t3tools/contracts";
import { stages } from "./deal-fixtures.ts";
import {
  fail,
  fill,
  hold,
  ids,
  phoneStages,
  reply,
  scene,
  scrollTo,
  see,
  stagesRoute,
  tap,
} from "./shared.ts";

const open = { web: stagesRoute, phone: phoneStages };
const webStage = (...states: string[]) => ids("web.settings-deals-stages", ...states);
const data = { stages, rev: 1, open: { "in-talks": 2 }, can: true } satisfies KinDealStagesResult;
const stageReply = (patch: Partial<KinDealStagesResult> = {}) =>
  reply("kin.work.dealStages", { ...data, quietDays: 14, ...patch });
const edit = tap("Edit stage: In talks");
const moveTo = 'role=combobox[name="Move them to"]';
const quiet = 'role=combobox[name="Days before a deal is quiet"]';
const saved = "kin.work.setDealStages";

export const ownerStages = scene("stages-owner", {
  title: "The owner can add a deal stage and change quiet days",
  covers: webStage("variant-canadd", "held-props-held-can"),
  open,
  rules: [stageReply()],
  settle: "Quiet deals",
});

export const older = scene("stages-older-host", {
  title: "The stage list from an older host with no quiet-days setting",
  covers: webStage("loading-days-undefined"),
  open,
  rules: [reply("kin.work.dealStages", data)],
  settle: "Closing stages",
});

export const removal = scene("stages-remove-picker", {
  title: "Choosing where a removed stage's two deals will go",
  covers: webStage("popover"),
  open,
  rules: [stageReply()],
  steps: [edit, tap("Remove stage"), tap(moveTo)],
  settle: 'role=option[name="Proposal"]',
});

export const pendingEdit = scene("stages-edit-pending", {
  title: "Saving a reordered stage with the stage controls disabled",
  covers: webStage(
    "pending-kin-deal-stages-settings-remove",
    "pending-kin-deal-stages-up",
    "pending-kin-deal-stages-down",
  ),
  open,
  rules: [stageReply(), hold(saved)],
  steps: [
    edit,
    fill("Name", "Discussing paper samples"),
    tap("Save stage"),
    see('role=button[name="Move up"][disabled=true]'),
    see('role=button[name="Move down"][disabled=true]'),
  ],
  settle: 'role=button[name="Remove stage"][disabled=true]',
});

export const pendingQuiet = scene("stages-quiet-pending", {
  title: "The quiet-deal period waits for the host to save it",
  covers: webStage("pending-kin-deal-quiet-days"),
  open,
  rules: [stageReply(), hold("kin.work.setDealQuietDays")],
  steps: [tap(quiet), tap('role=option[name="21 days"]'), scrollTo("Quiet deals")],
  settle: quiet + "[disabled=true]",
});

export const failedEdit = scene("stages-edit-failed", {
  title: "A stage edit is refused",
  covers: ["phone.deal-stages.problem"],
  open,
  rules: [
    stageReply(),
    fail(saved, "invalid_state", "This stage name is reserved for closed deals."),
  ],
  steps: [edit, fill("Name", "Archived samples"), tap("Save stage")],
  settle: "This stage name is reserved for closed deals.",
});

export const failedQuiet = scene("stages-quiet-failed", {
  title: "Changing the quiet-deal period is refused",
  covers: ["phone.deal-stages.quiet-problem"],
  open,
  rules: [
    stageReply(),
    fail(
      "kin.work.setDealQuietDays",
      "invalid_state",
      "The quiet period could not be changed today.",
    ),
  ],
  steps: [tap(quiet), tap('role=option[name="21 days"]')],
  settle: "The quiet period could not be changed today.",
});
