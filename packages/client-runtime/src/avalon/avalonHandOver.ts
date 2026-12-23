/** "Give all open tasks to…": the count, one ask, then Undo right after. */
export const AVALON_HAND_OVER = {
  action: "Give all open tasks to…",
  mineAction: "Give all my open tasks to…",
  title: (count: number, name: string | null) =>
    `Give ${count === 1 ? "1 open task" : `${count} open tasks`} ${name === null ? "you hold" : `${name} holds`}?`,
  pick: "To",
  pickPlaceholder: "Choose who takes them",
  hint: "Each moves as if you gave it on its own and shows in its history. Whoever takes them is told once.",
  none: (name: string | null) =>
    name === null ? "You hold no open tasks." : `${name} holds no open tasks.`,
  confirm: (count: number) => (count === 1 ? "Give it" : `Give all ${count}`),
  giving: "Giving…",
  done: (count: number, to: string) =>
    `${count === 1 ? "1 task" : `${count} tasks`} given to ${to}.`,
  kept: (count: number) =>
    count === 0 ? "" : ` ${count === 1 ? "1 stayed" : `${count} stayed`}: you can't give those.`,
  undo: "Undo",
  undone: "Given back.",
  failed: "Couldn't give them.",
  removeOffer: (count: number, name: string) =>
    `${count === 1 ? "1 thing in Spaces waits" : `${count} things in Spaces wait`} on ${name}. Give them to someone first, or they stay in ${name}'s name.`,
} as const;
