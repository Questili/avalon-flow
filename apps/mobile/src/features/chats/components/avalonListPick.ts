import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";

const PICK = "pick:";
const NOTHING = "nothing";

export interface AvalonListPickChoice {
  readonly value: string;
  readonly label: string;
}

export interface AvalonListPickAction {
  readonly id: string;
  readonly title: string;
  readonly state?: "on" | "off";
}

/** Menu actions for an inline/form choice row; required fields (`needs` set) never offer "None". */
export function avalonListPickActions(input: {
  readonly choices: ReadonlyArray<AvalonListPickChoice>;
  readonly current: string | null;
  readonly needs?: string | undefined;
}): ReadonlyArray<AvalonListPickAction> {
  return [
    ...input.choices.map((choice) => ({
      id: `${PICK}${choice.value}`,
      title: choice.label,
      state: choice.value === input.current ? ("on" as const) : ("off" as const),
    })),
    ...(input.current === null || input.needs !== undefined
      ? []
      : [{ id: NOTHING, title: AVALON_LISTS.entry.none }]),
  ];
}

/** Decodes a menu event into the next value, or `undefined` when nothing should change. */
export function avalonListPickSelection(input: {
  readonly event: string;
  readonly current: string | null;
  readonly needs?: string | undefined;
  readonly disabled: boolean;
}): string | null | undefined {
  if (input.disabled) return undefined;
  if (input.event === NOTHING) return input.needs === undefined ? null : undefined;
  const value = input.event.startsWith(PICK) ? input.event.slice(PICK.length) : null;
  return value !== null && value !== input.current ? value : undefined;
}
