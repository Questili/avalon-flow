const issued = {
  open: "draft",
  doing: "issued",
  waiting: "issued",
  done: "issued",
  dropped: "void",
};
/** What each old state is called now. A kind or state not named keeps its own name. */
const STAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  clients: {
    open: "active",
    doing: "active",
    waiting: "active",
    done: "active",
    dropped: "closed",
  },
  contacts: { open: "active", doing: "active", waiting: "active", done: "active", dropped: "left" },
  invoices: issued,
  quotes: { open: "draft", doing: "sent", waiting: "sent", done: "accepted", dropped: "void" },
  credit_notes: issued,
  receipts: issued,
  expenses: { doing: "open", waiting: "open", done: "open", dropped: "void" },
  subscriptions: {
    open: "active",
    doing: "active",
    waiting: "active",
    done: "cancelled",
    dropped: "cancelled",
  },
  goals: { done: "reached" },
  numbers: { doing: "dropped", waiting: "dropped", done: "dropped" },
  dates: {
    open: "upcoming",
    doing: "in_progress",
    waiting: "with_accountant",
    done: "filed",
    dropped: "not_applicable",
  },
};
/** An open deal is at the stage in its own field; a closed one is won or lost. */
export const stageNow = (kind: string, state: string, dealStage = "new"): string =>
  kind === "deals"
    ? state === "done"
      ? "won"
      : state === "dropped"
        ? "lost"
        : dealStage
    : (STAGES[kind]?.[state] ?? state);
