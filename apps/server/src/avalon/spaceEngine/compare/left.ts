/** What the move doesn't carry whole, in words for the company's owner. */
type Say = {
  /** `first`: finish it before the move. `stays`: the app keeps it. `changed`: it came over, not whole. `sight`: someone reads less. */
  readonly group: "first" | "stays" | "changed" | "sight";
  readonly what: string;
  /** What it means. */
  readonly why: string;
  /** What to do about it, in one or two sentences. Left out where there is nothing to do. */
  readonly todo?: string;
};
const say = (group: Say["group"], what: string, why: string, todo?: string): Say => ({
  group,
  what,
  why,
  ...(todo === undefined ? {} : { todo }),
});

export const LEFT = {
  suggestions: say(
    "first",
    "Suggestions nobody has kept or dropped",
    "Keep or drop each one first. One you leave open stays with the old lists.",
  ),
  suggestions_named: say(
    "changed",
    "Suggested clients and projects that something you kept is about",
    "Each came over as if you had kept it, so nothing loses its client or project.",
    "Drop one after the move if you don't want it.",
  ),
  suggestions_dropped: say(
    "stays",
    "Suggestions that were dropped",
    "They are kept with the old lists.",
  ),
  statements_unread: say(
    "first",
    "Bank statements the app hasn't finished reading",
    "Finish or remove each one first. Only a statement that was read moves to Bank.",
  ),
  money_cards: say(
    "first",
    "Cards in chat still waiting for a tap",
    "Answer each one first. After the move a tap on an old card can't change the record.",
  ),
  approvals: say(
    "first",
    "Approvals nobody has given or refused",
    "Answer each one first. It was asked about the old record.",
  ),
  open_questions: say(
    "first",
    "Questions still waiting for an answer",
    "They stay open in chat. Answer those about a record first, so the answer goes to the right place.",
  ),
  proposed_lists: say(
    "first",
    "New lists an agent proposed",
    "Say yes or no first. After the move, ask for a Space instead.",
  ),
  proposed_receipts: say(
    "first",
    "Receipts an agent proposed",
    "Say yes or no first. After the move they have to be asked for again.",
  ),
  bills_waiting: say(
    "first",
    "Bills that were read and are waiting for you",
    "Record or drop each one first. The files stay in chat.",
  ),
  list_gone: say(
    "stays",
    "Entries on a list that is gone",
    "Their list was removed, so nothing says what they are.",
  ),
  numberless_goal: say(
    "changed",
    "Numbers the app worked out by itself",
    "Each came over with its name and limits, but nothing fills it in any more.",
    "Record it by hand, or read the same figure in its Space.",
  ),
  link_lost: say(
    "changed",
    "Links to something that stays behind or was deleted",
    "Each came over without that link.",
  ),
  link_words: say(
    "changed",
    "Links between two things that you gave a name",
    "The link came over. What you called it didn't.",
    "If the name mattered, write it in the record's notes.",
  ),
  link_rest: say(
    "changed",
    "Second and later links from one thing to others",
    "Each came over with one link. These are the others.",
    "If one matters, write it in the record's notes.",
  ),
  link_source: say(
    "stays",
    "Links to the message, the agent's work or the memory something came from",
    "The record no longer shows them.",
  ),
  came_from: say(
    "changed",
    "Things that said which chat they came from",
    "They came over whole. They no longer say which chat or message they came from or who asked, and an agent's message no longer says what it made, with Undo under it. The messages stay.",
  ),
  doc_of_promise: say(
    "changed",
    "Which doc a promise was written in",
    "The promise came over without it. The doc stays in Files.",
  ),
  other_currency: say(
    "changed",
    "Amounts in another currency than the rest of their record",
    "A record holds one currency, so each came over as words and isn't added up.",
    "If one should count, make a record for it in its own currency.",
  ),
  foreign_receipt: say(
    "changed",
    "Payments that reached the bank in a third currency",
    "What reached the bank is in the payment's note and isn't added up.",
  ),
  lines_total: say(
    "changed",
    "Lines that don't come to the amount of their invoice or quote",
    "The amount came over and stands. The lines are on its old PDF, which came over with it.",
    "If you want the lines here as well, put its amount or its lines right in today's version before you move.",
  ),
  lines_priced: say(
    "changed",
    "Invoices and quotes with lines and no amount yet",
    "Their lines came over, and the amount is worked out from them.",
    "Look at each before you issue it.",
  ),
  tax_worked_out: say(
    "changed",
    "Invoices and quotes with an amount and no word about the tax in it",
    "Each says how much of its amount is tax, at the rate today's PDF would print.",
    "If one had no tax in it, correct its tax.",
  ),
  every_few_days: say(
    "changed",
    "Things that repeat in a way Spaces don't",
    "They came over but stop repeating. A Space repeats by the week, month, quarter or year.",
    "Pick one of those on each that should go on. Each says how often it did.",
  ),
  receipt_empty: say(
    "changed",
    "Receipts with no amount",
    "They came over, but no money is counted for them.",
    "Say how much arrived.",
  ),
  payments_elsewhere: say(
    "changed",
    "Payments on something that isn't an invoice or an expense",
    "It came over without them: only invoices, expenses and your own lists take payments.",
    "If one was a real payment, record it on its invoice or expense.",
  ),
  credit_differs: say(
    "changed",
    "Invoices whose credit doesn't match its credit note",
    "They will owe another amount than today.",
    "Put each credit note right.",
  ),
  paid_short: say(
    "changed",
    "Invoices marked paid without all their payments",
    "They will show as still owed.",
    "Record the payment that is missing.",
  ),
  paid_over: say(
    "changed",
    "Invoices paid or credited for more than their total",
    "What is over now comes off what the client owes you.",
    "Put the payment or the credit note right.",
  ),
  no_issued_day: say(
    "changed",
    "Sent invoices with no day on them",
    "An issued invoice needs a day, so each got the one beside its name.",
    "If a day is wrong, correct it.",
  ),
  draft_terms: say(
    "changed",
    "Draft invoices with no due day, for a client with terms",
    "The client's terms aren't written on the draft, because not everyone who opens it may read them.",
    "Fill in Due on each before you issue it, or it goes out with none and nobody is told when it is late.",
  ),
  step_before: say(
    "changed",
    "Closed things that don't say what step they were at before",
    "If you open one again, it goes back to its first step.",
  ),
  partner_unknown: say(
    "changed",
    "Partners named only by an address",
    "Nobody is reminded to pay them back until the app knows who they are.",
    "Say who each one is.",
  ),
  paid_no_day: say(
    "changed",
    "Expenses marked paid with no day",
    "The payment is on the day Money counts it today.",
  ),
  place_unknown: say(
    "changed",
    "Places of supply that name no state or country",
    "The words came over as they were.",
    "Pick the place from the list before the next invoice, so the right tax is charged.",
  ),
  tax_number_odd: say(
    "changed",
    "Tax numbers that aren't written as your country writes them",
    "Each came over as it was. The client's state is read from it.",
    "Put it right on the client.",
  ),
  odd_fields: say(
    "changed",
    "Things the old screens showed as empty, because one part couldn't be read",
    "Everything they say is back, and the odd part is there as words.",
  ),
  spent_day: say(
    "changed",
    "Bills paid in part, or on another day than their own",
    "Each payment now counts as spent on the day it was made. The old screens counted a bill whole, on its own day, once all of it was paid.",
  ),
  project_client: say(
    "changed",
    "Tasks that didn't name their project's client",
    "Each now names it, as every task of a project does in Spaces.",
  ),
  no_amount: say(
    "changed",
    "Bills that aren't paid and have no amount",
    "With no amount there is nothing to pay, so each reads as paid.",
    "Type what it costs.",
  ),
  billed_oddly: say(
    "changed",
    "Subscriptions billed in a way of your own",
    "They came over, but their cost for a month can't be worked out.",
    "Pick how each is billed.",
  ),
  bank_no_amount: say("stays", "Bank lines with no amount", "They are in the statement's file."),
  figures: say(
    "changed",
    "Numbers that read differently after the move",
    "Each is here with both, and why.",
  ),
  bank_charge: say(
    "changed",
    "Bills in another currency, and what the bank took for each",
    "Someone who can open the bill can't open the bank, so the payment doesn't say it. The bank line it is matched to does.",
  ),
  bank_no_direction: say(
    "changed",
    "Bank entries that don't say whether money came in or went out",
    "Each came over as money out.",
    "Put right the ones that came in.",
  ),
  bank_twice: say(
    "changed",
    "Bank lines that are in two of your files",
    "Each counts once. The second copy came over as ignored.",
  ),
  bank_unbalanced: say(
    "changed",
    "Bank statements you confirmed that don't come to their closing balance",
    "Their lines came over and your answers with them. The account's balance is taken from the newest statement that adds up, as today.",
  ),
  budgets_monthly: say(
    "changed",
    "Budgets for every month",
    "Each came over for this month, and says it is for every month.",
    "Set its days forward when the next month starts.",
  ),
  list_rules: say(
    "changed",
    "What your own lists did by themselves",
    "The entries came over. The list no longer does these.",
    "Ask for each again in the list's Space.",
  ),
  asks_first: say(
    "changed",
    "Things whose next change will ask you to put something right first",
    "They came over as they are. Each says what it will ask.",
  ),
  number_style: say(
    "changed",
    "Numbers given in another style than your present one",
    "They stay on their records. New ones go on in the present style.",
  ),
  renamed: say(
    "changed",
    "Invoices, quotes, credit notes and receipts that go by another name",
    "Each goes by its number now, and what you called it is under For. Before it has a number it goes by its client and what it is for. The old name and the old key still find it.",
  ),
  same_number: say(
    "changed",
    "Numbers used more than once",
    "Each came over with the number it had. Check which one was sent.",
  ),
  old_words: say(
    "changed",
    "Kinds of old change the history can't say in full",
    "It still says who made each one and when. The words are kept with the old lists.",
  ),
  outside_comments: say(
    "changed",
    "Comments holding words from outside the company",
    "They came over, but nothing on them warns an agent not to trust them.",
    "If one of them tells an agent to do something, remove it.",
  ),
  comments_left: say("stays", "Comments on entries that stay behind", "Each stays with its entry."),
  reminders_off: say(
    "changed",
    "Reminders put off until a day",
    "Each still holds for the client or project itself. What is under it reminds people again.",
  ),
  chat_promises: say(
    "stays",
    "Promises the app noticed in chat",
    "Nobody made a task of them.",
    "If one still matters, add it as a task before you move.",
  ),
  social_posts: say(
    "stays",
    "Posts that are planned and not out yet",
    "Nothing sends them after the move.",
    "Post each by hand on its day.",
  ),
  watches: say(
    "stays",
    "Things an agent was keeping an eye on",
    "It stops looking.",
    "Ask for the same in the Space, in your own words.",
  ),
  processes: say(
    "stays",
    "Processes that are switched on",
    "They stop.",
    "Ask for the same steps in a Space.",
  ),
  ledger_entries: say(
    "stays",
    "Lines of the old money book that no invoice or bill stands for",
    "No screen showed them before either.",
  ),
  recommendations: say(
    "stays",
    "Advice nobody has answered",
    "No screen shows it after the move.",
    "If some of it is still useful, act on it before you move.",
  ),
  screens: say(
    "stays",
    "Screens arranged your way",
    "Everything on them came over, but each Space starts with a screen of its own.",
    "Ask for what you miss there.",
  ),
  sees_less: say(
    "sight",
    "What someone can read today and can't after the move",
    "They can still open the rest.",
    "If someone needs one of these, ask for it in the Space, whose roles say who reads what.",
  ),
  files_less: say(
    "sight",
    "Files and docs someone can open today and can't after the move",
    "Today everyone on the team opens a client's or project's folder unless it is private. After the move, it opens to whoever can open that client or project.",
    "If someone needs a folder, put them on its project. For a client's, give them Clients before the move, or a role in the Space that opens the client after it.",
  ),
  changes_more: say(
    "sight",
    "What someone can change after the move and can't today",
    "Today only you take something out of its project. After the move, whoever works on it can too.",
  ),
  changes_less: say(
    "sight",
    "What someone can change today and can't after the move",
    "They can still open these.",
    "If someone needs one, ask for it in the Space, whose roles say who does what.",
  ),
} as const satisfies Readonly<Record<string, Say>>;
export type Topic = keyof typeof LEFT;

