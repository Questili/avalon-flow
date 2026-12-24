type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Vars = Record<string, Value>;

/** A per-day function, printed by TLC as `(0 :> a @@ 1 :> b)`. */
const ofDay = (value: Value | undefined, day: number): Value | undefined =>
  typeof value === "object" && !Array.isArray(value) ? value[String(day)] : undefined;
const DAY = 12;

export const title = "Your loose morning check-in, a fact it tells once, and a line left for it";

export const guide =
  "Your check-in is set “around 9:00”: it may come any time from 8:55 to 9:20, the same minute however often Avalon Flow works it out. Each box is where today's check-in stands; each arrow is something that happens: time passes, Avalon Flow's host sleeps or wakes, its clock is set forward or back, you move the check-in to 9:10, and a fact about a member's overdue task is taken in hand (“I've got it”), clears or comes back. A fact is told once, and again only when it changed; while someone has it in hand no check-in tells it. While you haven't read the last check-in, the next one waits. A line someone leaves for your check-in is told there, or posts by itself a day later. A message nobody asked for posts at once, and in its reader's quiet hours it makes no sound. The model covers two days, one outage, one clock change and one move. Red boxes are where a rule below breaks.";

/** The chart is drawn on one day without clock changes; the rules are checked on the full bound. */
export const chartConstants = { Days: "1", MaxJumps: "0" };
export const bounds = { wide: { Days: "3", MaxJumps: "2" } };

export const rules: Record<string, string> = {
  OncePerDay: "A day's check-in comes at most once, across restarts and clock changes.",
  NeverBeforeWindow: "A check-in never comes before its window opens.",
  InsideWindow:
    "The minute Avalon Flow picks for a check-in is inside its window; one Avalon Flow only noticed after the window closed comes at once, never later still.",
  StaysMoved: "A check-in you moved stays where you put it.",
  NoBackdatedCatchUp: "A slot before you saved the current schedule is never caught up.",
  FiresWhenUp:
    "If Avalon Flow is running at any time in the window, that day's check-in happens, even when the host woke too late for T3's scheduler.",
  FactNeverAbsent:
    "An open fact you haven't been told, or a line left for your check-in, is given to that day's check-in, also when an earlier check-in had it and never ran. Only a check-in you haven't read yet holds it back.",
  InHandWaits: "While someone has a fact in hand, no check-in tells it.",
  WaitsUntilRead: "No check-in comes while you haven't read the last one.",
  HandleKeepsTask: "Holding a fact (“I've got it”) never hides the member's task from them.",
  OmissionsReleased:
    "A fact the check-in left out can be offered again, also when its turn was stopped or cut off.",
  ToldOnce: "A fact that hasn't changed is told at most once.",
  HeldDeliveredOnce:
    "A post left for your next check-in (or an existing held post) reaches you exactly once.",
  HeldNeverLost:
    "A held post is never lost, even when Avalon Flow restarts or a check-in says nothing.",
  HeldComesWhenDue:
    "A line whose day has passed posts as soon as Avalon Flow runs, unless a check-in that can still go has it.",
  QuietIsSilent:
    "Quiet hours silence alerts on each person's own clock while messages still post to chat right away.",
};

export const variants = [
  { name: "no-dedupe", breaks: "OncePerDay", what: "the check-in's per-day key is dropped" },
  {
    name: "fire-early",
    breaks: "NeverBeforeWindow",
    what: "the slot runs five minutes before its window opens and picks its minute from that start",
  },
  {
    name: "follow-moved",
    breaks: "StaysMoved",
    what: "following your time zone re-keys check-ins you moved",
  },
  { name: "handle-hides-task", breaks: "HandleKeepsTask", what: "holding a fact closes the task" },
  {
    name: "ignore-save",
    breaks: "NoBackdatedCatchUp",
    what: "catch-up treats a slot before the edit as missed",
  },
  {
    name: "no-catch-up",
    breaks: "FiresWhenUp",
    what: "Avalon Flow no longer catches up a check-in T3's scheduler skipped as late (the code before this change)",
  },
  {
    name: "late-offset",
    breaks: "InsideWindow",
    what: "a late start picks its minute from the start, not the window (the code before this change)",
  },
  {
    name: "keep-omission",
    breaks: "OmissionsReleased",
    what: "an omitted fact still counts as told",
  },
  { name: "tell-again", breaks: "ToldOnce", what: "a told fact counts as new at every check-in" },
  {
    name: "held-in-memory",
    breaks: "HeldNeverLost",
    what: "a held post is kept in memory, so a restart loses it",
  },
  {
    name: "deliver-twice",
    breaks: "HeldDeliveredOnce",
    what: "delivering a held post doesn't mark it delivered",
  },
  { name: "ring-in-quiet", breaks: "QuietIsSilent", what: "quiet hours fail to silence the alert" },
  {
    name: "company-clock",
    breaks: "QuietIsSilent",
    what: "a member's quiet hours are read on the company's clock, not hers",
  },
  {
    name: "deliver-taken",
    breaks: "HeldDeliveredOnce",
    what: "a line left for your check-in is also posted as a message once its day-later time comes",
  },
  {
    name: "close-unposted",
    breaks: "HeldNeverLost",
    what: "a check-in that posted nothing still closes the line left for it",
  },
  {
    name: "held-offered",
    breaks: "InHandWaits",
    what: "a fact someone has in hand still counts as news",
  },
  {
    name: "crowd-unread",
    breaks: "WaitsUntilRead",
    what: "a check-in comes whether or not you read the last one",
  },
  {
    name: "replace-drops-fact",
    breaks: "FactNeverAbsent",
    what: "a check-in that takes a waiting one's place leaves out the fact that one was given",
  },
  {
    name: "replace-drops-line",
    breaks: "FactNeverAbsent",
    what: "a check-in that takes a waiting one's place leaves out the line that one took (the code before this change)",
  },
  {
    name: "dead-keeps-line",
    breaks: "HeldComesWhenDue",
    what: "a check-in that can't go any more still holds the line it took (the code before this change)",
  },
  {
    name: "cut-keeps-fact",
    breaks: "OmissionsReleased",
    what: "a fact given to a check-in that was stopped or cut off counts as told (the code before this change)",
  },
];

