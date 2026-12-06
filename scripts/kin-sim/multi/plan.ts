import { actorIds, type Recipe } from "./types.ts";

export const validName = (id: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);

export function validate(recipe: Recipe) {
  const names = new Set<string>();
  let differentials = 0;
  for (const [index, { name, different }] of recipe.phases.entries()) {
    if (!validName(name) || names.has(name))
      throw new Error(`Invalid or repeated sync point: ${name}`);
    names.add(name);
    if (different) {
      differentials++;
      const witness =
        different.verifiedAt === undefined
          ? recipe.phases[index]?.witness
          : recipe.phases.slice(index + 1).find((one) => one.name === different.verifiedAt)
              ?.witness;
      if (
        !actorIds.includes(different.actor) ||
        different.anchor.hidden ||
        !witness?.[different.actor]?.some(
          (one) =>
            !one.hidden &&
            one.target === different.anchor.target &&
            one.value === different.anchor.value &&
            one.within === different.anchor.within &&
            one.disabled === different.anchor.disabled,
        )
      )
        throw new Error(
          `${name}: differential must be the same positive anchor as the after witness`,
        );
    }
  }
  if (!differentials) throw new Error("At least one sync point needs a differential witness");
}
