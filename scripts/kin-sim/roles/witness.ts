import type { CatalogueEntry, SimScenario, WebAction, WebAnchor } from "../types.ts";

export const generic =
  /^(?:loading(?:…|\.\.\.)?|saving(?:…|\.\.\.)?|working(?:…|\.\.\.)?|add|edit|more|done|save|retry|try again|close|cancel|back|next|confirm|show all|members|money|tasks|clients|docs|files|settings|message alerts|away|quotes|contacts|roles?|main|section|dialog)$/i;

const roles =
  "alert|alertdialog|button|checkbox|combobox|dialog|heading|link|menuitem|option|searchbox|status|switch|tab|textbox";
const roleName = new RegExp(`^(${roles})=(.+)$`);
const privateRole = new RegExp(
  `^role=(${roles})\\[name=("(?:[^"\\\\]|\\\\.)*")\\](\\[disabled=true\\])?$`,
);

export function locator(target: string): string | undefined {
  const named = privateRole.exec(target);
  if (named?.[1] && named[2]) {
    const name = JSON.parse(named[2]) as string;
    return named[3]
      ? `css=[role=${named[1]}][aria-label=${JSON.stringify(name)}]:disabled, [role=${named[1]}][aria-label=${JSON.stringify(name)}][aria-disabled=true]`
      : `role:${named[1]}:${name}`;
  }
  if (target.startsWith("role=")) {
    if (!/^role=[a-z]+:[^[]+$/.test(target)) return;
    return "role:" + target.slice(5);
  }
  if (target.startsWith("dialog-button:"))
    return "css=[role=dialog] button:text-is(" + JSON.stringify(target.slice(14)) + ")";
  if (target.startsWith("partial=")) return "contains:" + target.slice(8);
  if (target === "sim=offline") return "sim:offline";
  const role = roleName.exec(target);
  if (role) return `role:${role[1]}:${role[2]}`;
  if (/^(?:key|status|role|partial)=/.test(target)) return;
  if (/^(?:switch|menuitem|combobox):/.test(target)) return "role:" + target;
  return target;
}

function anchorOf(anchor: WebAnchor): WebAnchor | undefined {
  const target = locator(anchor.target);
  const within = anchor.within === undefined ? undefined : locator(anchor.within);
  if (!target || (anchor.within !== undefined && !within)) return;
  return { ...anchor, target, ...(within ? { within } : {}) };
}

export function actionOf(action: WebAction): WebAction | undefined {
  if (action.do === "check") {
    const anchor = anchorOf(action.anchor);
    return anchor && { do: "check", anchor };
  }
  if (!("target" in action) || action.target === undefined) return action;
  const target = locator(action.target);
  return target === undefined ? undefined : { ...action, target };
}

const pending = /^(pending|streaming|loading)(?:[:.]|$)/;
const pendingScene = /(?:^|[.-])(?:pending|loading|streaming)(?=$|[.-])/;
const transientAnchor =
  /(?:data-slot=["']?skeleton|aria-busy|:disabled|aria-disabled|^busy:|^role:status:Loading|\b(?:loading|saving|uploading|trying|sending|checking|opening)\b)/i;
export const labelOf = (target: string) =>
  target.replace(/^(?:(?:role:[^:]+|text|contains|prefix|button|option|link):|label=)/, "");
const isControl = (target: string) =>
  /^(?:role:(?:button|switch|combobox|checkbox|menuitem|option):|button:)/.test(target);
const activeStep = (step: WebAction) =>
  step.do === "tap" || step.do === "type" || step.do === "files";

function strongerAnchor(steps: ReadonlyArray<WebAction>) {
  return steps.findLast(
    (step) =>
      step.do === "check" &&
      !step.anchor.hidden &&
      (step.anchor.disabled || transientAnchor.test(step.anchor.target)),
  );
}

export function stateWitness(
  scenario: SimScenario,
  entries: ReadonlyArray<CatalogueEntry>,
  steps: ReadonlyArray<WebAction>,
  narrow = false,
): ReadonlyArray<WebAnchor> | undefined {
  const proof = scenario.webProof;
  const raw =
    (narrow ? proof?.narrowWitness : undefined) ??
    proof?.witness ??
    (scenario.settle !== "idle" && "text" in scenario.settle
      ? [{ target: scenario.settle.text, scroll: true }]
      : []);
  const anchors = raw.map(anchorOf);
  if (anchors.some((anchor) => anchor === undefined)) return;
  const witnessed = anchors.filter((anchor) => anchor !== undefined);
  const positive = witnessed.filter((anchor) => !anchor.hidden);
  if (!positive.length) return;
  if (pendingScene.test(scenario.id) || entries.every(({ state }) => pending.test(state))) {
    if (positive.some((anchor) => anchor.disabled === true || transientAnchor.test(anchor.target)))
      return witnessed;
    const stronger = strongerAnchor(steps);
    if (stronger?.do === "check") return [...witnessed, stronger.anchor];
    return;
  }
  const hidden = witnessed.some((anchor) => anchor.hidden);
  if (
    positive.some(
      ({ target, disabled, within }) =>
        disabled !== undefined ||
        (!generic.test(labelOf(target)) &&
          !/^role:[^:]+$/.test(target) &&
          (!isControl(target) ||
            !!within ||
            steps.some(activeStep) ||
            entries.some(({ state }) =>
              /^(?:role|variant|card|dialog|sheet|attachment|editing)(?::|$)/.test(state),
            ))) ||
        (hidden && !/^role:main$/.test(target)),
    )
  )
    return witnessed;
  return;
}