/** Something the move doesn't carry whole, for the owner to say yes to. */
export type LeftOut = Say & {
  readonly topic: Topic;
  readonly count: number;
  /** Each thing it concerns, by its title and the key people know. */
  readonly names: ReadonlyArray<string>;
  /** The old rows it speaks for, by their ids. */
  readonly ids: ReadonlyArray<string>;
};

export const entries = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

/** Gathers what is left, one line to a topic. */
export const leftovers = () => {
  const held = new Map<Topic, { count: number; names: Set<string>; ids: Set<string> }>();
  return {
    leave: (topic: Topic, id: string, name: string) => {
      const one = held.get(topic) ?? { count: 0, names: new Set<string>(), ids: new Set<string>() };
      held.set(topic, one);
      if (!(one.ids.has(id) && one.names.has(name))) one.count += 1;
      one.names.add(name);
      one.ids.add(id);
    },
    all: (): ReadonlyArray<LeftOut> =>
      (Object.keys(LEFT) as Array<Topic>).flatMap((topic) => {
        const one = held.get(topic);
        return one === undefined
          ? []
          : [
              {
                ...LEFT[topic],
                topic,
                count: one.count,
                names: [...one.names].toSorted(),
                ids: [...one.ids].toSorted(),
              },
            ];
      }),
  };
};
