import {
  avalonGroupProblem,
  type AvalonGroupChoice,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonListed } from "@t3tools/client-runtime/avalon/avalonList";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { part, plural, type useGT, type useMessages } from "gt-react-native";

interface AvalonGroupAdds {
  /** Who is in the group now. They stay in it whatever became of the rest. */
  readonly joined: ReadonlyArray<AvalonGroupChoice>;
  /** The add that stopped the run; those picked after it weren't tried. */
  readonly stopped: { readonly name: string; readonly cause: unknown } | null;
}

/** Adds each pick in turn, since the host takes one at a time, until one fails. */
export async function addToAvalonGroup<A, E>(
  picked: ReadonlyArray<AvalonGroupChoice>,
  add: (choice: AvalonGroupChoice) => Promise<AsyncResult.AsyncResult<A, E>>,
): Promise<AvalonGroupAdds> {
  const joined: Array<AvalonGroupChoice> = [];
  for (const choice of picked) {
    const result = await add(choice);
    if (!AsyncResult.isSuccess(result))
      return {
        joined,
        stopped: {
          name: choice.name,
          cause: AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null,
        },
      };
    joined.push(choice);
  }
  return { joined, stopped: null };
}

/** Who is in the group now, then who isn't and why; null when everyone picked joined. */
export function avalonGroupAddsProblem(
  adds: AvalonGroupAdds,
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
  locale: string,
): string | null {
  if (adds.stopped === null) return null;
  const { name, cause } = adds.stopped;
  const reason = avalonGroupProblem(cause, `add ${name}`);
  // A refusal in the host's words needn't name who it is about.
  const missed = reason.includes(name) ? reason : `${gt`Couldn't add ${{ name }}.`} ${reason}`;
  if (adds.joined.length === 0) return missed;
  const names = avalonListed(
    adds.joined.map((choice) => choice.name),
    locale,
    m,
  );
  const joined = gt`${plural(
    { count: adds.joined.length },
    {
      one: part`${{ names }} is now in the group.`,
      other: part`${{ names }} are now in the group.`,
    },
  )}`;
  return `${joined} ${missed}`;
}