export const state = (vars: Vars) => {
  const base = checkInState(vars);
  if (vars["held"] === true && vars["left"] === true)
    return `${base}; a line waits for your check-in`;
  return base;
};

const checkInState = (vars: Vars) => {
  const clock = Number(vars["clock"]);
  const day = Math.floor(clock / DAY);
  const name = day === 0 ? "" : "Next day: ";
  const woke = Number(ofDay(vars["woke"], day));
  if (Number.isNaN(woke)) return "The day is over";
  if (woke > 1) return `${name}Check-in came twice`;
  if (woke === 1) return `${name}Check-in came`;
  const queued = Number(ofDay(vars["queued"], day));
  if (queued > 90) return `${name}Its check-in never went; a later one took its place`;
  if (queued !== 0) return `${name}Check-in on its way`;
  if (ofDay(vars["ran"], day) === true) return `${name}Nothing to check in about`;
  if (day < Number(vars["firstDay"])) return `${name}Waiting for the next scheduled day`;
  const into = clock % DAY;
  const slot = Number(vars["slot"]);
  if (into > slot + 5) return `${name}Window passed, no check-in`;
  if (into >= slot)
    return `${name}Window open${vars["up"] === false ? ", Avalon Flow is down" : ""}`;
  return `${name}Before the window`;
};

export const step = (action: string, from: Vars, to: Vars) => {
  switch (action) {
    case "Tick":
      return from["up"] === false ? "Five minutes pass, the host asleep" : "Five minutes pass";
    case "ClockJumps":
      return Number(to["clock"]) > Number(from["clock"])
        ? "The host's clock jumps 15 minutes forward"
        : "The host's clock jumps 15 minutes back";
    case "GoesDown":
      return "Avalon Flow's host sleeps";
    case "ComesUp":
      return "Avalon Flow wakes";
    case "SlotRuns": {
      if (Number(from["clock"]) - Number(from["nextRun"]) > 2)
        return "Avalon Flow finds it more than 10 minutes late and skips it";
      const fact = from["fact"];
      return fact === "open"
        ? "The slot comes up, the fact open"
        : fact === "held"
          ? "The slot comes up, the fact in hand"
          : "The slot comes up, nothing open";
    }
    case "CatchUp":
      return "Avalon Flow notices today's check-in never ran and sends it now";
    case "AgentWakes": {
      const cut = to["cut"];
      const stopped = Array.isArray(cut) && cut.length > 0 ? ", and is cut off" : "";
      if (to["tells"] !== from["tells"]) return `The agent checks in with the fact${stopped}`;
      const said = Array.isArray(cut) && cut.length > 0 ? cut[0] === true : to["unread"] === true;
      return said
        ? `The agent checks in without the fact${stopped}`
        : `The agent's check-in posts nothing${stopped}`;
    }
    case "Settle":
      return "Avalon Flow sorts out what the cut-off check-in told";
    case "Reads":
      return "You read the check-in";
    case "OwnerMoves":
      return "You move it to around 9:10";
    case "SeedFollows":
      return "Avalon Flow follows your time zone";
    case "FactHeld":
      return "Someone says “I've got it” about the fact";
    case "FactBack":
      return "The fact is open again";
    case "FactClears":
      return "The fact clears";
    case "QuietPost":
      return to["to"] === "member"
        ? "Something nobody asked for comes in a member's quiet hours"
        : "Something nobody asked for comes in your quiet hours";
    case "Leave":
      return "Someone leaves a line for your next check-in";
    case "Deliver":
      return "No check-in told the line by the next day: it lands";
    default:
      return action;
  }
};
