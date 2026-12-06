import {
  at,
  badOrg,
  fail,
  fill,
  hold,
  noAnswer,
  org,
  reject,
  returnValue,
  scroll,
  tap,
  wait,
} from "./recipe.ts";

const route = org + "/rules";
const read = "kin.memory.readRules";
const save = "kin.memory.saveRules";
const blank = { text: "", revision: null, changedAt: null, changedBy: null, lastSyncedAt: null };
const written = {
  ...blank,
  text: "- Ask before confirming paper stock.",
  changedAt: "2026-12-01T10:00:00.000Z",
  changedBy: "Piper Vale",
};
const edited = { ...written, text: "- Keep the print proofs in the project folder." };
const over = fail(read, {
  _tag: "KinMemoryRulesTooLarge",
  message: "The rulebook is too large.",
  revision: null,
  sizeBytes: 270336,
  maxBytes: 262144,
});
const draftSteps = [tap("Add rule"), fill("Rule", "Leave two working days for proofs.")];
const saveSteps = [...draftSteps, tap("Save rules")];
const changed = (current: typeof blank) =>
  fail(save, { _tag: "KinMemoryRulesChanged", message: "The rules changed.", current });
const section = (text: string, ...rules: Parameters<typeof fail>[0][]) =>
  at(route, text, { rules: rules.map(hold) });

export const ruleRecipes = {
  "rules.bad-link": at(badOrg + "/rules", "Open Standing rules from Settings."),
  "rules.owner-only": at(route, "Standing rules are shown to the company's owner and co-owners."),
  "rules.loading": section("Loading your standing rules", read),
  "rules.load-failed-retry": at(route, "Check your connection to the server and try again.", {
    rules: [noAnswer(read)],
  }),
  "rules.load-failed-device": at(route, "Pair this phone again.", {
    rules: [fail(read, { _tag: "KinMemoryRulesPairAgain", message: "Pair this phone again." })],
  }),
  "rules.load-failed-other": at(
    route,
    "Avalon Flow is turned off on this computer, so standing rules can't be changed.",
    {
      rules: [reject(read, "disabled", "Standing rules are disabled.")],
    },
  ),
  "rules.empty": at(route, "Add your first, or start from an example.", {
    rules: [returnValue(read, blank)],
  }),
  "rules.written": at(route, "Ask before confirming paper stock.", {
    rules: [returnValue(read, written)],
  }),
  "rules.replacing": at(route, "These rules are too large to show", { rules: [over] }),
  "rules.problem": at(route, "Pair this phone again.", {
    rules: [
      returnValue(read, blank),
      fail(save, { _tag: "KinMemoryRulesPairAgain", message: "Pair this phone again." }),
    ],
    steps: saveSteps,
  }),
  "rules.stale": at(route, "Keep the print proofs in the project folder.", {
    rules: [returnValue(read, blank), changed(edited)],
    steps: saveSteps,
  }),
  "rules.stale-empty-current": at(route, "There are no standing rules now.", {
    rules: [returnValue(read, written), changed(blank)],
    steps: saveSteps,
  }),
  "rules.status": at(route, "Saved. Your agents follow these from their next reply.", {
    rules: [returnValue(read, blank), returnValue(save, edited)],
    steps: saveSteps,
  }),
  "rules.facts": at(route, "by Piper Vale", { rules: [returnValue(read, written)] }),
  "rules.examples": at(route, "Ask me before agreeing a price with a client.", {
    rules: [returnValue(read, blank)],
  }),
  "rules.saving": at(route, "Saving…", {
    rules: [returnValue(read, blank), hold(save)],
    steps: saveSteps,
  }),
  "rules.discard": at(route, "Your text is replaced with the current rules.", {
    rules: [returnValue(read, written), changed(blank)],
    steps: [...saveSteps, wait("Use current rules"), tap("Use current rules")],
  }),
  "rules.save-confirm": at(route, "Replace rules you can't see?", {
    rules: [over],
    steps: [...draftSteps, tap("Replace rules")],
  }),
  "rules.too-large": at(route, "over the 1 KiB limit. Shorten them to save.", {
    rules: [
      fail(read, {
        _tag: "KinMemoryRulesTooLarge",
        message: "The rulebook is too large.",
        revision: null,
        sizeBytes: 4096,
        maxBytes: 1024,
      }),
    ],
    steps: [tap("Add rule"), fill("Rule", "Keep a printed proof. ".repeat(48)), scroll(400)],
  }),
};
