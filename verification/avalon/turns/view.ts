type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

export const title = "One agent answering several people at once";

export const guide =
  "Ana, Ben and Cam each write to the same agent while it also has work of its own. Each box is how many turns are going; each arrow is something that happens.";

/** The chart is drawn without restarts; the rules are checked with one. */
export const chartConstants = { MaxCrashes: "0" };

export const rules: Record<string, string> = {
  OneTurnPerChat: "Two turns never run together in one chat.",
  OwnWordsOnly: "A turn holds only what was said in the chat it answers.",
  Bounded:
    "At most the fixed number of people are answered at once, and one piece of background work besides.",
  BehindPeopleOnly:
    "Someone waiting waits for their own chat's turn or for other people, never for background work elsewhere.",
  NotOvertaken: "Background work never starts in a chat where someone is waiting.",
  AsideOnce: "Background work steps aside for someone at most once.",
  ShownOnce: "Nothing visible is done twice, however turns step aside or the host restarts.",
  ActedOnce:
    "Nothing done on a connected service, by a worker or in a Space is done twice, whatever cuts a turn off.",
  AllAnswered: "Everything asked is answered, and background work gets its turn.",
};

export const variants = [
  {
    name: "two-in-a-chat",
    breaks: "OneTurnPerChat",
    what: "the claim doesn't look at which chats have a turn going",
  },
  {
    name: "one-batch",
    breaks: "OwnWordsOnly",
    what: "one turn takes everything waiting, whatever chat it came from",
  },
  {
    name: "one-pool",
    breaks: "BehindPeopleOnly",
    what: "background work takes one of the people's places",
  },
  {
    name: "background-first",
    breaks: "NotOvertaken",
    what: "background work goes ahead of someone waiting in the same chat",
  },
  {
    name: "aside-again",
    breaks: "AsideOnce",
    what: "background work steps aside every time someone writes",
  },
  {
    name: "aside-after-showing",
    breaks: "ShownOnce",
    what: "background work steps aside after it posted something, and posts it again",
  },
  {
    name: "aside-after-acting",
    breaks: "ActedOnce",
    what: "background work steps aside after it made a booking, and makes it again",
  },
  {
    name: "restart-repeats",
    breaks: "ActedOnce",
    what: "a restart runs a turn again that already acted",
  },
  {
    name: "restart-requeues-replied",
    breaks: "ShownOnce",
    what: "a restart requeues a message whose reply already posted",
  },
  {
    name: "restart-forgets",
    breaks: "AllAnswered",
    what: "a restart doesn't give back what the running turns held",
  },
];

const turns = (vars: Vars) => {
  const all = Array.isArray(vars["turn"]) ? vars["turn"] : [];
  const on = all.flatMap((one) => {
    const works =
      typeof one === "object" && !Array.isArray(one) && Array.isArray(one["works"])
        ? one["works"]
        : [];
    return works.length === 0 ? [] : [works.some((work) => !String(work).startsWith("check"))];
  });
  return { people: on.filter(Boolean).length, background: on.filter((one) => !one).length };
};

/** How many turns are going. */
export const state = (vars: Vars) => {
  const { people, background } = turns(vars);
  if (people + background === 0) return "Nothing running";
  const who =
    people === 0 ? "" : people === 1 ? "Answering one person" : `Answering ${people} people`;
  if (background === 0) return who;
  return people === 0 ? "Background work alone" : `${who}, background work beside`;
};

export const step = (action: string, from: Vars, to: Vars) => {
  switch (action) {
    case "Claim":
      return turns(to).background > turns(from).background
        ? "Background work starts"
        : "Someone's turn starts";
    case "GiveWay":
      return "Background work steps aside for someone in its chat";
    case "End":
      return "A turn ends";
    case "Crash":
      return "The host restarts";
    default:
      return null;
  }
};
