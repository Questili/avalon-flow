import type { AvalonEngineDraftView } from "@t3tools/contracts";
import type { useGT } from "gt-react";

export type AvalonEngineProblem = AvalonEngineDraftView["problems"][number];
type GT = ReturnType<typeof useGT>;

const wordsOf = (raw: string) =>
  raw
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .trim()
    .replace(/^[a-z]/, (c) => c.toUpperCase());

/** Translates a dotted definition path into plain words a company owner can read. */
export function describePlace(gt: GT, place: string): string {
  const clean = place.trim();
  if (!clean || clean === "the text") return gt`Definition`;
  const parts = clean.split(".").filter(Boolean);
  const [section, name, sub, detail] = parts;
  if (section === "kinds" && name) {
    const kind = wordsOf(name);
    if (!sub) return kind;
    const area =
      sub === "fields"
        ? gt`fields`
        : sub === "stages"
          ? gt`steps`
          : sub === "moves"
            ? gt`actions`
            : sub === "rules"
              ? gt`rules`
              : sub === "values"
                ? gt`calculations`
                : sub === "waits"
                  ? gt`reminders`
                  : sub === "title"
                    ? gt`title`
                    : sub.replaceAll("_", " ");
    return detail ? `${kind} · ${area} (${detail.replaceAll("_", " ")})` : `${kind} · ${area}`;
  }
  if (section === "roles") return name ? gt`${{ role: wordsOf(name) }} role` : gt`Roles`;
  if (section === "figures") return name ? gt`${{ figure: wordsOf(name) }} figure` : gt`Figures`;
  if (section === "screens") return name ? gt`${{ screen: wordsOf(name) }} screen` : gt`Screens`;
  if (section === "examples") return gt`Worked examples`;
  if (section === "uses")
    return name ? gt`Connection to ${{ target: wordsOf(name) }}` : gt`Connected Spaces`;
  return wordsOf(parts.join(" · "));
}

/** Message sent to the Chief of staff to fix one specific problem in a draft. */
export function fixOneProblemMessage(
  gt: GT,
  spaceName: string,
  problem: AvalonEngineProblem,
): string {
  const where = describePlace(gt, problem.place);
  if (problem.steps && problem.steps.length > 0) {
    const steps = problem.steps.join(" -> ");
    return gt`Please fix this problem in the "${{ spaceName }}" draft (${{ where }}): ${{ say: problem.say }} How it happens: ${{ steps }}. Then check it again.`;
  }
  return gt`Please fix this problem in the "${{ spaceName }}" draft (${{ where }}): ${{ say: problem.say }} Then check it again.`;
}

/** Message sent to the Chief of staff to fix every problem in a draft at once. */
export function fixAllProblemsMessage(
  gt: GT,
  spaceName: string,
  problems: ReadonlyArray<AvalonEngineProblem>,
): string {
  if (problems.length === 1 && problems[0] !== undefined) {
    return fixOneProblemMessage(gt, spaceName, problems[0]);
  }
  const summary = problems
    .slice(0, 5)
    .map((one, index) => `${index + 1}. (${describePlace(gt, one.place)}) ${one.say}`)
    .join("\n");
  if (problems.length > 5) {
    return gt`Please fix these problems in the "${{ spaceName }}" draft, then check it again:\n${{ summary }}\n(plus ${{ more: problems.length - 5 }} more in the check report)`;
  }
  return gt`Please fix these problems in the "${{ spaceName }}" draft, then check it again:\n${{ summary }}`;
}

/** Whether a publish error says the owner's worked-example answer disagreed with the Space. */
export const isAnswerMismatch = (problem: string | null): boolean =>
  problem !== null && problem.toLowerCase().includes("comes to a different answer");
